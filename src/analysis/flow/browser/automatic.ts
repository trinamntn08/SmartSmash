import type { PresentationReviewMedia } from '../../../media/contracts';
import { detectCourt, type AutomaticCourtResult } from '../../court/detect-court';
import { trackPlayers, type AutomaticPlayersResult, type PlayerTrackingProgress } from '../../players/track-players';
import { packagedAppHost, preparePackagedPlayerAssets } from '../../players/player-assets';
import type { ActivePlayAnalysis } from '../../rally/active-play';
import { analyzeActivePlay } from '../../rally/analyze-active-play';
import type { DetectedCourt, FlowGraph, FlowOutcome, FlowSource, TrackResult } from '../contracts';
import { defineNode, numberSettings } from '../registry';
import { createFlowRunner } from '../run-flow';

type ReplayFailure =
  | { readonly kind: 'court-error' }
  | { readonly kind: 'players-error' }
  | { readonly kind: 'active-play-error' };

export type AutomaticReplayUpdate =
  | { readonly kind: 'court'; readonly result: AutomaticCourtResult }
  | { readonly kind: 'players-progress'; readonly progress: PlayerTrackingProgress }
  | { readonly kind: 'players'; readonly result: AutomaticPlayersResult }
  | { readonly kind: 'active-play'; readonly analysis: ActivePlayAnalysis }
  | ReplayFailure;

const stages = {
  recording: 'local-avc', court: 'detect-court', players: 'track-players',
  'active-play': 'analyze-active-play', replay: 'automatic-overlays',
};

const automaticReplay: FlowGraph = {
  id: 'automatic-replay-v1', schemaVersion: 1,
  nodes: Object.entries(stages).map(([id, algorithm]) => ({
    id, contract: { id: `automatic.${id}`, version: 1 }, algorithm: { id: algorithm, version: 1 }, params: {},
  })),
  edges: [
    { from: { node: 'recording', port: 'source' }, to: { node: 'court', port: 'source' } },
    { from: { node: 'court', port: 'fit' }, to: { node: 'players', port: 'court' } },
    { from: { node: 'court', port: 'fit' }, to: { node: 'active-play', port: 'court' } },
    { from: { node: 'recording', port: 'source' }, to: { node: 'replay', port: 'source' } },
    { from: { node: 'court', port: 'fit' }, to: { node: 'replay', port: 'court' } },
    { from: { node: 'players', port: 'tracks' }, to: { node: 'replay', port: 'tracks' } },
    { from: { node: 'active-play', port: 'rallies' }, to: { node: 'replay', port: 'rallies' } },
  ],
};

const settings = numberSettings();

function referencedTracks(media: PresentationReviewMedia, result: AutomaticPlayersResult): TrackResult {
  if (result.status !== 'tracked') return { result, sourceFrames: [] };
  const support = new Set(result.tracks.tracks.flatMap(({ marks }) => marks.map(({ time }) => time)));
  const sourceFrames = media.index.frames.flatMap(({ id, ordinal, presentationUs, ptsTicks }, presentationIndex) =>
    support.has(presentationUs) ? [{ frameId: id, ordinal, presentationUs, ptsTicks, presentationIndex }] : []);
  return { result, sourceFrames };
}

/** Execute the trusted preset while forwarding the established replay worker results directly. */
export async function startAutomaticReplay(
  media: PresentationReviewMedia, publish: (update: AutomaticReplayUpdate) => void, signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;
  const packagedApp = typeof location !== 'undefined' && location.hostname === packagedAppHost;
  let packaged: ReturnType<typeof preparePackagedPlayerAssets> | undefined;
  function packagedAssets(stageSignal: AbortSignal) {
    if (!packagedApp) return undefined;
    return (packaged ??= preparePackagedPlayerAssets(stageSignal)).then(({ assets }) => assets);
  }
  const { frames, clip, timeBase } = media.index;
  const source: FlowSource = {
    ...clip, timeBase, byteLength: media.byteLength, codec: media.codec, framingId: media.framingId,
    width: media.geometry.width, height: media.geometry.height, playbackOffsetUs: media.playbackOffsetUs,
  };
  let closed = false;

  function send(update: AutomaticReplayUpdate, stageSignal = signal) {
    if (!closed && !signal.aborted && !stageSignal.aborted) publish(update);
  }

  async function runStage<T>(stageSignal: AbortSignal, failure: ReplayFailure, work: () => Promise<FlowOutcome<T>>) {
    try { return await work(); }
    catch (error) {
      send(failure, stageSignal);
      throw error;
    }
  }

  const definitions = [
    defineNode({ id: 'automatic.recording', version: 1, inputs: {}, output: { port: 'source', schema: 'recording@1' },
      algorithms: { 'local-avc': { version: 1, settings, run: () => ({ status: 'ok', value: source }) } } }),
    defineNode({ id: 'automatic.court', version: 1, inputs: { source: { schema: 'recording@1' } },
      output: { port: 'fit', schema: 'court-fit@1' },
      algorithms: { 'detect-court': {
        version: 1, settings, run: (_inputs, _params, { signal: stageSignal }) => runStage<DetectedCourt>(
          stageSignal, { kind: 'court-error' }, async () => {
            const result = await detectCourt(media, stageSignal);
            send({ kind: 'court', result }, stageSignal);
            return result.status === 'detected' ? { status: 'ok', value: result }
              : { status: 'insufficient-evidence', reason: result.reason };
          },
        ),
      } } }),
    defineNode({ id: 'automatic.players', version: 1, inputs: { court: { schema: 'court-fit@1' } },
      output: { port: 'tracks', schema: 'player-tracks@1' },
      algorithms: { 'track-players': {
        version: 1, settings, run: ({ court }, _params, { signal: stageSignal }) => runStage<TrackResult>(
          stageSignal, { kind: 'players-error' }, async () => {
            const forward = (progress: PlayerTrackingProgress) => send({ kind: 'players-progress', progress }, stageSignal);
            const localAssets = await packagedAssets(stageSignal);
            const result = await trackPlayers(media, court, forward, stageSignal, localAssets);
            send({ kind: 'players', result }, stageSignal);
            return { status: 'ok', value: referencedTracks(media, result) };
          },
        ),
      } } }),
    defineNode({ id: 'automatic.active-play', version: 1, inputs: { court: { schema: 'court-fit@1' } },
      output: { port: 'rallies', schema: 'rally-intervals@1' },
      algorithms: { 'analyze-active-play': {
        version: 1, settings, run: ({ court }, _params, { signal: stageSignal }) => runStage<ActivePlayAnalysis>(
          stageSignal, { kind: 'active-play-error' }, async () => {
            let latest: ActivePlayAnalysis | undefined;
            const localAssets = await packagedAssets(stageSignal);
            await analyzeActivePlay(media, court, (analysis) => {
              latest = analysis;
              send({ kind: 'active-play', analysis }, stageSignal);
            }, stageSignal, localAssets);
            return latest ? { status: 'ok', value: latest }
              : { status: 'insufficient-evidence', reason: 'Active play was unavailable.' };
          },
        ),
      } } }),
    defineNode({ id: 'automatic.replay', version: 1, inputs: {
      source: { schema: 'recording@1' }, court: { schema: 'court-fit@1', optional: true },
      tracks: { schema: 'player-tracks@1', optional: true }, rallies: { schema: 'rally-intervals@1', optional: true },
    }, output: { port: 'replay', schema: 'replay@1' }, algorithms: { 'automatic-overlays': {
      version: 1, settings, run: ({ court, tracks, rallies }) => ({ status: 'ok', value: {
        hasCourt: Boolean(court), sampledThroughUs: rallies?.reviewedThroughUs ?? null,
        trackedThroughUs: tracks?.result.status === 'tracked' ? tracks.result.endUs : null,
      } }),
    } } }),
  ];
  const runner = createFlowRunner(new Map(definitions.map((node) => [node.id, node])), { source, frames },
    { preset: automaticReplay.id }, { concurrency: packagedApp ? 1 : 2, cacheResults: false });
  const cancel = () => runner.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const result = await runner.run(automaticReplay, () => {});
    if (result.phase === 'failed' && result.diagnostics?.length) {
      const state = (id: string) => result.nodes.find((node) => node.id === id)?.status;
      if (state('court') === 'complete') {
        if (state('players') === 'waiting' || state('players') === 'running') send({ kind: 'players-error' });
        if (state('active-play') === 'waiting' || state('active-play') === 'running') send({ kind: 'active-play-error' });
      } else if (state('court') !== 'unavailable' && state('court') !== 'failed') {
        send({ kind: 'court-error' });
      }
    }
  } finally {
    closed = true;
    signal.removeEventListener('abort', cancel);
    runner.dispose();
    const assets = await packaged?.catch(() => undefined);
    assets?.dispose();
  }
}

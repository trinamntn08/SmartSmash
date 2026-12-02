import type {
  ActivePlayAnalysis, AutomaticCourtResult, AutomaticPlayersResult, DetectedCourt, FlowOutcome, PlayerTrackingProgress, TrackResult,
} from '../contracts.js';
import { referencedTracks, type AutomaticReplayHost } from '../host.js';
import { defineNode, numberSettings } from '../registry.js';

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

const settings = numberSettings();

export function automaticReplayStages(
  host: AutomaticReplayHost,
  send: (update: AutomaticReplayUpdate, signal: AbortSignal) => void,
) {
  async function runStage<T>(stageSignal: AbortSignal, failure: ReplayFailure, work: () => Promise<FlowOutcome<T>>) {
    try { return await work(); }
    catch (error) {
      send(failure, stageSignal);
      throw error;
    }
  }

  return [
    defineNode({ id: 'automatic.recording', version: 1, inputs: {}, output: { port: 'source', schema: 'recording@1' },
      algorithms: { 'local-avc': { version: 1, settings, run: () => ({ status: 'ok', value: host.source }) } } }),
    defineNode({ id: 'automatic.court', version: 1, inputs: { source: { schema: 'recording@1' } },
      output: { port: 'fit', schema: 'court-fit@1' },
      algorithms: { 'detect-court': {
        version: 1, settings, run: (_inputs, _params, { signal: stageSignal }) => runStage<DetectedCourt>(
          stageSignal, { kind: 'court-error' }, async () => {
            const result = await host.detectCourt(stageSignal);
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
            const result = await host.trackPlayers(court, forward, stageSignal);
            send({ kind: 'players', result }, stageSignal);
            return { status: 'ok', value: referencedTracks(host.frames, result) };
          },
        ),
      } } }),
    defineNode({ id: 'automatic.active-play', version: 1, inputs: { court: { schema: 'court-fit@1' } },
      output: { port: 'rallies', schema: 'rally-intervals@1' },
      algorithms: { 'analyze-active-play': {
        version: 1, settings, run: ({ court }, _params, { signal: stageSignal }) => runStage<ActivePlayAnalysis>(
          stageSignal, { kind: 'active-play-error' }, async () => {
            let latest: ActivePlayAnalysis | undefined;
            await host.analyzeActivePlay(court, (analysis) => {
              latest = analysis;
              send({ kind: 'active-play', analysis }, stageSignal);
            }, stageSignal);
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
}

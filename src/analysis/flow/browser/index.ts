import { flowBuild } from 'virtual:smartsmash-flow-build';
import type { PresentationReviewMedia } from '../../../media/contracts';
import type { IndexedFrame } from '../../../measurement/contracts';
import { MediaError } from '../../../media/media-error';
import { selectAvcFrames } from '../../../media/scan-avc';
import { finitePoint } from '../../../geometry/projective';
import { detectCourt, selectCourtFrames } from '../../court/detect-court';
import { createPlayerTracker } from '../../players/assemble-player-tracks';
import { defaultPlayerIdentityTuning } from '../../players/player-identity';
import { maxGroundGapUs } from '../../players/player-movement';
import { createPlayerAnalysisHost } from '../../players/player-flow';
import type {
  DetectedCourt, FlowContext, FlowNet, FlowNodeOption, FlowOutcome, FlowParameters, FlowSource, FramePlan, FrameRef, PlayerDetectionSample,
  PlayerDetectorId, PlayerFrameEvidence,
} from '../contracts';
import { defineNode, numberSettings } from '../registry';
import { createFlowRunner } from '../run-flow';
import { compileFlow } from '../validate-flow';
import { badmintonStages } from './badminton-stages';

const emptySettings = numberSettings();
const detectorSettings = numberSettings({
  scoreThreshold: { defaultValue: 0.28, min: 0, max: 1 },
  maxResults: { defaultValue: 5, min: 1, max: 32, integer: true },
});

function courtWithNet(court: DetectedCourt, net?: FlowNet): DetectedCourt {
  if (!net) return court;
  return { ...court, netY: net.kind === 'observed' ? net.floorYM ?? undefined : undefined };
}

function verified<T extends PlayerFrameEvidence>(rows: readonly T[], expected: readonly IndexedFrame[]): readonly T[] {
  if (!Array.isArray(rows) || rows.length !== expected.length) throw new Error('Analysis returned an incomplete sample list.');
  for (const [index, frame] of expected.entries()) {
    const row = rows[index];
    if (!row || row.frameId !== frame.id || row.timeUs !== frame.presentationUs || typeof row.cutBefore !== 'boolean'
      || (row.offset !== null && (!row.offset || !finitePoint(row.offset)))) {
      throw new Error('Analysis returned invalid source-frame evidence.');
    }
  }
  return rows;
}

function verifyBoxes(rows: readonly PlayerDetectionSample[], evidence: readonly PlayerFrameEvidence[], source: FlowSource) {
  for (const [index, { boxes, players, offset, cutBefore }] of rows.entries()) {
    const expected = evidence[index];
    if (offset?.x !== expected.offset?.x || offset?.y !== expected.offset?.y || cutBefore !== expected.cutBefore) {
      throw new Error('The detector returned a different alignment from the prepared frames.');
    }
    if (!Array.isArray(boxes) || !Array.isArray(players) || boxes.some((box) => !box
      || ![box.x, box.y, box.width, box.height, box.score].every(Number.isFinite)
      || box.width <= 0 || box.height <= 0 || box.x < 0 || box.y < 0
      || box.x + box.width > source.width + 1e-6 || box.y + box.height > source.height + 1e-6
      || box.score < 0 || box.score > 1 || typeof box.eligible !== 'boolean')
      || players.some((player) => !player?.groundPx || !finitePoint(player.groundPx)
        || (player.headPx && !finitePoint(player.headPx)) || !Number.isFinite(player.confidence))) {
      throw new Error('The detector returned invalid person-box evidence.');
    }
  }
  return rows;
}

async function mediaOutcome<T>(work: () => Promise<T>): Promise<FlowOutcome<T>> {
  try {
    return { status: 'ok', value: await work() };
  } catch (error) {
    if (error instanceof MediaError) return { status: 'unsupported-input', reason: error.issue.message };
    throw error;
  }
}

function openFlowRecording(media: PresentationReviewMedia) {
  const { frames, clip, timeBase } = media.index;
  const source: FlowSource = {
    ...clip, timeBase, byteLength: media.byteLength, codec: media.codec, framingId: media.framingId,
    width: media.geometry.width, height: media.geometry.height, playbackOffsetUs: media.playbackOffsetUs,
  };
  const frameRefs: readonly FrameRef[] = frames.map(({ id, ordinal, presentationUs, ptsTicks }, presentationIndex) => ({
    frameId: id, ordinal, presentationIndex, presentationUs, ptsTicks,
  }));
  const byId = new Map(frameRefs.map((frame) => [frame.frameId, frame]));
  const frameReference = ({ id }: IndexedFrame): FrameRef => byId.get(id)!;
  const indexedFrames = (references: readonly FrameRef[]) => references.map((reference) => frames[reference.presentationIndex]);
  const host = createPlayerAnalysisHost(media);
  return { media, source, frames, frameRefs, frameReference, indexedFrames, host };
}

function createRegistry(recording: () => ReturnType<typeof openFlowRecording>) {
  const detections = (id: PlayerDetectorId) => ({
    version: 1, settings: detectorSettings,
    run: async (
      { frames: plan, court, evidence, net }: {
        frames: FramePlan;
        court: DetectedCourt;
        evidence: readonly PlayerFrameEvidence[];
        net?: FlowNet;
      },
      params: FlowParameters, { signal, onProgress }: FlowContext,
    ) => mediaOutcome(async () => {
      const { indexedFrames, host, source } = recording();
      const selected = indexedFrames(plan.players);
      const settings = { id, scoreThreshold: Number(params.scoreThreshold), maxResults: Number(params.maxResults) };
      const rows = verified(await host.detect(courtWithNet(court, net), selected, evidence, settings, signal, onProgress), selected);
      return verifyBoxes(rows, evidence, source);
    }),
  });
  const definitions = [
    defineNode({
      id: 'recording.input', version: 1, inputs: {}, output: { port: 'source', schema: 'recording@1' },
      algorithms: { 'local-avc': { version: 1, settings: emptySettings, run: () => ({ status: 'ok', value: recording().source }) } },
    }),
    defineNode({
      id: 'frames.plan', version: 1, inputs: { source: { schema: 'recording@1' } },
      output: { port: 'plan', schema: 'frame-plan@1' },
      algorithms: { 'court-and-player-samples': {
        version: 1, settings: numberSettings({
          periodUs: { defaultValue: 166_667, min: 1, max: 10_000_000, integer: true },
          shuttlePeriodUs: { defaultValue: 0, min: 0, max: 10_000_000, integer: true },
        }),
        run(_inputs, params) {
          const { frames, frameReference } = recording();
          return { status: 'ok', value: {
            court: selectCourtFrames(frames).map(frameReference),
            players: selectAvcFrames(frames, Number(params.periodUs)).map(frameReference),
            ...(Number(params.shuttlePeriodUs) > 0 && {
              shuttle: selectAvcFrames(frames, Number(params.shuttlePeriodUs)).map(frameReference),
            }),
          } };
        },
      } },
    }),
    defineNode({
      id: 'court.fit', version: 1, inputs: { frames: { schema: 'frame-plan@1' } },
      output: { port: 'fit', schema: 'court-fit@1' },
      algorithms: { 'active-court-lines': {
        version: 1, settings: emptySettings,
        async run({ frames: plan }, _params, { signal }) {
          const { media, indexedFrames } = recording();
          const result = await detectCourt(media, signal, indexedFrames(plan.court));
          return result.status === 'detected' ? { status: 'ok', value: result }
            : { status: 'insufficient-evidence', reason: result.reason };
        },
      } },
    }),
    defineNode({
      id: 'frames.prepare', version: 1, inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' } },
      output: { port: 'evidence', schema: 'frame-evidence@1' },
      algorithms: { 'court-offset-and-cuts': {
        version: 1, settings: numberSettings({ cutPeriodUs: { defaultValue: 66_000, min: 1, max: 1_000_000, integer: true } }),
        run: ({ frames: plan, court }, params, { signal, onProgress }) => mediaOutcome(async () => {
          const { indexedFrames, host } = recording();
          const selected = indexedFrames(plan.players);
          return verified(await host.prepare(court, selected, Number(params.cutPeriodUs), signal, onProgress), selected);
        }),
      } },
    }),
    defineNode({
      id: 'player.detect', version: 1,
      inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' }, evidence: { schema: 'frame-evidence@1' },
        net: { schema: 'net-evidence@1', optional: true } },
      output: { port: 'detections', schema: 'player-detections@1' },
      algorithms: {
        'efficientdet-near-crop': detections('efficientdet-near-crop'),
        'efficientdet-full-frame': detections('efficientdet-full-frame'),
      },
    }),
    defineNode({
      id: 'player.track', version: 1, inputs: { detections: { schema: 'player-detections@1' }, court: { schema: 'court-fit@1' },
        net: { schema: 'net-evidence@1', optional: true } },
      output: { port: 'tracks', schema: 'player-tracks@1' },
      algorithms: { 'near-side-identity': {
        version: 1, settings: emptySettings,
        run({ detections, court, net }) {
          const { frames, frameRefs } = recording();
          const startUs = frames[0].presentationUs;
          const endUs = frames.at(-1)!.presentationUs;
          const tracker = endUs - startUs >= 750_000
            ? createPlayerTracker(court.corners, startUs, { netY: courtWithNet(court, net).netY }) : null;
          for (const { frameId, timeUs, players, offset, cutBefore } of detections) {
            if (offset !== null) tracker?.addFrame({ frameId, timeUs, players, cutBefore });
          }
          const result = tracker?.snapshot(endUs, true) ?? { status: 'unavailable', reason: 'insufficient-evidence' } as const;
          if (result.status !== 'tracked') return { status: 'insufficient-evidence', reason: result.reason };
          const positions = new Set(result.tracks.tracks.flatMap(({ marks }) => marks.map(({ time }) => time)));
          return { status: 'ok', value: { result, sourceFrames: frameRefs.filter(({ presentationUs }) => positions.has(presentationUs)) } };
        },
      } },
    }),
    ...badmintonStages(recording),
    defineNode({
      id: 'replay.output', version: 1, inputs: {
        source: { schema: 'recording@1' }, court: { schema: 'court-fit@1', optional: true },
        alignment: { schema: 'frame-evidence@1', optional: true }, detections: { schema: 'player-detections@1', optional: true },
        tracks: { schema: 'player-tracks@1', optional: true },
        net: { schema: 'net-evidence@1', optional: true }, shuttleCandidates: { schema: 'shuttle-candidates@1', optional: true },
        shuttleTracks: { schema: 'shuttle-tracks@1', optional: true }, contacts: { schema: 'contact-events@1', optional: true },
        rallies: { schema: 'rally-intervals@1', optional: true },
      },
      output: { port: 'replay', schema: 'replay@1' },
      algorithms: { 'near-side-overlays': {
        version: 1, settings: emptySettings,
        run: ({ court, detections, tracks, rallies }) => ({ status: 'ok', value: {
          hasCourt: Boolean(court), sampledThroughUs: detections?.at(-1)?.timeUs ?? null,
          trackedThroughUs: tracks?.result.status === 'tracked' ? tracks.result.endUs : null,
          ...(rallies && { supportedRallies: rallies.intervals.length }),
        } }),
      } },
    }),
  ];
  return new Map(definitions.map((node) => [node.id, node]));
}

// Inspecting contracts and validating connections never invokes a node algorithm.
const editorRegistry = createRegistry(() => { throw new Error('Open a recording to run analysis.'); });
export const analysisFlowCatalog: readonly FlowNodeOption[] = Array.from(editorRegistry.values(), ({ id, version, inputs, output, algorithms }) => ({
  contract: { id, version }, inputs, output, algorithms: Array.from(algorithms, ([id, algorithm]) => ({
    ref: { id, version: algorithm.version }, defaults: algorithm.settings({}),
  })),
}));

export function validateAnalysisFlow(input: unknown) {
  const plan = compileFlow(input, editorRegistry);
  return plan.ok ? [] : plan.diagnostics;
}

export function createAnalysisFlow(media: PresentationReviewMedia, { inspection = false } = {}) {
  const recording = openFlowRecording(media);
  const registry = createRegistry(() => recording);
  const { source, frames, host } = recording;
  const runner = createFlowRunner(registry, { source, frames }, {
    qualification: 'development', runtime: 'browser-webcodecs', browser: navigator.userAgent,
    ...flowBuild, build: 'smartsmash-badminton-flow-v1',
    decoder: 'mp4box-2.6.0', detectorRuntime: 'mediapipe-tasks-vision-1.2.3',
    playerModel: 'efficientdet_lite0_int8.tflite',
    playerModelSha256: '0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb',
    tracker: { matcher: defaultPlayerIdentityTuning, maxGroundGapUs },
  }, { inspection });
  return {
    run: runner.run, cancel: runner.cancel,
    catalog: analysisFlowCatalog,
    validate: validateAnalysisFlow,
    dispose() {
      runner.dispose();
      host.dispose();
    },
  };
}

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
  DetectedCourt, FlowContext, FlowOutcome, FlowParameters, FlowSource, FramePlan, FrameRef, PlayerDetectionSample,
  PlayerDetectorId, PlayerFrameEvidence,
} from '../contracts';
import { defineNode, numberSettings } from '../registry';
import { createFlowRunner } from '../run-flow';

const emptySettings = numberSettings();
const detectorSettings = numberSettings({
  scoreThreshold: { defaultValue: 0.28, min: 0, max: 1 },
  maxResults: { defaultValue: 5, min: 1, max: 32, integer: true },
});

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

export function createAnalysisFlow(media: PresentationReviewMedia) {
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
  const detections = (id: PlayerDetectorId) => ({
    version: 1, settings: detectorSettings,
    run: async (
      { frames: plan, court, evidence }: {
        frames: FramePlan;
        court: DetectedCourt;
        evidence: readonly PlayerFrameEvidence[];
      },
      params: FlowParameters, { signal, onProgress }: FlowContext,
    ) => mediaOutcome(async () => {
      const selected = indexedFrames(plan.players);
      const settings = { id, scoreThreshold: Number(params.scoreThreshold), maxResults: Number(params.maxResults) };
      const rows = verified(await host.detect(court, selected, evidence, settings, signal, onProgress), selected);
      return verifyBoxes(rows, evidence, source);
    }),
  });
  const definitions = [
    defineNode({
      id: 'recording.input', version: 1, inputs: {}, output: { port: 'source', schema: 'recording@1' },
      algorithms: { 'local-avc': { version: 1, settings: emptySettings, run: () => ({ status: 'ok', value: source }) } },
    }),
    defineNode({
      id: 'frames.plan', version: 1, inputs: { source: { schema: 'recording@1' } },
      output: { port: 'plan', schema: 'frame-plan@1' },
      algorithms: { 'court-and-player-samples': {
        version: 1, settings: numberSettings({ periodUs: { defaultValue: 166_667, min: 1, max: 10_000_000, integer: true } }),
        run: (_inputs, params) => ({ status: 'ok', value: {
          court: selectCourtFrames(frames).map(frameReference),
          players: selectAvcFrames(frames, Number(params.periodUs)).map(frameReference),
        } }),
      } },
    }),
    defineNode({
      id: 'court.fit', version: 1, inputs: { frames: { schema: 'frame-plan@1' } },
      output: { port: 'fit', schema: 'court-fit@1' },
      algorithms: { 'active-court-lines': {
        version: 1, settings: emptySettings,
        async run({ frames: plan }, _params, { signal }) {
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
          const selected = indexedFrames(plan.players);
          return verified(await host.prepare(court, selected, Number(params.cutPeriodUs), signal, onProgress), selected);
        }),
      } },
    }),
    defineNode({
      id: 'player.detect', version: 1,
      inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' }, evidence: { schema: 'frame-evidence@1' } },
      output: { port: 'detections', schema: 'player-detections@1' },
      algorithms: {
        'efficientdet-near-crop': detections('efficientdet-near-crop'),
        'efficientdet-full-frame': detections('efficientdet-full-frame'),
      },
    }),
    defineNode({
      id: 'player.track', version: 1, inputs: { detections: { schema: 'player-detections@1' }, court: { schema: 'court-fit@1' } },
      output: { port: 'tracks', schema: 'player-tracks@1' },
      algorithms: { 'near-side-identity': {
        version: 1, settings: emptySettings,
        run({ detections, court }) {
          const startUs = frames[0].presentationUs;
          const endUs = frames.at(-1)!.presentationUs;
          const tracker = endUs - startUs >= 750_000 ? createPlayerTracker(court.corners, startUs, { netY: court.netY }) : null;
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
    defineNode({
      id: 'replay.output', version: 1, inputs: {
        source: { schema: 'recording@1' }, court: { schema: 'court-fit@1', optional: true },
        alignment: { schema: 'frame-evidence@1', optional: true }, detections: { schema: 'player-detections@1', optional: true },
        tracks: { schema: 'player-tracks@1', optional: true },
      },
      output: { port: 'replay', schema: 'replay@1' },
      algorithms: { 'near-side-overlays': {
        version: 1, settings: emptySettings,
        run: ({ court, detections, tracks }) => ({ status: 'ok', value: {
          hasCourt: Boolean(court), sampledThroughUs: detections?.at(-1)?.timeUs ?? null,
          trackedThroughUs: tracks?.result.status === 'tracked' ? tracks.result.endUs : null,
        } }),
      } },
    }),
  ];
  const runner = createFlowRunner(new Map(definitions.map((node) => [node.id, node])), { source, frames }, {
    qualification: 'development', runtime: 'browser-webcodecs', browser: navigator.userAgent,
    revision: import.meta.env.VITE_SMARTSMASH_ANALYSIS_REVISION ?? null, build: 'smartsmash-analysis-flow-v1',
    decoder: 'mp4box-2.6.0', detectorRuntime: 'mediapipe-tasks-vision-1.2.3',
    playerModel: 'efficientdet_lite0_int8.tflite',
    playerModelSha256: '0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb',
    tracker: { matcher: defaultPlayerIdentityTuning, maxGroundGapUs },
  });
  return {
    run: runner.run, cancel: runner.cancel,
    dispose() {
      runner.dispose();
      host.dispose();
    },
  };
}

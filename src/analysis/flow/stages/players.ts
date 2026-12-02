import { finitePoint } from '../../../geometry/projective';
import { createPlayerTracker } from '../../players/assemble-player-tracks';
import { mediaOutcome, type RecordingProvider } from '../browser/recording';
import type {
  DetectedCourt, FlowContext, FlowNet, FlowParameters, FlowSource, FramePlan, PlayerDetectionSample,
  PlayerDetectorId, PlayerFrameEvidence,
} from '../contracts';
import { defineNode, numberSettings } from '../registry';
import { verifyFrameEvidence } from './frames';

const emptySettings = numberSettings();
const detectorSettings = numberSettings({
  scoreThreshold: { defaultValue: 0.28, min: 0, max: 1 },
  maxResults: { defaultValue: 5, min: 1, max: 32, integer: true },
});

function courtWithNet(court: DetectedCourt, net?: FlowNet): DetectedCourt {
  if (!net) return court;
  return { ...court, netY: net.kind === 'observed' ? net.floorYM ?? undefined : undefined };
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

export function playerStages(recording: RecordingProvider) {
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
      const rows = verifyFrameEvidence(await host.detect(courtWithNet(court, net), selected, evidence, settings, signal, onProgress), selected);
      return verifyBoxes(rows, evidence, source);
    }),
  });
  return [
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
  ];
}

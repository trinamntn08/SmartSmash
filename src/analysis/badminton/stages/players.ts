import { defineNode, noSettings, numberSettings } from '../define-node.js';
import { indexedFrames, referencedTracks, trackFrameIndex, type RecordingProvider } from '../host.js';
import type {
  DetectedCourt, FlowContext, FlowNet, FlowParameters, FramePlan, PlayerDetectionSample, PlayerDetectorId, PlayerFrameEvidence,
} from '../ports.js';
import { playersUnavailable } from './reasons.js';
import { publishFrameChunks, sameFrames, verifyBoxes, verifyFrameEvidence } from './verify.js';

const detectorSettings = numberSettings({
  scoreThreshold: { defaultValue: 0.28, min: 0, max: 1, label: 'Detection confidence threshold' },
  maxResults: { defaultValue: 5, min: 1, max: 32, integer: true, label: 'Maximum person boxes' },
});

export const playerDetect = defineNode.contract({
  id: 'player.detect', version: 1, title: 'Detect players',
  inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' }, evidence: { schema: 'frame-evidence@1' },
    net: { schema: 'net-evidence@1', optional: true } },
  output: { port: 'detections', schema: 'player-detections@1' },
  algorithms: {
    'efficientdet-near-crop': { version: 1, title: 'EfficientDet Lite0 (near-side crop)', settings: detectorSettings },
    'efficientdet-full-frame': { version: 1, title: 'EfficientDet Lite0 (full frame)', settings: detectorSettings },
    'yolo11n-pose': { version: 1, title: 'YOLO11n Pose', settings: detectorSettings },
  },
});

export const playerTrack = defineNode.contract({
  id: 'player.track', version: 1, title: 'Track players', inputs: { detections: { schema: 'player-detections@1' }, court: { schema: 'court-fit@1' },
    net: { schema: 'net-evidence@1', optional: true } },
  output: { port: 'tracks', schema: 'player-tracks@1' },
  algorithms: { 'near-side-identity': { version: 1, title: 'Near-side identity matching', settings: noSettings } },
});

/**
 * A connected net step decides the near-side cutoff. Its observed floor position replaces the one the court
 * fit found. An estimated net is for display only, so it clears the cutoff and tracking uses the court midpoint.
 * Without a connected net, the court fit's own observation applies.
 */
function courtWithNet(court: DetectedCourt, net?: FlowNet): DetectedCourt {
  if (!net) return court;
  return { ...court, netY: net.kind === 'observed' ? net.floorYM ?? undefined : undefined };
}

interface DetectorInputs {
  readonly frames: FramePlan;
  readonly court: DetectedCourt;
  readonly evidence: readonly PlayerFrameEvidence[];
  readonly net?: FlowNet;
}

const mismatchedEvidence = {
  status: 'unsupported-input', code: 'mismatched-frame-evidence',
  reason: 'The alignment evidence covers different frames. Connect it and the detector to the same frame plan.',
} as const;

export function playerStages(recording: RecordingProvider, progressivePlayers: boolean, progressiveTracking: boolean) {
  const detect = (id: PlayerDetectorId) => async (
    { frames: plan, court, evidence, net }: DetectorInputs, params: FlowParameters,
    { signal, onProgress, publishPartial, inputUpdates }: FlowContext<readonly PlayerDetectionSample[], DetectorInputs>,
  ) => {
    const host = recording();
    const selected = indexedFrames(host.frames, plan.players);
    const detectionCourt = courtWithNet(court, net);
    const settings = { id, scoreThreshold: Number(params.scoreThreshold), maxResults: Number(params.maxResults) };
    let prepared = evidence;
    const publishBoxes = publishFrameChunks(selected, publishPartial, (rows, start) =>
      verifyBoxes(rows, prepared.slice(start, start + rows.length), host.source));
    let outcome;
    const batchDetector = id === 'yolo11n-pose' ? host.detectYoloPlayers : host.detectPlayers;
    const streamDetector = id === 'yolo11n-pose' ? host.detectYoloPlayers : host.detectPlayersStream;
    if (!batchDetector) return { status: 'unsupported-input' as const, reason: 'This host does not provide YOLO player detection.' };
    if (inputUpdates && streamDetector) {
      const updates = inputUpdates('evidence');
      const mismatch = new Error(mismatchedEvidence.reason);
      async function* evidenceBatches() {
        let consumed = 0;
        for await (const prefix of updates) {
          const batch = prefix.slice(consumed);
          if (prefix.length < consumed || !sameFrames(batch, selected.slice(consumed, prefix.length))) throw mismatch;
          prepared = prefix;
          consumed = prefix.length;
          if (batch.length) yield batch;
        }
        if (!sameFrames(prepared, selected)) throw mismatch;
      }
      try {
        outcome = await streamDetector.call(host, detectionCourt, selected, evidenceBatches(), settings, signal, onProgress, publishBoxes);
      } catch (error) {
        if (error === mismatch) return mismatchedEvidence;
        throw error;
      }
    } else {
      if (!sameFrames(evidence, selected)) return mismatchedEvidence;
      outcome = await batchDetector.call(host, detectionCourt, selected, evidence, settings, signal, onProgress, publishBoxes);
    }
    if (outcome.status !== 'ok') return outcome;
    const rows = verifyFrameEvidence(outcome.value, selected);
    return { status: 'ok' as const, value: verifyBoxes(rows, prepared, host.source) };
  };
  return [
    playerDetect.implement({
      'efficientdet-near-crop': detect('efficientdet-near-crop'),
      'efficientdet-full-frame': detect('efficientdet-full-frame'),
      'yolo11n-pose': detect('yolo11n-pose'),
    }, progressivePlayers ? { streamInput: 'evidence' } : undefined),
    playerTrack.implement({
      async 'near-side-identity'({ detections, court, net }, _params, { inputUpdates, publishPartial }) {
        const host = recording();
        const startUs = host.frames[0]?.presentationUs;
        const endUs = host.frames.at(-1)?.presentationUs;
        if (startUs === undefined || endUs === undefined || endUs - startUs < 750_000) return {
          status: 'insufficient-evidence', code: 'insufficient-evidence', reason: 'The recording is too short to track players.',
        };
        const trackingCourt = courtWithNet(court, net);
        let result;
        if (inputUpdates && host.openPlayerTracker) {
          const tracker = host.openPlayerTracker(trackingCourt, startUs);
          if (!tracker) return {
            status: 'insufficient-evidence', code: 'insufficient-evidence',
            reason: 'Player tracking could not start with the fitted court.',
          };
          const references = trackFrameIndex(host.frames);
          let consumed = 0;
          let hasPreview = false;
          for await (const prefix of inputUpdates('detections')) {
            if (prefix.length < consumed) throw new Error('The player detection stream lost previously published samples.');
            if (prefix.length === consumed) continue;
            let throughUs: number | undefined;
            for (; consumed < prefix.length; consumed++) {
              const sample = prefix[consumed];
              if (sample.offset !== null) {
                tracker.addFrame(sample);
                throughUs = sample.timeUs;
              }
            }
            if (!publishPartial || throughUs === undefined || throughUs - startUs < 750_000) continue;
            // The tracker can stop short of throughUs while it resolves a lineup change after a cut.
            const preview = tracker.snapshot(throughUs);
            if (preview.status === 'tracked' || hasPreview) publishPartial(referencedTracks(host.frames, preview, references));
            hasPreview = preview.status === 'tracked';
          }
          result = tracker.snapshot(endUs, true);
        } else {
          // A portable host can opt into streamed detections while using its existing batch tracker.
          if (inputUpdates) for await (const prefix of inputUpdates('detections')) detections = prefix;
          result = host.trackPlayers(trackingCourt, detections.filter(({ offset }) => offset !== null), startUs, endUs);
        }
        if (result.status !== 'tracked') return playersUnavailable(result.reason);
        return { status: 'ok', value: referencedTracks(host.frames, result) };
      },
    }, progressiveTracking ? { streamInput: 'detections', lightweight: true } : undefined),
  ];
}

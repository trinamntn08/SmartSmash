import { defineNode, noSettings, numberSettings } from '../define-node.js';
import { indexedFrames, referencedTracks, type RecordingProvider } from '../host.js';
import type {
  DetectedCourt, FlowContext, FlowNet, FlowParameters, FramePlan, PlayerDetectionSample, PlayerDetectorId, PlayerFrameEvidence,
} from '../ports.js';
import { publishFrameChunks, sameFrames, verifyBoxes, verifyFrameEvidence } from './verify.js';

const detectorSettings = numberSettings({
  scoreThreshold: { defaultValue: 0.28, min: 0, max: 1 },
  maxResults: { defaultValue: 5, min: 1, max: 32, integer: true },
});

export const playerDetect = defineNode.contract({
  id: 'player.detect', version: 1,
  inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' }, evidence: { schema: 'frame-evidence@1' },
    net: { schema: 'net-evidence@1', optional: true } },
  output: { port: 'detections', schema: 'player-detections@1' },
  algorithms: {
    'efficientdet-near-crop': { version: 1, settings: detectorSettings },
    'efficientdet-full-frame': { version: 1, settings: detectorSettings },
  },
});

export const playerTrack = defineNode.contract({
  id: 'player.track', version: 1, inputs: { detections: { schema: 'player-detections@1' }, court: { schema: 'court-fit@1' },
    net: { schema: 'net-evidence@1', optional: true } },
  output: { port: 'tracks', schema: 'player-tracks@1' },
  algorithms: { 'near-side-identity': { version: 1, settings: noSettings } },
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

export function playerStages(recording: RecordingProvider, progressivePlayers: boolean) {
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
    if (inputUpdates && host.detectPlayersStream) {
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
        outcome = await host.detectPlayersStream(detectionCourt, selected, evidenceBatches(), settings, signal, onProgress, publishBoxes);
      } catch (error) {
        if (error === mismatch) return mismatchedEvidence;
        throw error;
      }
    } else {
      if (!sameFrames(evidence, selected)) return mismatchedEvidence;
      outcome = await host.detectPlayers(detectionCourt, selected, evidence, settings, signal, onProgress, publishBoxes);
    }
    if (outcome.status !== 'ok') return outcome;
    const rows = verifyFrameEvidence(outcome.value, selected);
    return { status: 'ok' as const, value: verifyBoxes(rows, prepared, host.source) };
  };
  return [
    playerDetect.implement({
      'efficientdet-near-crop': detect('efficientdet-near-crop'),
      'efficientdet-full-frame': detect('efficientdet-full-frame'),
    }, progressivePlayers ? { streamInput: 'evidence' } : undefined),
    playerTrack.implement({
      'near-side-identity'({ detections, court, net }) {
        const host = recording();
        const startUs = host.frames[0].presentationUs;
        const endUs = host.frames.at(-1)!.presentationUs;
        if (endUs - startUs < 750_000) return {
          status: 'insufficient-evidence', code: 'insufficient-evidence', reason: 'The recording is too short to track players.',
        };
        const result = host.trackPlayers(courtWithNet(court, net), detections.filter(({ offset }) => offset !== null), startUs, endUs);
        if (result.status !== 'tracked') return { status: 'insufficient-evidence', reason: result.reason, code: result.reason };
        return { status: 'ok', value: referencedTracks(host.frames, result) };
      },
    }),
  ];
}

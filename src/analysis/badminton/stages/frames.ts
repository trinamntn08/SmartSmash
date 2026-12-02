import { defineNode, noSettings, numberSettings } from '../define-node.js';
import { indexedFrames, type RecordingProvider } from '../host.js';
import { publishFrameChunks, verifyFrameEvidence } from './verify.js';

export const recordingInput = defineNode.contract({
  id: 'recording.input', version: 1, inputs: {}, output: { port: 'source', schema: 'recording@1' },
  algorithms: { 'local-avc': { version: 1, settings: noSettings } },
});

export const framePlan = defineNode.contract({
  id: 'frames.plan', version: 1, inputs: { source: { schema: 'recording@1' } },
  output: { port: 'plan', schema: 'frame-plan@1' },
  algorithms: { 'court-and-player-samples': {
    version: 1, settings: numberSettings({
      periodUs: { defaultValue: 166_667, min: 1, max: 10_000_000, integer: true },
      shuttlePeriodUs: { defaultValue: 0, min: 0, max: 10_000_000, integer: true },
    }),
  } },
});

export const frameAlignment = defineNode.contract({
  id: 'frames.prepare', version: 1, inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' } },
  output: { port: 'evidence', schema: 'frame-evidence@1' },
  algorithms: { 'court-offset-and-cuts': {
    version: 1, settings: numberSettings({ cutPeriodUs: { defaultValue: 66_000, min: 1, max: 1_000_000, integer: true } }),
  } },
});

export function recordingStages(recording: RecordingProvider) {
  return [
    recordingInput.implement({ 'local-avc': () => ({ status: 'ok', value: recording().source }) }),
    framePlan.implement({
      'court-and-player-samples'(_inputs, params) {
        const host = recording();
        return { status: 'ok', value: {
          court: host.sampleCourtFrames(),
          players: host.sampleFrames(Number(params.periodUs)),
          ...(Number(params.shuttlePeriodUs) > 0 && {
            shuttle: host.sampleFrames(Number(params.shuttlePeriodUs)),
          }),
        } };
      },
    }),
  ];
}

export function frameAlignmentStage(recording: RecordingProvider) {
  return frameAlignment.implement({
    async 'court-offset-and-cuts'({ frames: plan, court }, params, { signal, onProgress, publishPartial }) {
      const host = recording();
      const selected = indexedFrames(host.frames, plan.players);
      const outcome = await host.prepareFrames(court, selected, Number(params.cutPeriodUs), signal, onProgress,
        publishFrameChunks(selected, publishPartial));
      return outcome.status === 'ok' ? { status: 'ok', value: verifyFrameEvidence(outcome.value, selected) } : outcome;
    },
  });
}

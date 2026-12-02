import { defineNode, noSettings, numberSettings } from '../define-node.js';
import { indexedFrames, type RecordingProvider } from '../host.js';
import { verifyShuttleCandidates } from './verify.js';

export const shuttleDetect = defineNode.contract({
  id: 'shuttle.detect', version: 1,
  inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' } },
  output: { port: 'candidates', schema: 'shuttle-candidates@1' },
  algorithms: { 'bright-motion': {
    version: 1, settings: numberSettings({ maxCandidates: { defaultValue: 12, min: 1, max: 34, integer: true } }),
  } },
});

export const shuttleTrack = defineNode.contract({
  id: 'shuttle.track', version: 1, inputs: { candidates: { schema: 'shuttle-candidates@1' } },
  output: { port: 'tracks', schema: 'shuttle-tracks@1' },
  algorithms: { 'observed-paths': { version: 1, settings: noSettings } },
});

export function shuttleStages(recording: RecordingProvider) {
  return [
    shuttleDetect.implement({
      async 'bright-motion'({ frames, court }, params, { signal, onProgress }) {
        if (!frames.shuttle?.length) return { status: 'unsupported-input', reason: 'Enable shuttle frame sampling in the frame plan.' };
        const host = recording();
        const selected = indexedFrames(host.frames, frames.shuttle);
        const limit = Number(params.maxCandidates);
        const outcome = await host.detectShuttle(court, selected, limit, signal, onProgress);
        if (outcome.status !== 'ok') return outcome;
        return { status: 'ok', value: verifyShuttleCandidates(outcome.value, selected, limit, host.source) };
      },
    }),
    shuttleTrack.implement({
      'observed-paths'({ candidates }) {
        const samples = recording().trackShuttle(candidates);
        return samples.some(({ point }) => point) ? { status: 'ok', value: samples }
          : { status: 'insufficient-evidence', reason: 'No continuous shuttle path could be identified.' };
      },
    }),
  ];
}

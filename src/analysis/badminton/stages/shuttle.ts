import { defineNode, noSettings, numberSettings } from '../define-node.js';
import { indexedFrames, type RecordingProvider } from '../host.js';
import type { DetectedCourt, FlowContext, FlowParameters, FramePlan } from '../ports.js';
import { verifyShuttleCandidates } from './verify.js';

const maxCandidates = { defaultValue: 12, min: 1, max: 34, integer: true, label: 'Maximum shuttle candidates per frame' };
const yoloSettings = numberSettings({
  maxCandidates, scoreThreshold: { defaultValue: 0.15, min: 0, max: 1, label: 'Detection confidence threshold' },
});

export const shuttleDetect = defineNode.contract({
  id: 'shuttle.detect', version: 1, title: 'Detect shuttle',
  inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' } },
  output: { port: 'candidates', schema: 'shuttle-candidates@1' },
  algorithms: {
    'bright-motion': { version: 1, title: 'Bright motion', settings: numberSettings({ maxCandidates }) },
    'yolo11s-shuttle': { version: 1, title: 'YOLO11s shuttle', settings: yoloSettings },
  },
});

export const shuttleTrack = defineNode.contract({
  id: 'shuttle.track', version: 1, title: 'Track shuttle', inputs: { candidates: { schema: 'shuttle-candidates@1' } },
  output: { port: 'tracks', schema: 'shuttle-tracks@1' },
  algorithms: { 'observed-paths': { version: 1, title: 'Observed flight paths', settings: noSettings } },
});

export function shuttleStages(recording: RecordingProvider) {
  const detect = (id: 'bright-motion' | 'yolo11s-shuttle') => async (
    { frames, court }: { frames: FramePlan; court: DetectedCourt }, params: FlowParameters, { signal, onProgress }: FlowContext,
  ) => {
    if (!frames.shuttle?.length) return { status: 'unsupported-input' as const, reason: 'Enable shuttle frame sampling in the frame plan.' };
    const host = recording();
    const selected = indexedFrames(host.frames, frames.shuttle);
    const limit = Number(params.maxCandidates);
    const outcome = id === 'bright-motion'
      ? await host.detectShuttle(court, selected, limit, signal, onProgress)
      : await host.detectYoloShuttle?.(court, selected, limit, Number(params.scoreThreshold), signal, onProgress);
    if (!outcome) return { status: 'unsupported-input' as const, reason: 'This host does not provide YOLO shuttle detection.' };
    if (outcome.status !== 'ok') return outcome;
    return { status: 'ok' as const, value: verifyShuttleCandidates(outcome.value, selected, limit, host.source) };
  };
  return [
    shuttleDetect.implement({
      'bright-motion': detect('bright-motion'),
      'yolo11s-shuttle': detect('yolo11s-shuttle'),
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

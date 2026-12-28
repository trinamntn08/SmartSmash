import { defineNode, noSettings, numberSettings } from '../define-node.js';
import { indexedFrames, type RecordingProvider } from '../host.js';
import type { DetectedCourt, FlowContext, FlowParameters, FramePlan } from '../ports.js';
import { verifyShuttleCandidates } from './verify.js';
import { trackKalmanCandidates } from '../kalman.js';

const temporalSettings = (limit: number) => numberSettings({
  scoreThreshold: { defaultValue: 0.5, min: 0, max: 1, label: 'Heatmap threshold' },
  crop: { defaultValue: 0, min: 0, max: 1, integer: true, label: 'Court and air crop (0 full, 1 crop)' },
  cpu: { defaultValue: 0, min: 0, max: 1, integer: true, label: 'Backend (0 prefer WebGPU, 1 CPU)' },
  overlap: { defaultValue: 0, min: 0, max: limit, integer: true, label: 'Overlapping frames per window' },
});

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
    'tracknet-v3': { version: 1, title: 'TrackNet V3', settings: temporalSettings(7) },
    wasb: { version: 1, title: 'WASB badminton', settings: temporalSettings(2) },
  },
});

export const shuttleTrack = defineNode.contract({
  id: 'shuttle.track', version: 1, title: 'Track shuttle', inputs: { candidates: { schema: 'shuttle-candidates@1' } },
  output: { port: 'tracks', schema: 'shuttle-tracks@1' },
  algorithms: {
    'observed-paths': { version: 1, title: 'Observed flight paths', settings: noSettings },
    kalman: { version: 1, title: 'Kalman association', settings: numberSettings({
      confidenceWeight: { defaultValue: 0.3, min: 0, max: 1, label: 'Detection weight' },
      gateSigma: { defaultValue: 4, min: 1, max: 12, label: 'Gate (standard deviations)' },
      noisePx: { defaultValue: 3, min: 0.1, max: 50, label: 'Measurement noise (px)' },
      covarianceScore: { defaultValue: 1, min: 0, max: 1, integer: true, label: 'Proximity (0 image width, 1 uncertainty)' },
    }) },
  },
});

export function shuttleStages(recording: RecordingProvider) {
  const detect = (id: 'bright-motion' | 'yolo11s-shuttle' | 'tracknet-v3' | 'wasb') => async (
    { frames, court }: { frames: FramePlan; court: DetectedCourt }, params: FlowParameters, { signal, onProgress }: FlowContext,
  ) => {
    if (!frames.shuttle?.length) return { status: 'unsupported-input' as const, reason: 'Enable shuttle frame sampling in the frame plan.' };
    const host = recording();
    const selected = indexedFrames(host.frames, frames.shuttle);
    const limit = Number(params.maxCandidates ?? 1);
    const outcome = id === 'bright-motion'
      ? await host.detectShuttle(court, selected, limit, signal, onProgress)
      : id === 'yolo11s-shuttle'
        ? await host.detectYoloShuttle?.(court, selected, limit, Number(params.scoreThreshold), signal, onProgress)
        : await host.detectTemporalShuttle?.(court, selected, id, {
          threshold: Number(params.scoreThreshold), crop: !!params.crop, cpu: !!params.cpu, overlap: Number(params.overlap),
        }, signal, onProgress);
    if (!outcome) return { status: 'unsupported-input' as const, reason: id === 'yolo11s-shuttle'
      ? 'This host does not provide YOLO shuttle detection.' : 'Run temporal models in the local SmartFlow editor.' };
    if (outcome.status !== 'ok') return outcome;
    return { status: 'ok' as const, value: verifyShuttleCandidates(outcome.value, selected, limit, host.source) };
  };
  return [
    shuttleDetect.implement({
      'bright-motion': detect('bright-motion'),
      'yolo11s-shuttle': detect('yolo11s-shuttle'),
      'tracknet-v3': detect('tracknet-v3'),
      wasb: detect('wasb'),
    }),
    shuttleTrack.implement({
      kalman({ candidates }, params) {
        const samples = trackKalmanCandidates(candidates, {
          confidenceWeight: Number(params.confidenceWeight), gateSigma: Number(params.gateSigma),
          noisePx: Number(params.noisePx), covarianceScore: Number(params.covarianceScore), width: recording().source.width,
        });
        return samples.some(({ point }) => point) ? { status: 'ok', value: samples }
          : { status: 'insufficient-evidence', reason: 'No observed shuttle path passed the association gate.' };
      },
      'observed-paths'({ candidates }) {
        const samples = recording().trackShuttle(candidates);
        return samples.some(({ point }) => point) ? { status: 'ok', value: samples }
          : { status: 'insufficient-evidence', reason: 'No continuous shuttle path could be identified.' };
      },
    }),
  ];
}

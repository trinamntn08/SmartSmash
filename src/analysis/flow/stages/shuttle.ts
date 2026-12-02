import { finitePoint } from '../../../geometry/projective';
import { MediaError } from '../../../media/media-error';
import { detectShuttleCandidates, trackShuttleCandidates } from '../../rally/shuttle-flow';
import type { RecordingProvider } from '../browser/recording';
import { defineNode, numberSettings } from '../registry';

const emptySettings = numberSettings();

export function shuttleStages(recording: RecordingProvider) {
  return [
    defineNode({
      id: 'shuttle.detect', version: 1,
      inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' } },
      output: { port: 'candidates', schema: 'shuttle-candidates@1' },
      algorithms: { 'bright-motion': {
        version: 1, settings: numberSettings({ maxCandidates: { defaultValue: 12, min: 1, max: 34, integer: true } }),
        async run({ frames, court }, params, { signal, onProgress }) {
          if (!frames.shuttle?.length) return { status: 'unsupported-input', reason: 'Enable shuttle frame sampling in the frame plan.' };
          const { media, indexedFrames } = recording();
          const { width, height } = media.geometry;
          const selected = indexedFrames(frames.shuttle);
          const limit = Number(params.maxCandidates);
          const rows = await detectShuttleCandidates(media, court, selected, limit, signal, onProgress).catch((error: unknown) => {
            if (error instanceof MediaError) return error;
            throw error;
          });
          if (rows instanceof MediaError) return { status: 'unsupported-input', reason: rows.issue.message };
          if (rows.length !== selected.length || rows.some(({ frameId, timeUs, candidates, offset, cutBefore }, index) =>
            frameId !== selected[index].id || timeUs !== selected[index].presentationUs || typeof cutBefore !== 'boolean'
            || (offset !== null && !finitePoint(offset)) || candidates.length > limit || candidates.some(({ point, strength }) =>
              !finitePoint(point) || point.x < 0 || point.x >= width || point.y < 0 || point.y >= height
              || !Number.isFinite(strength) || strength < 0))) throw new Error('Invalid shuttle candidate evidence.');
          return { status: 'ok', value: rows };
        },
      } },
    }),
    defineNode({
      id: 'shuttle.track', version: 1, inputs: { candidates: { schema: 'shuttle-candidates@1' } },
      output: { port: 'tracks', schema: 'shuttle-tracks@1' },
      algorithms: { 'observed-paths': { version: 1, settings: emptySettings,
        run({ candidates }) {
          const samples = trackShuttleCandidates(candidates);
          return samples.some(({ point }) => point) ? { status: 'ok', value: samples }
            : { status: 'insufficient-evidence', reason: 'No continuous shuttle path could be identified.' };
        },
      } },
    }),
  ];
}

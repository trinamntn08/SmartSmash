import { defineNode, numberSettings } from '../define-node.js';
import { indexedFrames, type RecordingProvider } from '../host.js';
import type { ContactCandidateMode, FlowContext, FlowParameters, FramePlan } from '../ports.js';

/**
 * A frame plan without shuttle samples, such as the near-side preset's, is sampled at this period instead.
 * It is a parameter so the period shows in the inspector, the saved graph and the step's cache key.
 */
const settings = numberSettings({
  fallbackPeriodUs: {
    defaultValue: 32_000, min: 1, max: 10_000_000, integer: true, label: 'Sample period without a shuttle plan (µs)',
  },
});

export const contactCandidates = defineNode.contract({
  id: 'contact.candidates', version: 1, title: 'Find contact candidates', inputs: { frames: { schema: 'frame-plan@1' } },
  output: { port: 'candidates', schema: 'contact-candidates@1' },
  algorithms: {
    'yolo-pose': { version: 1, title: 'YOLO pose motion', settings },
    'yolo-shuttle': { version: 1, title: 'YOLO shuttle flight', settings },
    'yolo-pose-shuttle': { version: 1, title: 'YOLO pose + shuttle', settings },
  },
});

export function contactCandidatesStage(recording: RecordingProvider) {
  const run = (mode: ContactCandidateMode) => async (
    { frames }: { frames: FramePlan }, params: FlowParameters, { signal, onProgress }: FlowContext,
  ) => {
    const host = recording();
    if (!host.detectContactCandidates) return {
      status: 'unsupported-input' as const, reason: 'YOLO contact inference is unavailable on this host.',
    };
    const selected = indexedFrames(host.frames, frames.shuttle ?? host.sampleFrames(Number(params.fallbackPeriodUs)));
    const outcome = await host.detectContactCandidates(selected, mode, signal, onProgress);
    if (outcome.status !== 'ok') return outcome;
    const frameIds = new Map(selected.map(({ presentationUs, id }) => [presentationUs, id]));
    const candidates = outcome.value.map((timeUs, index) => {
      const frameId = frameIds.get(timeUs);
      if (frameId === undefined || (index > 0 && timeUs <= outcome.value[index - 1])) {
        throw new Error('YOLO contact candidates must identify distinct sampled frames in presentation order.');
      }
      return { frameId, timeUs };
    });
    return { status: 'ok' as const, value: candidates };
  };
  return contactCandidates.implement({
    'yolo-pose': run('yolo-pose'), 'yolo-shuttle': run('yolo-shuttle'), 'yolo-pose-shuttle': run('yolo-pose-shuttle'),
  });
}

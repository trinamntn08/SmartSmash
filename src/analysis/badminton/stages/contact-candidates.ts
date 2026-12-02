import { defineNode, noSettings } from '../define-node.js';
import { indexedFrames, type RecordingProvider } from '../host.js';
import type { ContactCandidateMode, FlowContext, FlowParameters, FramePlan } from '../ports.js';

const algorithm = { version: 1, settings: noSettings };

export const contactCandidates = defineNode.contract({
  id: 'contact.candidates', version: 1, inputs: { frames: { schema: 'frame-plan@1' } },
  output: { port: 'candidates', schema: 'contact-candidates@1' },
  algorithms: { 'yolo-pose': algorithm, 'yolo-shuttle': algorithm, 'yolo-pose-shuttle': algorithm },
});

export function contactCandidatesStage(recording: RecordingProvider) {
  const run = (mode: ContactCandidateMode) => async (
    { frames }: { frames: FramePlan }, _params: FlowParameters, { signal, onProgress }: FlowContext,
  ) => {
    const host = recording();
    if (!host.detectContactCandidates) return {
      status: 'unsupported-input' as const, reason: 'YOLO contact inference is unavailable on this host.',
    };
    const selected = indexedFrames(host.frames, frames.shuttle ?? host.sampleFrames(32_000));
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

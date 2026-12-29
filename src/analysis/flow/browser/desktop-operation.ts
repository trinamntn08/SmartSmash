import { openPresentationMedia } from '../../../media/local-media';
import { invokeOperation, type FlowProgress, type OperationRequest } from '../../../flow';
import type { FlowPortValues } from '../../badminton/ports';
import { createStageRegistry } from '../../badminton/stages';
import { openBrowserStageHost } from './services';

/** The native scheduler supplies settled inputs. Reuse the browser's stage implementations and media workers. */
export async function runOperation(file: File, request: OperationRequest, onProgress: FlowProgress) {
  const opened = await openPresentationMedia(file);
  if (!opened.ok) return { status: 'unsupported-input', reason: opened.issue.message };
  const media = opened.value;
  let host: ReturnType<typeof openBrowserStageHost> | undefined;
  try {
    if (media.timeline !== 'presentation') throw new Error('Expected a local presentation recording.');
    const active = host = openBrowserStageHost(media);
    return await invokeOperation(createStageRegistry(() => active), request, {
      source: active.source, frames: active.frames, signal: new AbortController().signal, onProgress,
    }, (schema, input) => {
      if (schema === 'recording@1' && (input as FlowPortValues['recording@1']).sourceSha256 !== active.source.sourceSha256) {
        throw new Error('The input belongs to a different recording.');
      }
    });
  } finally {
    host?.dispose();
    media.dispose();
  }
}

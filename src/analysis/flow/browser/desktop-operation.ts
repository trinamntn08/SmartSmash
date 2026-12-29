import { openPresentationMedia } from '../../../media/local-media';
import type { FlowParameters, FlowPortValues, FlowProgress, FlowSchema, VersionRef } from '../../badminton/ports';
import { createStageRegistry } from '../../badminton/stages';
import { openBrowserStageHost } from './services';

interface Operation {
  contract: VersionRef;
  algorithm: VersionRef;
  params: FlowParameters;
  inputs: Record<string, unknown>;
}

/** The native scheduler supplies settled inputs. Reuse the browser's stage implementations and media workers. */
export async function runOperation(file: File, request: Operation, onProgress: FlowProgress) {
  const opened = await openPresentationMedia(file);
  if (!opened.ok) return { status: 'unsupported-input', reason: opened.issue.message };
  const media = opened.value;
  let host: ReturnType<typeof openBrowserStageHost> | undefined;
  try {
    if (media.timeline !== 'presentation') throw new Error('Expected a local presentation recording.');
    const active = host = openBrowserStageHost(media);
    const { contract, algorithm, inputs, params } = request;
    const definition = createStageRegistry(() => active).get(contract.id);
    if (definition?.version !== contract.version) throw new Error(`Unsupported contract ${contract.id}@${contract.version}.`);
    const method = definition.algorithms.get(algorithm.id);
    if (method?.version !== algorithm.version) throw new Error(`Unsupported algorithm ${algorithm.id}@${algorithm.version}.`);
    const values: Record<string, FlowPortValues[FlowSchema]> = Object.create(null);
    for (const [port, spec] of Object.entries(definition.inputs)) {
      const input = inputs[port];
      if (input == null) {
        if (!spec.optional) throw new Error(`Missing required input ${port}.`);
        continue;
      }
      if (spec.schema === 'recording@1' && (input as FlowPortValues['recording@1']).sourceSha256 !== active.source.sourceSha256) {
        throw new Error('The input belongs to a different recording.');
      }
      // The Qt registry type-checks connections before dispatch.
      values[port] = input as FlowPortValues[FlowSchema];
    }
    return await method.run(values, method.settings(params), {
      source: active.source, frames: active.frames, signal: new AbortController().signal, onProgress,
    });
  } finally {
    host?.dispose();
    media.dispose();
  }
}

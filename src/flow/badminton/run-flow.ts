import type { FlowParameters } from '../contracts.js';
import type { NodeDefinition } from '../registry.js';
import { createProjectedFlowRunner, type RunnerOptions } from '../run-flow.js';
import type { FlowNodeArtifact, FlowPortValues, FlowRun, FlowSchema, RecordingContext } from './contracts.js';

/** Project the connected replay branch for both live updates and exported runs. */
export function createFlowRunner(
  registry: ReadonlyMap<string, NodeDefinition<FlowPortValues, RecordingContext>>,
  context: RecordingContext, provenance: FlowParameters, options: RunnerOptions = {},
) {
  return createProjectedFlowRunner(registry, context, provenance, options, (snapshot, compiled, artifacts): FlowRun => {
    const replay = snapshot.resolvedGraph?.nodes.map(({ id }) => compiled.get(id))
      .find((entry) => entry?.definition.output.schema === 'replay@1');
    const samplingId = replay && compiled.get(replay.producers.get('detections') ?? replay.producers.get('shuttleCandidates') ?? '')
      ?.producers.get('frames');
    const values = new Map<FlowSchema, FlowNodeArtifact>();
    for (const artifact of artifacts.values()) {
      if (!values.has(artifact.schema) || artifact.outcome.status === 'ok') values.set(artifact.schema, artifact);
    }
    function selected(schema: FlowSchema, port?: string) {
      if (replay && port) {
        const producer = replay.producers.get(port);
        return producer === undefined ? undefined : artifacts.get(producer);
      }
      return values.get(schema);
    }
    function value<K extends FlowSchema>(schema: K, port?: string): FlowPortValues[K] | undefined {
      const result = selected(schema, port)?.outcome;
      return result?.status === 'ok' ? result.value as FlowPortValues[K] : undefined;
    }
    const courtFailure = selected('court-fit@1', 'court')?.outcome;
    const tracking = value('player-tracks@1', 'tracks');
    const selectedSampling = samplingId === undefined ? undefined : artifacts.get(samplingId)?.outcome;
    const selectedReplay = replay ? artifacts.get(replay.node.id)?.outcome : undefined;
    return {
      ...snapshot,
      framePlan: selectedSampling?.status === 'ok' ? selectedSampling.value as FlowPortValues['frame-plan@1'] : value('frame-plan@1'),
      court: value('court-fit@1', 'court') ?? (courtFailure?.status === 'insufficient-evidence' ? {
        status: 'unavailable', reason: courtFailure.reason === 'ambiguous-court' ? 'ambiguous-court' : 'insufficient-evidence',
      } : undefined),
      detections: value('player-detections@1', 'detections'),
      players: tracking?.result,
      trackFrames: tracking?.sourceFrames,
      alignment: value('frame-evidence@1', 'alignment'),
      replay: selectedReplay?.status === 'ok' ? selectedReplay.value as FlowPortValues['replay@1'] : undefined,
      net: value('net-evidence@1', 'net'),
      shuttleCandidates: value('shuttle-candidates@1', 'shuttleCandidates'),
      shuttleTracks: value('shuttle-tracks@1', 'shuttleTracks'),
      contacts: value('contact-events@1', 'contacts'),
      rallies: value('rally-intervals@1', 'rallies'),
    };
  });
}

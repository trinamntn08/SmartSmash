import type { FlowParameters } from '../contracts.js';
import type { NodeDefinition } from '../registry.js';
import { createProjectedFlowRunner, type RunnerOptions } from '../run-flow.js';
import type { FlowNodeArtifact, FlowPortValues, FlowRun, FlowSchema, RecordingContext } from './ports.js';
import { replayInputs, replayOutput, type ReplayPort } from './replay-ports.js';

type ReplayInput<K extends ReplayPort> = FlowPortValues[(typeof replayInputs)[K]['schema']];

/** Run a badminton graph and project the branch connected to its replay step onto replay fields. */
export function createBadmintonRunner(
  registry: ReadonlyMap<string, NodeDefinition<FlowPortValues, RecordingContext>>,
  context: RecordingContext, provenance: FlowParameters, options: RunnerOptions = {},
) {
  return createProjectedFlowRunner(registry, context, provenance, options, (snapshot, compiled, artifacts): FlowRun => {
    const replay = snapshot.resolvedGraph?.nodes.map(({ id }) => compiled.get(id))
      .find((entry) => entry?.definition.output.schema === replayOutput.schema);
    // Without a replay step, each field falls back to the latest usable artifact of its schema.
    const latest = new Map<FlowSchema, FlowNodeArtifact>();
    for (const artifact of artifacts.values()) {
      if (!latest.has(artifact.schema) || artifact.outcome.status === 'ok') latest.set(artifact.schema, artifact);
    }
    function connected(port: ReplayPort) {
      if (!replay) return latest.get(replayInputs[port].schema);
      const producer = replay.producers.get(port);
      return producer === undefined ? undefined : artifacts.get(producer);
    }
    function input<K extends ReplayPort>(port: K): ReplayInput<K> | undefined {
      const outcome = connected(port)?.outcome;
      // Compilation matched the producer's schema to this port.
      return outcome?.status === 'ok' ? outcome.value as ReplayInput<K> : undefined;
    }
    // The frame plan shown with a run is the one that sampled the displayed detections or shuttle candidates.
    const sampled = replay && (replay.producers.get('detections') ?? replay.producers.get('shuttleCandidates'));
    const samplingId = sampled === undefined ? undefined : compiled.get(sampled)?.producers.get('frames');
    const sampling = samplingId === undefined ? undefined : artifacts.get(samplingId)?.outcome;
    const anyPlan = latest.get('frame-plan@1')?.outcome;
    const courtFailure = connected('court')?.outcome;
    const tracking = input('tracks');
    const output = replay ? artifacts.get(replay.node.id)?.outcome : undefined;
    return {
      ...snapshot,
      framePlan: sampling?.status === 'ok' ? sampling.value as FlowPortValues['frame-plan@1']
        : anyPlan?.status === 'ok' ? anyPlan.value as FlowPortValues['frame-plan@1'] : undefined,
      court: input('court') ?? (courtFailure?.status === 'insufficient-evidence' ? {
        status: 'unavailable', reason: courtFailure.code === 'ambiguous-court' ? 'ambiguous-court' : 'insufficient-evidence',
      } : undefined),
      detections: input('detections'),
      players: tracking?.result,
      trackFrames: tracking?.sourceFrames,
      alignment: input('alignment'),
      replay: output?.status === 'ok' ? output.value as FlowPortValues['replay@1'] : undefined,
      net: input('net'),
      shuttleCandidates: input('shuttleCandidates'),
      shuttleTracks: input('shuttleTracks'),
      contacts: input('contacts'),
      rallies: input('rallies'),
    };
  });
}

import type { FlowGraph, FlowNodeArtifact, FlowPortValues, FlowRun, FlowSchema } from './ports.js';
import { frameAlignment } from './stages/frames.js';
import { playerDetect, playerTrack } from './stages/players.js';
import { replayOutput } from './stages/replay.js';

/** What an editor shows for one selected step of a run. */
export interface BranchReading {
  /** The value of this schema on the selected step's branch, when a step there produced one. */
  value<Schema extends FlowSchema>(schema: Schema): FlowPortValues[Schema] | undefined;
  /** The selected step's own output schema, once it has an artifact. */
  readonly schema?: FlowSchema;
  /** The player detection and tracking steps whose overlays belong to the selection. */
  readonly detectorId?: string;
  readonly trackerId?: string;
  /** Several steps of this kind share the selection's inputs, so the editor asks the person to pick one. */
  readonly ambiguous?: 'detector' | 'tracker';
}

interface PlayerBranch {
  readonly detectorId?: string;
  readonly trackerId?: string;
  readonly ambiguous?: 'detector' | 'tracker';
}

/** Use the chosen step and its inputs, even when another branch emits values of the same type. */
function branchArtifacts(run: FlowRun, selected: string): FlowNodeArtifact[] {
  const replay = run.graph.nodes.some(({ id, contract }) => id === selected && contract.id === replayOutput.id);
  const inputs = (id: string) => run.graph.edges.filter(({ to }) => to.node === id).map(({ from }) => from.node);
  // A replay step shows exactly what is wired to it. Any other step shows everything upstream of it.
  const pending = replay ? [selected, ...inputs(selected)] : [selected];
  const visited = new Set<string>();
  const artifacts: FlowNodeArtifact[] = [];
  for (const id of pending) {
    if (visited.has(id)) continue;
    visited.add(id);
    const artifact = run.artifacts?.find(({ nodeId }) => nodeId === id);
    if (artifact) artifacts.push(artifact);
    if (!replay) pending.push(...inputs(id));
  }
  return artifacts;
}

/** Follow explicit player connections. A shared alignment can feed several competing detectors. */
function playerBranch(graph: FlowGraph, selected: string): PlayerBranch {
  const contract = graph.nodes.find(({ id }) => id === selected)?.contract.id;
  const input = (node: string, port: string) => graph.edges.find(({ to }) => to.node === node && to.port === port)?.from.node;
  if (contract !== frameAlignment.id && contract !== playerDetect.id) return {
    detectorId: input(selected, 'detections'),
    trackerId: contract === playerTrack.id ? selected : input(selected, 'tracks'),
  };
  const court = input(selected, 'court');
  const detectors = contract === playerDetect.id ? [selected] : graph.nodes
    .filter(({ id, contract }) => contract.id === playerDetect.id && input(id, 'evidence') === selected && input(id, 'court') === court)
    .map(({ id }) => id);
  if (detectors.length !== 1) return detectors.length > 1 ? { ambiguous: 'detector' } : {};
  const detectorId = detectors[0];
  const trackers = graph.nodes.filter(({ id, contract }) => contract.id === playerTrack.id
    && input(id, 'detections') === detectorId && input(id, 'court') === court);
  return {
    detectorId, trackerId: trackers.length === 1 ? trackers[0].id : undefined,
    ...(trackers.length > 1 && { ambiguous: 'tracker' as const }),
  };
}

/**
 * Read a run from the point of view of one step. A cancelled run has no branch to show. With
 * `playerOverlays`, the reading also covers the detector and tracker that belong to the selection, so an
 * alignment or detection step can show the boxes and labels computed from it.
 */
export function readBranch(run: FlowRun | null, selected: string | null, playerOverlays = false): BranchReading {
  const live = run && selected && run.phase !== 'cancelled' ? { run, selected } : undefined;
  const artifacts = live ? branchArtifacts(live.run, live.selected) : [];
  const players = playerOverlays && live ? playerBranch(live.run.graph, live.selected) : undefined;
  for (const id of [players?.detectorId, players?.trackerId]) {
    const artifact = id && run?.artifacts?.find(({ nodeId }) => nodeId === id);
    if (artifact && !artifacts.includes(artifact)) artifacts.push(artifact);
  }
  return {
    value<Schema extends FlowSchema>(schema: Schema) {
      const outcome = artifacts.find((artifact) => artifact.schema === schema)?.outcome;
      return outcome?.status === 'ok' ? outcome.value as FlowPortValues[Schema] : undefined;
    },
    schema: artifacts.find(({ nodeId }) => nodeId === selected)?.schema,
    ...players,
  };
}

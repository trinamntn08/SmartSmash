import { useMemo } from 'react';
import type { FlowGraph, FlowPortValues, FlowRun, FlowSchema } from '../analysis/badminton';
import { playerMovementAt } from '../analysis/players/player-movement';

/** Use the chosen step and its inputs, even when another branch emits values of the same type. */
function ancestors(run: FlowRun | null, selected: string | null) {
  if (!run || !selected || run.phase === 'cancelled') return [];
  const replay = run.graph.nodes.some(({ id, contract }) => id === selected && contract.id === 'replay.output');
  const inputs = (id: string) => run.graph.edges.filter(({ to }) => to.node === id).map(({ from }) => from.node);
  const pending = replay ? [selected, ...inputs(selected)] : [selected];
  const visited = new Set<string>();
  const artifacts = [];
  for (const id of pending) {
    if (visited.has(id)) continue;
    visited.add(id);
    const artifact = run.artifacts?.find(({ nodeId }) => nodeId === id);
    if (artifact) artifacts.push(artifact);
    if (!replay) pending.push(...inputs(id));
  }
  return artifacts;
}

export function frameMap<T extends { readonly frameId: string }>(rows: readonly T[] | undefined) {
  return new Map(rows?.map((row) => [row.frameId, row]));
}

/** Follow explicit player connections. A shared alignment can feed several competing detectors. */
function viewerPlayerBranch(graph: FlowGraph, selected: string): {
  detectorId?: string;
  trackerId?: string;
  branchNote?: string;
} {
  const contract = graph.nodes.find(({ id }) => id === selected)?.contract.id;
  const input = (node: string, port: string) => graph.edges.find(({ to }) => to.node === node && to.port === port)?.from.node;
  if (contract !== 'frames.prepare' && contract !== 'player.detect') return {
    detectorId: input(selected, 'detections'),
    trackerId: contract === 'player.track' ? selected : input(selected, 'tracks'),
  };
  const court = input(selected, 'court');
  const detectors = contract === 'player.detect' ? [selected] : graph.nodes
    .filter(({ id, contract }) => contract.id === 'player.detect' && input(id, 'evidence') === selected && input(id, 'court') === court)
    .map(({ id }) => id);
  if (detectors.length !== 1) return {
    branchNote: detectors.length > 1 ? 'Select a Player detection step to see boxes for its branch.' : undefined,
  };
  const detectorId = detectors[0];
  const trackers = graph.nodes.filter(({ id, contract }) => contract.id === 'player.track'
    && input(id, 'detections') === detectorId && input(id, 'court') === court);
  return {
    detectorId, trackerId: trackers.length === 1 ? trackers[0].id : undefined,
    branchNote: trackers.length > 1 ? 'Select a Player tracking step to see labels for its branch.' : undefined,
  };
}

export function useBranchArtifacts(run: FlowRun | null, node: string | null, includePlayerOverlays = false) {
  return useMemo(() => {
    const artifacts = ancestors(run, node);
    const players = includePlayerOverlays && run && node && run.phase !== 'cancelled'
      ? viewerPlayerBranch(run.graph, node) : undefined;
    for (const id of [players?.detectorId, players?.trackerId]) {
      const artifact = id && run?.artifacts?.find(({ nodeId }) => nodeId === id);
      if (artifact && !artifacts.includes(artifact)) artifacts.push(artifact);
    }
    function value<Schema extends FlowSchema>(schema: Schema): FlowPortValues[Schema] | undefined {
      const outcome = artifacts.find((artifact) => artifact.schema === schema)?.outcome;
      return outcome?.status === 'ok' ? outcome.value as FlowPortValues[Schema] : undefined;
    }
    return { value, schema: artifacts.find(({ nodeId }) => nodeId === node)?.schema, ...players };
  }, [run, node, includePlayerOverlays]);
}

export function playersAt(tracked: FlowPortValues['player-tracks@1']['result'] | undefined, timeUs: number) {
  if (tracked?.status === 'tracked' && timeUs >= tracked.startUs && timeUs <= tracked.endUs) {
    return playerMovementAt(tracked.tracks, tracked.startUs, timeUs);
  }
}

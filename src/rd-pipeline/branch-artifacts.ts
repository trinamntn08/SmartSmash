import { useMemo } from 'react';
import type { FlowPortValues, FlowRun, FlowSchema } from '../analysis/badminton';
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

export function useBranchArtifacts(run: FlowRun | null, node: string | null) {
  return useMemo(() => {
    const artifacts = ancestors(run, node);
    function value<Schema extends FlowSchema>(schema: Schema): FlowPortValues[Schema] | undefined {
      const outcome = artifacts.find((artifact) => artifact.schema === schema)?.outcome;
      return outcome?.status === 'ok' ? outcome.value as FlowPortValues[Schema] : undefined;
    }
    return { value, schema: artifacts.find(({ nodeId }) => nodeId === node)?.schema };
  }, [run, node]);
}

export function playersAt(tracked: FlowPortValues['player-tracks@1']['result'] | undefined, timeUs: number) {
  if (tracked?.status === 'tracked' && timeUs >= tracked.startUs && timeUs <= tracked.endUs) {
    return playerMovementAt(tracked.tracks, tracked.startUs, timeUs);
  }
}

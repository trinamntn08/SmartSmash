import { useMemo } from 'react';
import { readBranch, type FlowPortValues, type FlowRun } from '../analysis/badminton';
import { playerMovementAt } from '../analysis/players/player-movement';

const branchNotes = {
  detector: 'Select a Player detection step to see boxes for its branch.',
  tracker: 'Select a Player tracking step to see labels for its branch.',
};

export function frameMap<T extends { readonly frameId: string }>(rows: readonly T[] | undefined) {
  return new Map(rows?.map((row) => [row.frameId, row]));
}

export function useBranchArtifacts(run: FlowRun | null, node: string | null, includePlayerOverlays = false) {
  return useMemo(() => {
    const { ambiguous, ...branch } = readBranch(run, node, includePlayerOverlays);
    return { ...branch, branchNote: ambiguous && branchNotes[ambiguous] };
  }, [run, node, includePlayerOverlays]);
}

export function playersAt(tracked: FlowPortValues['player-tracks@1']['result'] | undefined, timeUs: number) {
  if (tracked?.status === 'tracked' && timeUs >= tracked.startUs && timeUs <= tracked.endUs) {
    return playerMovementAt(tracked.tracks, tracked.startUs, timeUs);
  }
}

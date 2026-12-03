import { useMemo } from 'react';
import type { FlowPortValues, FlowRun } from '../analysis/badminton';
import { createCourtFrameAligner } from '../analysis/court/court-alignment';
import type { IndexedFrame } from '../measurement/contracts';
import { PlayerAnalytics } from '../review/RallyOverlays';
import { frameMap, playersAt, useBranchArtifacts } from './branch-artifacts';

export function PipelineResults({ run, node, frame, image, width, height, viewerCourt, viewerAlignment, viewerAligned }: {
  readonly run: FlowRun | null;
  readonly node: string | null;
  readonly frame: IndexedFrame | null;
  readonly image: CanvasImageSource | null;
  readonly width: number;
  readonly height: number;
  readonly viewerCourt: FlowPortValues['court-fit@1'] | null;
  readonly viewerAlignment: FlowPortValues['frame-evidence@1'] | undefined;
  readonly viewerAligned: boolean;
}) {
  const { value } = useBranchArtifacts(run, node);
  const court = value('court-fit@1') ?? null;
  const net = value('net-evidence@1');
  const tracks = value('player-tracks@1')?.result;
  const evidence = value('frame-evidence@1');
  const rows = useMemo(() => frameMap(evidence), [evidence]);
  // For a different court branch, check the same presented pixels with that branch's alignment.
  const needsAlignment = viewerCourt !== court || viewerAlignment !== evidence;
  const alignCourt = useMemo(() => needsAlignment && court?.alignment
    ? createCourtFrameAligner(court.alignment, width, height) : undefined, [needsAlignment, court, width, height]);
  const offset = frame && rows.get(frame.id)?.offset;
  const aligned = useMemo(() => {
    if (!needsAlignment) return viewerAligned;
    if (!frame || offset !== undefined) return offset != null;
    return !alignCourt || Boolean(image && alignCourt(image));
  }, [needsAlignment, viewerAligned, frame, offset, alignCourt, image]);
  const players = frame && aligned ? playersAt(tracks, frame.presentationUs) : undefined;
  const tracker = run?.graph.nodes.find(({ id }) => id === node)?.contract.id === 'player.track'
    ? node : run?.graph.edges.find(({ to }) => to.node === node && to.port === 'tracks')?.from.node;
  const report = run?.nodes.find(({ id }) => id === tracker);

  if (tracks?.status === 'tracked') return <PlayerAnalytics players={players} presentation scope="recording"
    trackingInProgress={report?.status === 'running'} netY={net?.floorYM ?? court?.netY} />;
  let note = report?.reason ?? 'Player tracks are unavailable for this output.';
  if (!run) note = 'Run the workflow to see player distances and the court map.';
  else if (run.phase === 'cancelled') note = 'Run the workflow again to see player results.';
  else if (report?.status === 'running' || report?.status === 'waiting') note = 'Waiting for tracked players.';
  return <div className="pipeline-results-empty"><h3>Player tracking</h3><p>{note}</p></div>;
}

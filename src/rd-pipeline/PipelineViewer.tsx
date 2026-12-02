import { useMemo, useState } from 'react';
import type { FlowPortValues, FlowRun, FlowSchema } from '../analysis/badminton';
import { createCourtFrameAligner } from '../analysis/court/court-alignment';
import { playerMovementAt } from '../analysis/players/player-movement';
import type { PresentationReviewMedia } from '../media/contracts';
import { flowNodeLabel } from '../review/AnalysisFlowGraphEditor';
import { DetectionOverlay, NetOverlay, ShuttleOverlay } from '../review/AnalysisFlowWorkspace';
import { FrameViewer } from '../review/FrameViewer';
import { PlayerAnalytics } from '../review/RallyOverlays';
import { useRecordingPlayback } from '../review/useRecordingPlayback';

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

function frameMap<T extends { readonly frameId: string }>(rows: readonly T[] | undefined) {
  return new Map(rows?.map((row) => [row.frameId, row]));
}

export function PipelineViewer({ media, run, selected, results }: {
  readonly media: PresentationReviewMedia;
  readonly run: FlowRun | null;
  readonly selected: string | null;
  readonly results: boolean;
}) {
  const [position, setPosition] = useState(0);
  const upstream = useMemo(() => ancestors(run, selected), [run, selected]);
  function value<Schema extends FlowSchema>(schema: Schema): FlowPortValues[Schema] | undefined {
    const outcome = upstream.find((artifact) => artifact.schema === schema)?.outcome;
    return outcome?.status === 'ok' ? outcome.value as FlowPortValues[Schema] : undefined;
  }
  const court = value('court-fit@1') ?? null;
  const net = value('net-evidence@1');
  const alignment = value('frame-evidence@1');
  const playerTracks = value('player-tracks@1');
  const tracked = playerTracks?.result;
  const detectorOutput = value('player-detections@1');
  const candidateOutput = value('shuttle-candidates@1');
  const trackOutput = value('shuttle-tracks@1');
  const framePlan = value('frame-plan@1');
  const { width, height } = media.geometry;
  const { frames } = media.index;
  const selectedNode = run?.graph.nodes.find(({ id }) => id === selected);
  const selectedReport = run?.nodes.find(({ id }) => id === selected);
  const detectorId = selectedNode?.contract.id === 'player.detect' ? selected
    : run?.graph.edges.find(({ to }) => to.node === selected && to.port === 'detections')?.from.node;
  const detectorRunning = run?.nodes.some(({ id, status }) => id === detectorId && status === 'running');
  const inspectingTracker = selectedNode?.contract.id === 'player.track';
  const trackerId = inspectingTracker ? selected
    : run?.graph.edges.find(({ to }) => to.node === selected && to.port === 'tracks')?.from.node;
  const trackingInProgress = run?.nodes.some(({ id, status }) => id === trackerId && status === 'running');
  const detections = useMemo(() => frameMap(detectorOutput), [detectorOutput]);
  const frameAlignment = useMemo(() => frameMap(alignment), [alignment]);
  const shuttleCandidates = useMemo(() => frameMap(candidateOutput), [candidateOutput]);
  const shuttleTracks = useMemo(() => frameMap(trackOutput), [trackOutput]);
  const selectedSchema = upstream.find(({ nodeId }) => nodeId === selected)?.schema;
  const sampleRows = selectedNode?.contract.id === 'player.detect' ? detectorOutput
    : inspectingTracker ? playerTracks?.sourceFrames
    : selectedSchema === 'court-fit@1' ? framePlan?.court
      : selectedSchema === 'frame-evidence@1' ? alignment
        : detectorOutput ?? trackOutput ?? candidateOutput ?? framePlan?.players;
  const exactSamples = useMemo(() => new Set(sampleRows?.map(({ frameId }) => frameId)), [sampleRows]);
  const samplePositions = useMemo(() => exactSamples.size ? frames.flatMap(({ id }, index) => exactSamples.has(id) ? [index] : []) : [],
    [frames, exactSamples]);
  const alignCourt = useMemo(() => {
    if (court?.alignment) return createCourtFrameAligner(court.alignment, width, height);
  }, [court, width, height]);
  const playback = useRecordingPlayback(media, setPosition, alignCourt);

  function navigate(next: number) {
    if (next < 0 || next >= frames.length) return;
    playback.pause();
    setPosition(next);
  }

  return <FrameViewer media={media} position={position} frame={frames[position]} onNavigate={navigate}
    placement={null} marks={[]} playback={playback.playing} onPlaybackChange={playback.pause}
    showNavigation reviewedCount={0} resultSpeedKmh={null} automatic={{
      court: net && court ? { ...court, net: undefined } : court,
      alignCourt,
      courtOffsetAt: (frameId) => frameAlignment.get(frameId)?.offset,
      playersAt: (timeUs) => tracked?.status === 'tracked' && timeUs >= tracked.startUs && timeUs <= tracked.endUs
        ? playerMovementAt(tracked.tracks, tracked.startUs, timeUs) : undefined,
      togglePlayback: () => {
        if (playback.playing) { playback.pause(); return; }
        const start = position === frames.length - 1 ? 0 : position;
        setPosition(start);
        playback.play(start);
      },
      seekAndPlay: (next) => {
        if (next < 0 || next >= frames.length) return;
        setPosition(next);
        playback.play(next, true);
      },
      renderFrameOverlay: ({ id }, { aligned, offset }) => {
        const detection = detections.get(id);
        return <>
          {aligned && net && <NetOverlay net={net} offset={offset} width={width} height={height} />}
          {!!detection?.boxes.length && detection.offset && <DetectionOverlay sample={detection} width={width} height={height} />}
          <ShuttleOverlay candidates={shuttleCandidates.get(id)} track={shuttleTracks.get(id)} width={width} height={height} />
        </>;
      },
      renderWorkspace: (viewer, { players, frame, aligned }) => {
        const previous = samplePositions.findLast((index) => index < position);
        const next = samplePositions.find((index) => index > position);
        const detection = frame ? detections.get(frame.id) : undefined;
        let frameNote = selectedReport?.reason;
        if (!frameNote && frame && inspectingTracker && trackingInProgress) {
          if (tracked?.status !== 'tracked') frameNote = 'Collecting detections to identify near-side players.';
          else if (frame.presentationUs > tracked.endUs) frameNote = `Player tracking has reached ${(tracked.endUs / 1_000_000).toFixed(3)} s.`;
        }
        if (!frameNote && frame && detectorRunning && !detection) {
          const latest = detectorOutput?.at(-1);
          if (!latest) frameNote = 'Waiting for the first player detection sample.';
          else if (frame.presentationUs > latest.timeUs) frameNote = `Player detection has reached ${(latest.timeUs / 1_000_000).toFixed(3)} s.`;
        }
        if (!frameNote && frame && sampleRows && !exactSamples.has(frame.id)) {
          frameNote = inspectingTracker && aligned && players?.some(({ pointPx }) => pointPx)
            ? 'Player positions are interpolated between tracked samples.' : 'The selected step has no sample on this frame.';
        }
        if (!frameNote && detection?.offset === null) frameNote = 'Court alignment was unavailable for this sample.';
        if (!frameNote && detection) frameNote = `${detection.boxes.length} ${detection.boxes.length === 1 ? 'person box' : 'person boxes'} on this frame.`;
        return <div className="pipeline-viewer">
          <div className="pipeline-viewer-evidence" data-evidence-node={selectedNode?.id}>
            <strong>{selectedNode ? `${flowNodeLabel(selectedNode.contract.id)} · ${selectedNode.id}` : media.label}</strong>
            {frame && <span>{(frame.presentationUs / 1_000_000).toFixed(3)} s video time</span>}
          </div>
          <div className="pipeline-viewer-notes">
            {playback.failure && <p role="alert">Playback is unavailable. You can still review individual frames.</p>}
            {frameNote && <p>{frameNote}</p>}
            {exactSamples.size > 0 && <div className="pipeline-sample-actions">
              <button type="button" disabled={previous === undefined} onClick={() => previous !== undefined && navigate(previous)}>Previous sample</button>
              <button type="button" disabled={next === undefined} onClick={() => next !== undefined && navigate(next)}>Next sample</button>
            </div>}
          </div>
          <div className="pipeline-viewer-body">
            {viewer}
            {results && <aside className="pipeline-player-results" aria-label="Player results">
              {tracked?.status === 'tracked'
                ? <PlayerAnalytics players={aligned ? players : undefined} presentation scope="recording" trackingInProgress={trackingInProgress}
                  netY={net?.floorYM ?? court?.netY} />
                : <div className="pipeline-results-empty"><h3>Player tracking</h3><p>{!run
                  ? 'Run analysis to see player distances and the court map.'
                  : run.phase === 'running' ? 'Waiting for tracked players.'
                  : run.phase === 'cancelled' ? 'Run analysis again to see player results.'
                  : 'Player tracks are unavailable for this output.'}</p></div>}
            </aside>}
          </div>
        </div>;
      },
      video: { ref: playback.videoRef, position: playback.presentedFrame?.position ?? null, courtOffset: playback.presentedFrame?.courtOffset },
    }} />;
}

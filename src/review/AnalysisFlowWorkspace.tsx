import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createAnalysisFlow } from '../analysis/flow/browser';
import type { FlowGraph, FlowNodeReport } from '../flow';
import {
  nearSideFlow, type FlowNet, type FlowNodeOption, type FlowRun, type PlayerDetectionSample,
  type PlayerDetectorId, type ShuttleCandidateSample, type ShuttleTrackSample,
} from '../analysis/badminton';
import { createCourtFrameAligner } from '../analysis/court/court-alignment';
import { playerMovementAt } from '../analysis/players/player-movement';
import type { IndexedFrame, Point } from '../measurement/contracts';
import type { PresentationReviewMedia } from '../media/contracts';
import { AnalysisFlowGraphEditor, flowAlgorithmLabel, flowNodeLabel, saveFlowJson } from './AnalysisFlowGraphEditor';
import { FrameViewer } from './FrameViewer';
import { PlayerAnalytics } from './RallyOverlays';
import { useRecordingPlayback } from './useRecordingPlayback';

const detectors: readonly PlayerDetectorId[] = ['efficientdet-near-crop', 'efficientdet-full-frame'];

const nodeStates: Record<FlowNodeReport['status'], string> = {
  waiting: 'Waiting', running: 'Running', complete: 'Complete', reused: 'Reused',
  blocked: 'Blocked', unavailable: 'Unavailable', failed: 'Failed', cancelled: 'Cancelled',
};

function detectorNode(graph: FlowGraph) {
  const replay = graph.nodes.find(({ contract }) => contract.id === 'replay.output');
  const replayDetector = graph.edges.find(({ to }) => to.node === replay?.id && to.port === 'detections')?.from.node;
  const nodes = graph.nodes.filter(({ contract }) => contract.id === 'player.detect');
  return nodes.find(({ id }) => id === replayDetector) ?? nodes[0];
}

export function DetectionOverlay({ sample, width, height }: {
  readonly sample: PlayerDetectionSample;
  readonly width: number;
  readonly height: number;
}) {
  return <svg className="flow-box-overlay" role="img" aria-label={`${sample.boxes.length} ${sample.boxes.length === 1 ? 'person box' : 'person boxes'}`}
    data-frame-id={sample.frameId} viewBox={`0 0 ${width} ${height}`}>
    {sample.boxes.map(({ x, y, width: boxWidth, height: boxHeight, score, eligible }, index) =>
      <rect key={index} className={eligible ? undefined : 'flow-box-excluded'}
        x={x} y={y} width={boxWidth} height={boxHeight} vectorEffect="non-scaling-stroke">
        <title>{Math.round(score * 100)}% confidence{eligible ? '' : ', excluded from tracking'}</title>
      </rect>)}
  </svg>;
}

export function NetOverlay({ net, offset, width, height }: {
  readonly net: FlowNet;
  readonly offset: Point | null | undefined;
  readonly width: number;
  readonly height: number;
}) {
  const points = net.points.map(({ x, y }) => `${x + (offset?.x ?? 0)},${y + (offset?.y ?? 0)}`).join(' ');
  return <svg className="flow-net-overlay" role="img" viewBox={`0 0 ${width} ${height}`}
    aria-label={net.kind === 'observed' ? 'Observed net' : 'Estimated net'}>
    <polyline className={net.kind === 'estimated' ? 'flow-net-estimated' : undefined}
      points={points} vectorEffect="non-scaling-stroke" />
  </svg>;
}

export function ShuttleOverlay({ candidates, track, width, height }: {
  readonly candidates: ShuttleCandidateSample | undefined;
  readonly track: ShuttleTrackSample | undefined;
  readonly width: number;
  readonly height: number;
}) {
  const point = track?.point;
  const rows = candidates?.candidates ?? [];
  if (!rows.length && !point) return null;
  return <svg className="flow-shuttle-overlay" role="img" viewBox={`0 0 ${width} ${height}`}
    data-frame-id={track?.frameId ?? candidates?.frameId}
    aria-label={`${rows.length} shuttle ${rows.length === 1 ? 'candidate' : 'candidates'}${point ? ' and tracked shuttle' : ''}`}>
    {rows.map(({ point: candidate, strength }, index) => <circle key={index} cx={candidate.x} cy={candidate.y} r={5}
      vectorEffect="non-scaling-stroke"><title>Candidate score {strength.toFixed(2)}</title></circle>)}
    {point && <circle className="flow-shuttle-track" cx={point.x} cy={point.y} r={8} vectorEffect="non-scaling-stroke" />}
  </svg>;
}

const timeLabel = (timeUs: number) => `${(timeUs / 1_000_000).toFixed(3)} s`;

function ExperimentalRallyEvidence({ run, frame, jumpTo }: {
  readonly run: FlowRun;
  readonly frame: IndexedFrame;
  readonly jumpTo: (frameId: string) => void;
}) {
  const contacts = run.contacts;
  const rallies = run.rallies;
  const timeUs = frame.presentationUs;
  const contact = contacts?.find(({ earliestUs, latestUs }) => earliestUs <= timeUs && timeUs <= latestUs);
  const next = contacts?.find(({ timeUs: at }) => at > timeUs);
  const currentRally = rallies?.intervals.find(({ start, end }) => start.timeUs <= timeUs && timeUs <= end.timeUs);
  return <section className="panel flow-controls" aria-labelledby="flow-rally-title">
    <h3 id="flow-rally-title">Experimental rally evidence</h3>
    {contacts && <p>{contacts.length} contact {contacts.length === 1 ? 'candidate' : 'candidates'}</p>}
    {contact && <p>Possible {contact.kind} contact at {timeLabel(contact.timeUs)}.
      {' '}Video window {timeLabel(contact.earliestUs)} to {timeLabel(contact.latestUs)}.</p>}
    {next && <div className="actions"><button type="button" onClick={() => jumpTo(next.frameId)}>Next contact</button></div>}
    {rallies && <>
      <p>{rallies.intervals.length} rally {rallies.intervals.length === 1 ? 'interval' : 'intervals'}
        {rallies.reviewedThroughUs === null ? '' : ` · Reviewed through ${timeLabel(rallies.reviewedThroughUs)}`}</p>
      {currentRally && <p>{currentRally.completeness === 'partial' ? 'Partial rally' : 'Rally'} from{' '}
        {timeLabel(currentRally.start.timeUs)} to {timeLabel(currentRally.end.timeUs)}.</p>}
      {rallies.unavailableReason && <p>{rallies.unavailableReason}</p>}
    </>}
  </section>;
}

export function AnalysisFlowWorkspace({ media }: { readonly media: PresentationReviewMedia }) {
  const [graph, setGraph] = useState<FlowGraph>(nearSideFlow);
  const [catalog, setCatalog] = useState<readonly FlowNodeOption[]>([]);
  const [position, setPosition] = useState(0);
  const [latest, setLatest] = useState<FlowRun | null>(null);
  const [pinned, setPinned] = useState<FlowRun | null>(null);
  const [view, setView] = useState<'pinned' | 'latest'>('latest');
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [runError, setRunError] = useState(false);
  const [showCourt, setShowCourt] = useState(true);
  const [showBoxes, setShowBoxes] = useState(true);
  const [showTracks, setShowTracks] = useState(true);
  const [showNet, setShowNet] = useState(true);
  const [showShuttleCandidates, setShowShuttleCandidates] = useState(true);
  const [showShuttleTrack, setShowShuttleTrack] = useState(true);
  const session = useRef<ReturnType<typeof createAnalysisFlow> | null>(null);
  const request = useRef<object | null>(null);

  useEffect(() => {
    const active = createAnalysisFlow(media);
    session.current = active;
    setCatalog(active.catalog ?? []);
    return () => {
      session.current = null;
      request.current = null;
      active.dispose();
    };
  }, [media]);

  const changeGraph = useCallback((next: FlowGraph) => {
    request.current = null;
    session.current?.cancel();
    setGraph(next);
    setLatest(null);
    setView(pinned ? 'pinned' : 'latest');
    setRunError(false);
    setRunning(false);
    setCancelling(false);
  }, [pinned]);
  const diagnostics = useMemo(() => session.current?.validate?.(graph) ?? [], [catalog, graph]);
  const detector = detectorNode(graph);

  const selected = view === 'pinned' ? pinned : latest;
  const selectedDetector = selected && detectorNode(selected.graph);
  const evidence = selected?.phase === 'cancelled' ? null : selected;
  const court = evidence?.court?.status === 'detected' ? evidence.court : null;
  const net = evidence?.net;
  const separateNet = evidence?.graph.nodes.some(({ contract }) => contract.id === 'net.detect');
  const tracked = evidence?.players?.status === 'tracked' ? evidence.players : null;
  const { width, height } = media.geometry;
  const { frames } = media.index;
  const alignment = court?.alignment;
  const alignCourt = useMemo(() => alignment ? createCourtFrameAligner(alignment, width, height) : undefined,
    [alignment, width, height]);
  const detections = useMemo(() => new Map(evidence?.detections?.map((sample) => [sample.frameId, sample])), [evidence?.detections]);
  const offsets = useMemo(() => new Map(evidence?.alignment?.map(({ frameId, offset }) => [frameId, offset])), [evidence?.alignment]);
  const shuttleCandidates = useMemo(() => new Map(evidence?.shuttleCandidates?.map((sample) => [sample.frameId, sample])), [evidence?.shuttleCandidates]);
  const shuttleTracks = useMemo(() => new Map(evidence?.shuttleTracks?.map((sample) => [sample.frameId, sample])), [evidence?.shuttleTracks]);
  const playback = useRecordingPlayback(media, setPosition, alignCourt);

  async function runAnalysis() {
    const active = session.current;
    if (!active || request.current || diagnostics.length) return;
    const token = {};
    request.current = token;
    const current = () => session.current === active && request.current === token;
    const update = (run: FlowRun) => { if (current()) setLatest(run); };
    setView('latest');
    setLatest(null);
    setRunError(false);
    setRunning(true);
    try {
      update(await active.run(graph, update));
    } catch {
      if (current()) {
        setLatest(null);
        setRunError(true);
      }
    } finally {
      if (current()) {
        request.current = null;
        setRunning(false);
        setCancelling(false);
      }
    }
  }

  function cancelRun() {
    setCancelling(true);
    session.current?.cancel();
  }

  function pinRun() {
    if (latest?.phase !== 'complete') return;
    setPinned(latest);
    setView('pinned');
  }

  function exportRun() {
    if (selected?.phase !== 'complete') return;
    saveFlowJson(`smartsmash-flow-${pinned ? selected.id === pinned.id ? 'a' : 'b' : 'run'}.json`, selected);
  }

  function navigate(next: number) {
    if (next < 0 || next >= frames.length) return;
    playback.pause();
    setPosition(next);
  }

  function seekAndPlay(next: number) {
    if (next < 0 || next >= frames.length) return;
    setPosition(next);
    playback.play(next, true);
  }

  function togglePlayback() {
    if (playback.playing) {
      playback.pause();
      return;
    }
    const start = position === frames.length - 1 ? 0 : position;
    setPosition(start);
    playback.play(start);
  }

  const status = cancelling ? 'Cancelling analysis…' : running ? 'Analysis running…'
    : diagnostics.length ? 'Resolve the graph issues before running analysis.'
      : runError || latest?.phase === 'failed' ? 'Analysis could not finish.'
      : latest?.phase === 'cancelled' ? 'Analysis cancelled.'
        : latest?.phase === 'complete' ? 'Analysis complete.' : 'Ready to analyze.';
  const hasRunB = latest !== null && latest.id !== pinned?.id;

  return <FrameViewer media={media} position={position} frame={frames[position]} onNavigate={navigate}
    placement={null} marks={[]} playback={playback.playing} onPlaybackChange={playback.pause}
    showNavigation reviewedCount={0} resultSpeedKmh={null} automatic={{
      court: showCourt && court ? separateNet ? { ...court, net: undefined } : court : null, alignCourt, togglePlayback, seekAndPlay,
      courtOffsetAt: (frameId) => offsets.get(frameId),
      playersAt: (timeUs) => showTracks && tracked && timeUs >= tracked.startUs && timeUs <= tracked.endUs
        ? playerMovementAt(tracked.tracks, tracked.startUs, timeUs) : undefined,
      renderFrameOverlay: ({ id }, { aligned, offset }) => {
        const sample = detections.get(id);
        return <>
          {aligned && showNet && net && <NetOverlay net={net} offset={offset} width={width} height={height} />}
          {showBoxes && sample?.offset && sample.boxes.length
            ? <DetectionOverlay sample={sample} width={width} height={height} /> : null}
          <ShuttleOverlay candidates={showShuttleCandidates ? shuttleCandidates.get(id) : undefined}
            track={showShuttleTrack ? shuttleTracks.get(id) : undefined} width={width} height={height} />
        </>;
      },
      renderWorkspace: (viewer, { players, frame, aligned }) => {
        const sample = frame ? detections.get(frame.id) : undefined;
        const samples = evidence?.detections?.length ? evidence.framePlan?.players : undefined;
        const previousSample = samples?.findLast((sample) => sample.presentationIndex < position);
        const nextSample = samples?.find((sample) => sample.presentationIndex > position);
        const frameNote = !evidence || !frame || !showBoxes ? null
          : evidence.detections === undefined ? null
            : !sample ? 'This frame was skipped by the detector sampling plan.'
              : sample.offset === null ? 'Court alignment was unavailable for this sample.'
                : sample.boxes.length === 0 ? 'No people detected on this frame.'
                  : `${sample.boxes.length} ${sample.boxes.length === 1 ? 'person box' : 'person boxes'} on this frame.`;
        const hasTrack = aligned && players?.some(({ pointM }) => pointM !== null);
        return <div className="workspace-grid automatic-court-workspace">
          <div className="workspace-column">
            {playback.failure && <p className="alert" role="alert">Playback is unavailable. You can still review individual frames.</p>}
            {viewer}
            {showTracks && tracked && aligned && players && <PlayerAnalytics players={players}
              presentation scope="recording" netY={net?.floorYM ?? court?.netY} />}
            <AnalysisFlowGraphEditor graph={graph} catalog={catalog} diagnostics={diagnostics} onChange={changeGraph} />
          </div>
          <aside className="flow-inspector" aria-labelledby="flow-workspace-title">
            <section className="panel flow-controls">
              <h2 id="flow-workspace-title">Analysis flow</h2>
              {detector && <label className="flow-selector">Player detector
                <select value={detector.algorithm.id} onChange={(event) => {
                  const id = event.target.value as PlayerDetectorId;
                  changeGraph({ ...graph, nodes: graph.nodes.map((node) => node === detector
                    ? { ...node, algorithm: { id, version: 1 } } : node) });
                }}>
                  {!detectors.some((id) => id === detector.algorithm.id) &&
                    <option value={detector.algorithm.id}>{flowAlgorithmLabel(detector.algorithm.id)}</option>}
                  {detectors.map((id) => <option key={id} value={id}>{flowAlgorithmLabel(id)}</option>)}
                </select>
              </label>}
              <div className="actions">
                <button className="primary" type="button" disabled={running || Boolean(diagnostics.length)}
                  onClick={() => void runAnalysis()}>Run analysis</button>
                {running && <button type="button" disabled={cancelling} onClick={cancelRun}>Cancel run</button>}
              </div>
              <p role="status">{status}</p>
              {latest?.diagnostics && latest.diagnostics.length > 0 && <ul className="alert flow-diagnostics">
                {latest.diagnostics.map((diagnostic) => <li key={diagnostic}>{diagnostic}</li>)}
              </ul>}
            </section>
            <section className="panel flow-controls" aria-labelledby="flow-comparison-title">
              <h3 id="flow-comparison-title">Compare runs</h3>
              <div className="actions">
                {!pinned && <button type="button" disabled={running || latest?.phase !== 'complete'} onClick={pinRun}>Pin as run A</button>}
                {pinned && <div className="flow-run-toggle" role="group" aria-label="Run displayed on video">
                  <button type="button" aria-pressed={selected?.id === pinned.id} onClick={() => setView('pinned')}>Run A</button>
                  <button type="button" aria-pressed={hasRunB && view === 'latest'} disabled={!hasRunB}
                    onClick={() => setView('latest')}>Run B</button>
                </div>}
                <button type="button" disabled={selected?.phase !== 'complete'} onClick={exportRun}>Export run JSON</button>
              </div>
              {selected && <p className="flow-current-result">
                {flowNodeLabel(selected.graph.id)}
                {selectedDetector && ` · ${flowAlgorithmLabel(selectedDetector.algorithm.id)}`}
                <span> · Development evidence</span>
              </p>}
              <fieldset className="flow-overlay-controls">
                <legend>Video overlays</legend>
                <label><input type="checkbox" checked={showCourt} onChange={(event) => setShowCourt(event.target.checked)} /> Court</label>
                <label><input type="checkbox" checked={showBoxes} onChange={(event) => setShowBoxes(event.target.checked)} /> Person boxes</label>
                <label><input type="checkbox" checked={showTracks} onChange={(event) => setShowTracks(event.target.checked)} /> Player tracks</label>
                {net && <label><input type="checkbox" checked={showNet} onChange={(event) => setShowNet(event.target.checked)} /> Net</label>}
                {evidence?.shuttleCandidates && <label><input type="checkbox" checked={showShuttleCandidates}
                  onChange={(event) => setShowShuttleCandidates(event.target.checked)} /> Shuttle candidates</label>}
                {evidence?.shuttleTracks && <label><input type="checkbox" checked={showShuttleTrack}
                  onChange={(event) => setShowShuttleTrack(event.target.checked)} /> Shuttle track</label>}
              </fieldset>
              {frame && <p className="flow-frame-time">Presentation time {timeLabel(frame.presentationUs)}</p>}
              {samples && showBoxes && <div className="actions">
                <button type="button" disabled={!previousSample}
                  onClick={() => previousSample && navigate(previousSample.presentationIndex)}>Previous sample</button>
                <button type="button" disabled={!nextSample}
                  onClick={() => nextSample && navigate(nextSample.presentationIndex)}>Next sample</button>
              </div>}
              {frameNote && <p>{frameNote}</p>}
              {showBoxes && sample?.boxes.length ? <details className="flow-box-details">
                <summary>Detection details</summary>
                <ol aria-label="Person detections on this frame">
                  {sample.boxes.map(({ score, eligible }, index) => <li key={index}>
                    {Math.round(score * 100)}% detector confidence · {eligible ? 'Eligible for tracking' : 'Excluded from tracking'}
                  </li>)}
                </ol>
              </details> : null}
              {frame && showTracks && tracked && !hasTrack && <p>Player tracks have a gap at this frame.</p>}
            </section>
            {frame && evidence && (evidence.contacts || evidence.rallies) && <ExperimentalRallyEvidence run={evidence} frame={frame}
              jumpTo={(frameId) => navigate(frames.findIndex(({ id }) => id === frameId))} />}
            {latest && <section className="panel flow-controls" aria-labelledby="flow-step-status-title">
              <h3 id="flow-step-status-title">Step status</h3>
              <ol className="flow-nodes" aria-label="Analysis steps">
                {latest.nodes.map((node) => {
                  const definition = latest.graph.nodes.find(({ id }) => id === node.id);
                  const label = definition ? flowNodeLabel(definition.contract.id) : node.id;
                  return <li key={node.id}>
                    <span>{label}</span><strong data-status={node.status}>{nodeStates[node.status]}</strong>
                    {node.status === 'running' && <progress aria-label={`${label} progress`}
                      value={node.total ? node.done : undefined} max={node.total ?? undefined} />}
                    {node.reason && <small>{node.reason}</small>}
                    {!node.reason && node.timingMs !== undefined && node.status === 'complete' &&
                      <small>{Math.round(node.timingMs)} ms</small>}
                  </li>;
                })}
              </ol>
            </section>}
          </aside>
        </div>;
      },
      video: { ref: playback.videoRef, position: playback.presentedFrame?.position ?? null, courtOffset: playback.presentedFrame?.courtOffset },
    }} />;
}

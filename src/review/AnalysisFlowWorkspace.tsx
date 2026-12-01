import { useEffect, useMemo, useRef, useState } from 'react';
import { createAnalysisFlow } from '../analysis/flow/browser';
import type { FlowNodeReport, FlowRun, PlayerDetectionSample, PlayerDetectorId } from '../analysis/flow/contracts';
import { nearSideFlow, withPlayerDetector } from '../analysis/flow/preset';
import { createCourtFrameAligner } from '../analysis/court/court-alignment';
import { playerMovementAt } from '../analysis/players/player-movement';
import type { PresentationReviewMedia } from '../media/contracts';
import { FrameViewer } from './FrameViewer';
import { PlayerAnalytics } from './RallyOverlays';
import { useRecordingPlayback } from './useRecordingPlayback';

const detectorLabels: Record<PlayerDetectorId, string> = {
  'efficientdet-near-crop': 'Near-side crop',
  'efficientdet-full-frame': 'Full frame',
};

const nodeLabels: Readonly<Record<string, string>> = {
  recording: 'Recording', samples: 'Frame sampling', court: 'Court fit', alignment: 'Alignment and cuts',
  people: 'Player detection', tracks: 'Player tracking', replay: 'Replay overlays',
};

const nodeStates: Record<FlowNodeReport['status'], string> = {
  waiting: 'Waiting', running: 'Running', complete: 'Complete', reused: 'Reused',
  blocked: 'Blocked', unavailable: 'Unavailable', failed: 'Failed', cancelled: 'Cancelled',
};

function detectorName(run: FlowRun) {
  const algorithm = run.graph.nodes.find(({ contract }) => contract.id === 'player.detect')?.algorithm.id;
  return algorithm && Object.hasOwn(detectorLabels, algorithm) ? detectorLabels[algorithm as PlayerDetectorId] : algorithm;
}

function DetectionOverlay({ sample, width, height }: {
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

export function AnalysisFlowWorkspace({ media }: { readonly media: PresentationReviewMedia }) {
  const [detector, setDetector] = useState<PlayerDetectorId>('efficientdet-near-crop');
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
  const session = useRef<ReturnType<typeof createAnalysisFlow> | null>(null);
  const request = useRef<object | null>(null);

  useEffect(() => {
    const active = createAnalysisFlow(media);
    session.current = active;
    return () => {
      session.current = null;
      request.current = null;
      active.dispose();
    };
  }, [media]);

  const selected = view === 'pinned' ? pinned : latest;
  const evidence = selected?.phase === 'cancelled' ? null : selected;
  const court = evidence?.court?.status === 'detected' ? evidence.court : null;
  const tracked = evidence?.players?.status === 'tracked' ? evidence.players : null;
  const { width, height } = media.geometry;
  const { frames } = media.index;
  const alignment = court?.alignment;
  const alignCourt = useMemo(() => alignment ? createCourtFrameAligner(alignment, width, height) : undefined,
    [alignment, width, height]);
  const detections = useMemo(() => new Map(evidence?.detections?.map((sample) => [sample.frameId, sample])), [evidence?.detections]);
  const offsets = useMemo(() => new Map(evidence?.alignment?.map(({ frameId, offset }) => [frameId, offset])), [evidence?.alignment]);
  const playback = useRecordingPlayback(media, setPosition, alignCourt);

  async function runAnalysis() {
    const active = session.current;
    if (!active || request.current) return;
    const token = {};
    request.current = token;
    const current = () => session.current === active && request.current === token;
    const update = (run: FlowRun) => { if (current()) setLatest(run); };
    setView('latest');
    setLatest(null);
    setRunError(false);
    setRunning(true);
    try {
      update(await active.run(withPlayerDetector(nearSideFlow, detector), update));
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
    const blob = new Blob([JSON.stringify(selected, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `smartsmash-flow-${pinned ? selected.id === pinned.id ? 'a' : 'b' : 'run'}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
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
    : runError || latest?.phase === 'failed' ? 'Analysis could not finish.'
      : latest?.phase === 'cancelled' ? 'Analysis cancelled.'
        : latest?.phase === 'complete' ? 'Analysis complete.' : 'Ready to analyze.';
  const hasRunB = latest !== null && latest.id !== pinned?.id;

  return <FrameViewer media={media} position={position} frame={frames[position]} onNavigate={navigate}
    placement={null} marks={[]} playback={playback.playing} onPlaybackChange={playback.pause}
    showNavigation reviewedCount={0} resultSpeedKmh={null} automatic={{
      court: showCourt ? court : null, alignCourt, togglePlayback, seekAndPlay,
      courtOffsetAt: (frameId) => offsets.get(frameId),
      playersAt: (timeUs) => showTracks && tracked && timeUs >= tracked.startUs && timeUs <= tracked.endUs
        ? playerMovementAt(tracked.tracks, tracked.startUs, timeUs) : undefined,
      renderFrameOverlay: ({ id }) => {
        const sample = detections.get(id);
        return showBoxes && sample?.offset && sample.boxes.length
          ? <DetectionOverlay sample={sample} width={width} height={height} /> : null;
      },
      renderWorkspace: (viewer, { players, frame, aligned }) => {
        const sample = frame ? detections.get(frame.id) : undefined;
        const samples = evidence?.framePlan?.players;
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
              presentation scope="recording" netY={court?.netY} />}
          </div>
          <aside className="flow-inspector" aria-labelledby="flow-workspace-title">
            <section className="panel flow-controls">
              <h2 id="flow-workspace-title">Analysis flow</h2>
              <label className="flow-selector">Player detector
                <select value={detector} disabled={running} onChange={(event) => setDetector(event.target.value as PlayerDetectorId)}>
                  {Object.entries(detectorLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <div className="actions">
                <button className="primary" type="button" disabled={running} onClick={() => void runAnalysis()}>Run analysis</button>
                {running && <button type="button" disabled={cancelling} onClick={cancelRun}>Cancel run</button>}
              </div>
              <p role="status">{status}</p>
              {latest && <ol className="flow-nodes" aria-label="Analysis steps">
                {latest.nodes.map((node) => <li key={node.id}>
                  <span>{nodeLabels[node.id] ?? node.id}</span><strong data-status={node.status}>{nodeStates[node.status]}</strong>
                  {node.status === 'running' && <progress aria-label={`${nodeLabels[node.id] ?? node.id} progress`}
                    value={node.total ? node.done : undefined} max={node.total ?? undefined} />}
                  {node.reason && <small>{node.reason}</small>}
                  {!node.reason && node.timingMs !== undefined && node.status === 'complete' &&
                    <small>{Math.round(node.timingMs)} ms</small>}
                </li>)}
              </ol>}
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
              {selected && <p className="flow-current-result">{detectorName(selected)} <span>· Development evidence</span></p>}
              <fieldset className="flow-overlay-controls">
                <legend>Video overlays</legend>
                <label><input type="checkbox" checked={showCourt} onChange={(event) => setShowCourt(event.target.checked)} /> Court</label>
                <label><input type="checkbox" checked={showBoxes} onChange={(event) => setShowBoxes(event.target.checked)} /> Person boxes</label>
                <label><input type="checkbox" checked={showTracks} onChange={(event) => setShowTracks(event.target.checked)} /> Player tracks</label>
              </fieldset>
              {frame && <p className="flow-frame-time">Presentation time {(frame.presentationUs / 1_000_000).toFixed(3)} s</p>}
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
          </aside>
        </div>;
      },
      video: { ref: playback.videoRef, position: playback.presentedFrame?.position ?? null, courtOffset: playback.presentedFrame?.courtOffset },
    }} />;
}

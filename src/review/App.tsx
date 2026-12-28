import { lazy, Suspense, useEffect, useState } from 'react';
import type { MouseEvent } from 'react';
import type { RecordingImport } from '../media/recording';
import { youtubeWatchUrl } from '../media/video-link';
import { AutomaticCourtWorkspace } from './AutomaticCourtWorkspace';
import { FrameViewer } from './FrameViewer';
import type { OverlayMark } from './FrameViewer';
import { corners, shotLandmarks, shotName } from './model';
import type { CalibrationSlot, Phase } from './model';
import { CalibrationPanel, ResultPanel, ShotPanel } from './Panels';
import { RallyPreview } from './RallyPreview';
import { SessionHistory } from './SessionHistory';
import { createRallySession, RallyWorkspace } from './RallyWorkspace';
import { RecordingPicker } from './RecordingPicker';
import { useRecordingImport } from './useRecordingImport';
import { useSmashReview } from './useSmashReview';
import { VideoLinkDialog } from './VideoLinkDialog';

const FlowWorkspace = import.meta.env.DEV
  ? lazy(() => import('./AnalysisFlowWorkspace').then(({ AnalysisFlowWorkspace }) => ({ default: AnalysisFlowWorkspace })))
  : null;

const markLabels: Record<CalibrationSlot | typeof shotLandmarks[number], string> = {
  'Bottom-left corner': 'BL', 'Bottom-right corner': 'BR', 'Top-right corner': 'TR', 'Top-left corner': 'TL',
  'Check length start': 'S1', 'Check length end': 'S2', 'Target landmark 1': 'L1', 'Target landmark 2': 'L2',
  'End landmark 1': 'L1', 'End landmark 2': 'L2', 'Shot landmark 1': 'L1', 'Shot landmark 2': 'L2',
};

export function App() {
  const [formKey, setFormKey] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkSessionKey, setLinkSessionKey] = useState(0);
  const [rallyOpen, setRallyOpen] = useState(false);
  const [rallyPosition, setRallyPosition] = useState<number | null>(null);
  const [rallySession, setRallySession] = useState(createRallySession);
  const [yoloRecording, setYoloRecording] = useState(false);
  const [flowRecording, setFlowRecording] = useState(false);
  const query = new URLSearchParams(window.location.search);
  const offline = query.get('preview') === 'android';
  const flowPreview = import.meta.env.DEV && query.get('analysis') === 'flow' && !offline;
  const yoloPreview = import.meta.env.DEV && import.meta.env.VITE_SMARTSMASH_YOLO === '1' && !offline;
  const {
    media, loading, importIssue, linkIssue, clipReference, openRecording: openMedia, cancelImport,
    clearRecording, clearImportIssue, clearLinkIssue,
  } = useRecordingImport();
  const {
    phase, draft, calibration, calibrationIssue, placement, shots, selected, selectedId, selectedMark,
    selectedReview, reviewNotice, radius, reviews, rank, winningMeasurement, position, frame, playing,
    resetSmashReview, openPhase, selectCalibrationSlot, editCalibrationDraft, resetTarget, confirmCalibration,
    editCalibration, selectShotSlot, openShot, addShot, placePoint, editSelected, markImpact, setRadius,
    setMarkStatus, removeMark, evaluateSelected, skipSelected, removeSelected,
    setReadyFrame, setPlaying, navigate, frameLabel, finishReview, backToReview, toggleReplay, exportReview,
  } = useSmashReview(media);
  const frames = media?.index.frames;
  const automaticOpen = media?.timeline === 'presentation';
  const openingFromLink = loading === 'link' || loading === 'reference-file' ? loading : null;

  useEffect(() => {
    if (!media) return;
    const focusTarget = document.getElementById(
      automaticOpen ? flowRecording ? 'analysis-flow-workspace' : 'automatic-replay' : rallyOpen ? 'rally-title'
        : phase === 'calibration' ? 'calibration-title' : phase === 'shots' ? 'review-title' : 'result-title',
    );
    focusTarget?.focus({ preventScroll: true });
  }, [media, phase, rallyOpen, automaticOpen, flowRecording]);

  function openRecording(input: RecordingImport) {
    return openMedia(input, (loaded) => {
      resetReview();
      setYoloRecording(yoloPreview && loaded.timeline === 'presentation' && input.kind !== 'link');
      setFlowRecording(flowPreview && loaded.timeline === 'presentation' && input.kind === 'local');
      if (input.kind === 'link' || input.kind === 'reference-file') setLinkOpen(false);
    });
  }

  function closeLink() {
    if (openingFromLink) cancelImport();
    setLinkOpen(false);
    clearLinkIssue();
  }

  function resetReview() {
    setFormKey((key) => key + 1);
    resetSmashReview();
    setRallyOpen(false);
    setRallyPosition(null);
    setRallySession(createRallySession());
  }

  function clearSession() {
    clearRecording();
    resetReview();
    setYoloRecording(false);
    setFlowRecording(false);
    setLinkOpen(false);
    setLinkSessionKey((key) => key + 1);
  }

  function returnHome(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (media || loading) clearSession();
  }

  function openRally() {
    setPlaying(false);
    setReadyFrame(null);
    setRallyPosition(rallyPosition ?? position);
    setRallyOpen(true);
  }

  function openSmashPhase(next: Phase) {
    if (media?.timeline !== 'capture') return;
    setRallyOpen(false);
    openPhase(next);
  }

  function overlays(): OverlayMark[] {
    const items: OverlayMark[] = [];
    if (phase === 'calibration' && frame && frames) {
      for (const slot of Object.keys(draft.points) as CalibrationSlot[]) {
        const point = draft.points[slot];
        const endSlot = slot === 'End landmark 1' || slot === 'End landmark 2';
        if (point && (endSlot ? position === frames.length - 1 : frame.id === draft.targetFrameId)) {
          const kind = corners.some((corner) => corner === slot) ? 'target' : 'reference';
          items.push({ point, label: markLabels[slot], kind });
        }
      }
    }
    if (phase === 'shots' && selected && frame?.id === selected.candidate.navigationFrameId) {
      for (const slot of shotLandmarks) {
        const point = selected.landmarks[slot];
        if (point) items.push({ point, label: markLabels[slot], kind: 'reference' });
      }
    }
    if (phase === 'shots' && selectedMark) {
      items.push({ point: selectedMark.pointPx, label: 'Cork', kind: selectedMark.status === 'usable' ? 'cork' : 'excluded' });
    }
    return items;
  }

  return <>
    <header className="site-header">
      <h1><a className="brand" href={offline ? './index.html?preview=android' : './'}
        aria-current={!media ? 'page' : undefined} onClick={returnHome}>
        <span className="brand-mark" aria-hidden="true" />SmartSmash
      </a></h1>
      <div className="header-actions">
        <span className="local-status"><span aria-hidden="true" /> Local session</span>
        {!offline && media && <button className="review-link-trigger" type="button" disabled={loading !== null}
          onClick={() => setLinkOpen(true)}>Open link</button>}
        {(media || loading) && <button type="button" onClick={clearSession}>Clear session</button>}
      </div>
    </header>
    {!media && <main className="start-layout">
      <div className="start-intro">
        <h2>Analyze your badminton video</h2>
        <p>Open a recording to detect the court and track players on the half nearest the camera.</p>
        {yoloPreview && <p className="notice">Experimental YOLO preview scans the start of each local recording for contact candidates.</p>}
      </div>
      <RecordingPicker key={formKey} busy={loading !== null} openingLocal={loading === 'local'} issue={importIssue}
        onImport={(recording, manifest) => void openRecording({ kind: 'local', recording, manifest })}
        onClearIssue={clearImportIssue} onOpenLink={offline ? undefined : () => setLinkOpen(true)} />
      <RallyPreview />
      <SessionHistory home />
    </main>}
    {media && frame && <main className="review-layout">
      <div className="recording-bar">
        <div className="recording-title">
          <span className="fixture-status">{media.timeline === 'presentation' ? flowRecording ? 'Analysis workflow' : 'Video-time review' :
            media.index.map.route === 'synthetic' ? 'Synthetic practice fixture' : 'Practice recording'}</span>
          <p title={media.label}>{media.label}</p>
          {media.timeline === 'capture' && media.index.map.route === 'synthetic' && <small>Pixel 6 qualification pending</small>}
          {clipReference && <a className="recording-reference" href={youtubeWatchUrl(clipReference)} target="_blank"
            rel="noreferrer">YouTube reference</a>}
        </div>
        {media.timeline === 'capture' && <nav className="workflow" aria-label="Review workflow">
          <button type="button" aria-current={!rallyOpen && phase === 'calibration' ? 'step' : undefined}
            onClick={() => openSmashPhase('calibration')} disabled={!rallyOpen && phase === 'calibration'}>Calibration</button>
          <button type="button" aria-current={!rallyOpen && phase === 'shots' ? 'step' : undefined}
            onClick={() => openSmashPhase('shots')} disabled={!calibration || (!rallyOpen && phase === 'shots')}>Review shots</button>
          <button type="button" aria-current={!rallyOpen && phase === 'result' ? 'step' : undefined}
            onClick={() => openSmashPhase('result')}
            disabled={!rank.reviewedCount || rank.unfinishedCount > 0 || (!rallyOpen && phase === 'result')}>Result</button>
          <button type="button" aria-current={rallyOpen ? 'step' : undefined} onClick={openRally}
            disabled={rallyOpen}>Rally analysis</button>
        </nav>}
      </div>
      {media.timeline === 'presentation' ? FlowWorkspace && flowRecording
        ? <section id="analysis-flow-workspace" aria-label="Analysis workflow workspace" tabIndex={-1}>
            <Suspense fallback={<p role="status">Loading analysis workspace…</p>}>
              <FlowWorkspace key={formKey} media={media} />
            </Suspense>
          </section>
        : <AutomaticCourtWorkspace key={formKey} media={media} yoloPreview={yoloRecording} offline={offline} />
        : rallyOpen ? <RallyWorkspace key={formKey} media={media} reviews={reviews} session={rallySession} onChange={setRallySession}
        position={rallyPosition ?? position} onNavigate={setRallyPosition} /> : <div className="workspace-grid">
        <div className="workspace-column">
          <FrameViewer key={formKey} media={media} position={position} frame={frame} onNavigate={navigate}
            placement={placement} marks={overlays()} onPlace={placePoint} onFrameReady={setReadyFrame}
            playback={playing} onPlaybackChange={setPlaying} showNavigation={phase !== 'result'}
            reviewedCount={rank.reviewedCount} resultSpeedKmh={winningMeasurement?.nominalKmh ?? null} />
          {calibration && phase === 'shots' && <section className="panel shots-panel" aria-labelledby="review-title">
            <div className="section-heading">
              <div><h2 id="review-title" tabIndex={-1}>Review shots</h2>
                <p>{rank.reviewedCount} reviewed · {rank.unfinishedCount} unfinished</p></div>
              <button className="primary" type="button" onClick={addShot}>Add shot</button>
            </div>
            {shots.length === 0 && <p>Find a frame near a strike and add a shot to start marking it.</p>}
            {shots.length > 0 && <ul className="candidate-list" aria-label="Candidate shots">
              {shots.map(({ candidate }) => {
                const review = reviews.find((entry) => entry.candidate.id === candidate.id);
                const status = candidate.reviewState === 'unfinished' ? 'Unfinished' : candidate.reviewState === 'skipped'
                  ? 'Skipped' : review?.measurement ? 'Measurable' : 'Unusable';
                return <li key={candidate.id}>
                  <button type="button" aria-label={shotName(candidate.id)} aria-pressed={selectedId === candidate.id}
                    onClick={() => openShot(candidate.id)}>
                    <strong>{shotName(candidate.id)}</strong><small>{status}</small>
                  </button>
                </li>;
              })}
            </ul>}
            {reviewNotice && <p className="notice" role="status">{reviewNotice}</p>}
            <div className="actions">
              <button type="button" onClick={editCalibration}>Edit calibration</button>
              <button className="primary" type="button" onClick={finishReview}
                disabled={!rank.reviewedCount || Boolean(rank.unfinishedCount)}>Finish review</button>
            </div>
          </section>}
        </div>
        {phase === 'calibration' && <CalibrationPanel draft={draft} placement={placement} issue={calibrationIssue}
          onSelect={selectCalibrationSlot} onEdit={editCalibrationDraft}
          onResetTarget={resetTarget} onConfirm={confirmCalibration} />}
        {phase === 'shots' && selected && <ShotPanel key={selected.candidate.id} shot={selected} review={selectedReview}
          placement={placement} frameLabel={frameLabel} mark={selectedMark} radius={radius}
          onStart={() => markImpact('beforeId')} onEnd={() => markImpact('afterId')}
          onEvidence={(evidence) => editSelected({ evidence })}
          onSelect={selectShotSlot} onRadius={setRadius}
          onMarkStatus={setMarkStatus} onRemoveMark={removeMark}
          onPlane={(plane) => editSelected({}, { plane })}
          onTrack={(trackStatus) => editSelected({}, { trackStatus })}
          onEvaluate={evaluateSelected} onSkip={skipSelected} onRemove={removeSelected}
        />}
        {phase === 'shots' && !selected && <aside className="panel action-panel">
          <h2>Flight plane calibrated</h2>
          <p>Independent length residual {((calibration?.relativeResidual ?? 0) * 100).toFixed(2)}%.</p>
          <p>Add a shot to bracket impact and mark the cork.</p>
        </aside>}
        {phase === 'result' && <ResultPanel rank={rank} reviews={reviews} winner={winningMeasurement} playing={playing}
          onPlay={toggleReplay} onEdit={backToReview} onExport={exportReview} />}
      </div>}
    </main>}
    {!offline && <VideoLinkDialog key={linkSessionKey} open={linkOpen} opening={openingFromLink} issue={linkIssue?.message ?? null}
      onOpenMp4={(source, timing) => void openRecording({ kind: 'link', source, manifest: timing })}
      onOpenReferenceFile={(source, file) => void openRecording({ kind: 'reference-file', source, recording: file })}
      onClearIssue={clearLinkIssue} onCancelImport={cancelImport} onClose={closeLink} />}
  </>;
}

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { RecordingImport } from '../media/recording';
import { youtubeWatchUrl } from '../media/video-link';
import { AutomaticCourtWorkspace } from './AutomaticCourtWorkspace';
import { FrameViewer } from './FrameViewer';
import type { OverlayMark } from './FrameViewer';
import { corners, shotLandmarks, shotName } from './model';
import type { CalibrationSlot, Phase } from './model';
import { CalibrationPanel, ResultPanel, ShotPanel } from './Panels';
import { RallyPreview } from './RallyPreview';
import { createRallySession, RallyWorkspace } from './RallyWorkspace';
import { useRecordingImport } from './useRecordingImport';
import { useSmashReview } from './useSmashReview';
import { VideoLinkDialog } from './VideoLinkDialog';

const markLabels: Record<CalibrationSlot | typeof shotLandmarks[number], string> = {
  'Bottom-left corner': 'BL', 'Bottom-right corner': 'BR', 'Top-right corner': 'TR', 'Top-left corner': 'TL',
  'Check length start': 'S1', 'Check length end': 'S2', 'Target landmark 1': 'L1', 'Target landmark 2': 'L2',
  'End landmark 1': 'L1', 'End landmark 2': 'L2', 'Shot landmark 1': 'L1', 'Shot landmark 2': 'L2',
};

export function App() {
  const [recording, setRecording] = useState<File | null>(null);
  const [manifest, setManifest] = useState<File | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkSessionKey, setLinkSessionKey] = useState(0);
  const [automaticOpen, setAutomaticOpen] = useState(false);
  const [rallyOpen, setRallyOpen] = useState(false);
  const [rallyPosition, setRallyPosition] = useState<number | null>(null);
  const [rallySession, setRallySession] = useState(createRallySession);
  const offline = new URLSearchParams(window.location.search).get('preview') === 'android';
  const {
    media, loading, demo, importIssue, linkIssue, clipReference, openRecording: openMedia, cancelImport,
    clearRecording, clearImportIssue, clearLinkIssue,
  } = useRecordingImport(offline);
  const {
    phase, draft, calibration, calibrationIssue, placement, shots, selected, selectedId, selectedMark,
    selectedReview, reviewNotice, radius, reviews, rank, winningMeasurement, position, frame, playing,
    resetSmashReview, openPhase, selectCalibrationSlot, editCalibrationDraft, resetTarget, confirmCalibration,
    editCalibration, selectShotSlot, openShot, addShot, placePoint, editSelected, markImpact, setRadius,
    setMarkStatus, removeMark, evaluateSelected, skipSelected, removeSelected,
    setReadyFrame, setPlaying, navigate, frameLabel, finishReview, backToReview, toggleReplay, exportReview,
  } = useSmashReview(media);
  const frames = media?.index.frames;
  const openingFromLink = loading === 'link' || loading === 'reference-file' ? loading : null;

  useEffect(() => {
    if (!media) return;
    const heading = document.getElementById(
      automaticOpen ? 'automatic-court-title' : rallyOpen ? 'rally-title'
        : phase === 'calibration' ? 'calibration-title' : phase === 'shots' ? 'review-title' : 'result-title',
    );
    heading?.focus({ preventScroll: true });
  }, [media, phase, rallyOpen, automaticOpen]);

  function openRecording(input: RecordingImport) {
    return openMedia(input, (loaded) => {
      resetReview(input.kind === 'demo');
      const automatic = input.kind === 'local' && !input.manifest && loaded.timeline === 'presentation';
      setAutomaticOpen(automatic);
      setRallyOpen(!automatic && loaded.timeline === 'presentation');
      if (input.kind === 'link' || input.kind === 'reference-file') setLinkOpen(false);
    });
  }

  function importRecording(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (recording) void openRecording({ kind: 'local', recording, manifest });
  }

  function closeLink() {
    if (openingFromLink) cancelImport();
    setLinkOpen(false);
    clearLinkIssue();
  }

  function resetReview(demo = false) {
    setRecording(null);
    setManifest(null);
    setFormKey((key) => key + 1);
    resetSmashReview(demo);
    setAutomaticOpen(false);
    setRallyOpen(false);
    setRallyPosition(null);
    setRallySession(createRallySession());
  }

  function clearSession() {
    clearRecording();
    resetReview();
    setLinkOpen(false);
    setLinkSessionKey((key) => key + 1);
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
      <div className="brand"><span className="brand-mark" aria-hidden="true" /><h1>SmartSmash</h1></div>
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
        <p>Open a recording to detect the court automatically.</p>
      </div>
      <section className="panel open-panel" aria-labelledby="open-title" aria-busy={loading !== null}>
        <h3 id="open-title">Your recording</h3>
        <p>Choose an MP4 filmed from behind the baseline with the court lines visible.</p>
        <form key={formKey} className="local-import" onSubmit={importRecording}>
          <label className="file-field"><span>Recording</span>
            <input type="file" accept="video/mp4,.mp4" disabled={loading !== null}
              onChange={(event) => { setRecording(event.target.files?.[0] ?? null); clearImportIssue(); }} />
          </label>
          <button className="primary" type="submit" disabled={!recording || loading !== null}>
            {loading === 'local' ? 'Checking recording…' : 'Open recording'}
          </button>
          <details className="synthetic-import" open={manifest ? true : undefined}>
            <summary>Synthetic measurement tools</summary>
            <label className="file-field"><span>Timing manifest</span>
              <input type="file" accept="application/json,.json" disabled={loading !== null}
                onChange={(event) => { setManifest(event.target.files?.[0] ?? null); clearImportIssue(); }} />
            </label>
          </details>
        </form>
        {importIssue && <div className="alert" role="alert">
          <strong>{importIssue.code === 'demo-unavailable' ? 'Demo recording could not be opened' :
            importIssue.stage === 'timing' ? 'Capture timing unverified' : 'Recording could not be decoded'}</strong>
          <p>{importIssue.message}</p>
        </div>}
        <div className="actions open-panel-secondary">
          {!offline && <button type="button" disabled={loading !== null} onClick={() => setLinkOpen(true)}>Open link</button>}
          <button type="button" disabled={loading !== null} onClick={() => void openRecording({ kind: 'demo' })}>
            {loading === 'demo' ? 'Opening demo…' : 'Open demo recording'}
          </button>
        </div>
        <p className="privacy-note">Local recordings stay on this device.</p>
      </section>
      <RallyPreview />
    </main>}
    {media && frame && <main className="review-layout">
      <div className="recording-bar">
        <div className="recording-title">
          <span className="fixture-status">{automaticOpen ? 'Local recording' : media.timeline === 'presentation' ? 'Video-time review' :
            media.index.map.route === 'synthetic' ? 'Synthetic practice fixture' : 'Practice recording'}</span>
          <p title={media.label}>{media.label}</p>
          {media.timeline === 'capture' && media.index.map.route === 'synthetic' && <small>Pixel 6 qualification pending</small>}
          {!automaticOpen && media.timeline === 'presentation' && <small>Smash speed requires verified capture timing.</small>}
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
      {automaticOpen ? <AutomaticCourtWorkspace key={formKey} media={media} />
        : rallyOpen || media.timeline === 'presentation' ? <RallyWorkspace key={formKey} media={media} reviews={reviews} session={rallySession} onChange={setRallySession}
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
            {demo && <details className="demo-guide">
              <summary>Try the first demo shot</summary>
              <p>Add a shot at frame 17. Mark both orange landmarks there. Bracket impact with frames 17 and 18, then mark the white cork on frames 18 to 24.</p>
            </details>}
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
        {phase === 'calibration' && <CalibrationPanel draft={draft} placement={placement} issue={calibrationIssue} demo={demo}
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

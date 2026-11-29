import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import demoFixture from '../../tests/fixtures/browser-v1.json';
import type { ReviewMedia } from '../media/contracts';
import { openBundledFrameMedia } from '../media/demo-frames';
import { openLocalMedia, openPresentationMedia } from '../media/local-media';
import { openLinkedMedia, youtubeWatchUrl } from '../media/video-link';
import type { Mp4Link, YouTubeLink } from '../media/video-link';
import { SCHEMA_VERSION } from '../measurement/contracts';
import type { Calibration, Point, QualityIssue } from '../measurement/contracts';
import { calibrate, checkFraming } from '../measurement/geometry';
import { rankShots } from '../measurement/ranking';
import { evaluateShot } from '../measurement/shot';
import { FrameViewer } from './FrameViewer';
import type { OverlayMark } from './FrameViewer';
import {
  calibrationInput, contactRange, corners, createShot, editShot, emptyCalibration, endLandmarks, replaceMark,
  shotCandidate, shotLandmarks, shotName,
} from './model';
import type { CalibrationDraft, CalibrationSlot, Phase, Placement, ShotDraft, ShotSlot } from './model';
import { CalibrationPanel, ResultPanel, ShotPanel } from './Panels';
import { RallyPreview } from './RallyPreview';
import { createRallySession, RallyWorkspace } from './RallyWorkspace';
import { VideoLinkDialog } from './VideoLinkDialog';

declare global {
  interface Window {
    SmartSmashHost?: { postMessage(message: string): void };
  }
}

const replaySlowdown = 12;

type RecordingImport =
  | { readonly kind: 'demo' }
  | { readonly kind: 'local'; readonly recording: File; readonly manifest: File | null }
  | { readonly kind: 'link'; readonly source: Mp4Link; readonly manifest: File | null }
  | { readonly kind: 'reference-file'; readonly source: YouTubeLink; readonly recording: File };

async function demoFile(name: string, type: string, signal: AbortSignal): Promise<File> {
  const response = await fetch(`${import.meta.env.BASE_URL}demo/${name}`, {
    signal, mode: 'same-origin', redirect: 'error',
  });
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
    throw new Error('Demo asset unavailable');
  }
  return new File([await response.blob()], name, { type });
}

async function loadRecording(input: RecordingImport, offline: boolean, signal: AbortSignal) {
  if (input.kind === 'link') return openLinkedMedia(input.source, input.manifest, signal);
  if (input.kind === 'local') return openLocalMedia(input.recording, input.manifest, signal);
  if (input.kind === 'reference-file') return openPresentationMedia(input.recording, signal);
  const [clip, timing] = await Promise.all([
    demoFile('synthetic-smashes.mp4', 'video/mp4', signal),
    demoFile('synthetic-smashes.timing.json', 'application/json', signal),
  ]);
  return offline
    ? openBundledFrameMedia(clip, timing, new URL(`${import.meta.env.BASE_URL}demo/`, window.location.origin), signal)
    : openLocalMedia(clip, timing, signal);
}

const markLabels: Record<CalibrationSlot | typeof shotLandmarks[number], string> = {
  'Bottom-left corner': 'BL', 'Bottom-right corner': 'BR', 'Top-right corner': 'TR', 'Top-left corner': 'TL',
  'Check length start': 'S1', 'Check length end': 'S2', 'Target landmark 1': 'L1', 'Target landmark 2': 'L2',
  'End landmark 1': 'L1', 'End landmark 2': 'L2', 'Shot landmark 1': 'L1', 'Shot landmark 2': 'L2',
};

export function App() {
  const activeMedia = useRef<ReviewMedia | null>(null);
  const importRequest = useRef<AbortController | null>(null);
  const exportUrl = useRef<string | null>(null);
  const calibrationRevision = useRef(0);
  const nextShot = useRef(1);
  const [media, setMedia] = useState<ReviewMedia | null>(null);
  const [recording, setRecording] = useState<File | null>(null);
  const [manifest, setManifest] = useState<File | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [loading, setLoading] = useState<RecordingImport['kind'] | null>(null);
  const [demo, setDemo] = useState(false);
  const [importIssue, setImportIssue] = useState<QualityIssue | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkIssue, setLinkIssue] = useState<QualityIssue | null>(null);
  const [linkSessionKey, setLinkSessionKey] = useState(0);
  const [clipReference, setClipReference] = useState<YouTubeLink | null>(null);
  const [phase, setPhase] = useState<Phase>('calibration');
  const [position, setPosition] = useState(0);
  const [readyFrame, setReadyFrame] = useState<string | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [draft, setDraft] = useState<CalibrationDraft>(emptyCalibration);
  const [calibration, setCalibration] = useState<Calibration | null>(null);
  const [shots, setShots] = useState<ShotDraft[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [radius, setRadius] = useState('1');
  const [calibrationIssue, setCalibrationIssue] = useState<string | null>(null);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const [rallyOpen, setRallyOpen] = useState(false);
  const [rallyPosition, setRallyPosition] = useState<number | null>(null);
  const [rallySession, setRallySession] = useState(createRallySession);
  const offline = new URLSearchParams(window.location.search).get('preview') === 'android';
  const openingFromLink = loading === 'link' || loading === 'reference-file' ? loading : null;

  useEffect(() => () => {
    importRequest.current?.abort();
    activeMedia.current?.dispose();
    if (exportUrl.current) URL.revokeObjectURL(exportUrl.current);
  }, []);

  const frames = media?.index.frames;
  const frame = frames?.[position];
  const positions = useMemo(() => new Map(frames?.map(({ id }, index) => [id, index])), [frames]);
  const reviews = useMemo(() => {
    if (media?.timeline !== 'capture' || !calibration) return [];
    return shots.map((shot) => evaluateShot(shotCandidate(shot, calibration, draft.points), media.index, calibration));
  }, [media, calibration, shots, draft.points]);
  const rank = useMemo(() => rankShots(reviews), [reviews]);
  const winningMeasurement = reviews.find(({ candidate }) => candidate.id === rank.winnerId)?.measurement;
  const selected = shots.find(({ candidate }) => candidate.id === selectedId);
  const selectedReview = reviews.find(({ candidate }) => candidate.id === selectedId);
  const selectedMark = selected?.candidate.marks.find(({ frameId }) => frameId === frame?.id);
  const replayStart = rank.replay ? positions.get(rank.replay.startFrameId) : undefined;
  const replayEnd = rank.replay ? positions.get(rank.replay.endFrameId) : undefined;

  useEffect(() => {
    if (!playing || !frames || !frame || readyFrame !== frame.id || replayEnd === undefined) return;
    const next = frames.findIndex((candidate, index) => index > position && index <= replayEnd &&
      candidate.captureUs !== null && candidate.segmentId === frame.segmentId && candidate.exposure === 'distinct');
    if (next < 0 || frame.captureUs === null) {
      setPlaying(false);
      return;
    }
    const delay = (frames[next].captureUs! - frame.captureUs) / 1000 * replaySlowdown;
    const timer = window.setTimeout(() => setPosition(next), Math.max(0, delay));
    return () => window.clearTimeout(timer);
  }, [playing, frames, frame, readyFrame, replayEnd, position]);

  useEffect(() => {
    if (!media) return;
    const heading = document.getElementById(
      rallyOpen ? 'rally-title' : phase === 'calibration' ? 'calibration-title' : phase === 'shots' ? 'review-title' : 'result-title',
    );
    heading?.focus({ preventScroll: true });
  }, [media, phase, rallyOpen]);

  async function openRecording(input: RecordingImport) {
    if (importRequest.current) return;
    const request = new AbortController();
    const fromLinkDialog = input.kind === 'link' || input.kind === 'reference-file';
    const reportIssue = fromLinkDialog ? setLinkIssue : setImportIssue;
    importRequest.current = request;
    setLoading(input.kind);
    reportIssue(null);
    try {
      const result = await loadRecording(input, offline, request.signal);
      if (request.signal.aborted) {
        if (result.ok) result.value.dispose();
        return;
      }
      if (!result.ok) {
        reportIssue(result.issue);
        return;
      }
      resetReview();
      activeMedia.current = result.value;
      setMedia(result.value);
      if (input.kind === 'reference-file') setClipReference(input.source);
      setRallyOpen(result.value.timeline === 'presentation');
      setDemo(input.kind === 'demo');
      if (input.kind === 'demo') {
        setDraft({
          ...emptyCalibration,
          width: String(demoFixture.target.widthM),
          height: String(demoFixture.target.heightM),
          checkLength: String(demoFixture.target.checkLengthM),
        });
      }
      if (fromLinkDialog) setLinkOpen(false);
    } catch {
      if (!request.signal.aborted) {
        const message = {
          demo: 'Try opening the demo again, or choose a practice recording and its matching timing manifest.',
          local: 'Try opening the practice recording and its matching timing manifest again.',
          link: 'Try opening a direct HTTPS MP4 link again.',
          'reference-file': 'Try opening the local H.264 MP4 again.',
        }[input.kind];
        reportIssue({
          stage: 'decoder', code: input.kind === 'demo' ? 'demo-unavailable' : 'review-import-failed', severity: 'blocking',
          message,
        });
        request.abort();
      }
    } finally {
      if (importRequest.current === request) {
        importRequest.current = null;
        setLoading(null);
      }
    }
  }

  function importRecording(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (recording) void openRecording({ kind: 'local', recording, manifest });
  }

  function cancelImport() {
    importRequest.current?.abort();
    importRequest.current = null;
    setLoading(null);
  }

  function closeLink() {
    if (openingFromLink) cancelImport();
    setLinkOpen(false);
    setLinkIssue(null);
  }

  function resetReview() {
    activeMedia.current?.dispose();
    activeMedia.current = null;
    if (exportUrl.current) URL.revokeObjectURL(exportUrl.current);
    exportUrl.current = null;
    calibrationRevision.current = 0;
    nextShot.current = 1;
    setRecording(null);
    setManifest(null);
    setClipReference(null);
    setDemo(false);
    setImportIssue(null);
    setFormKey((key) => key + 1);
    setDraft(emptyCalibration);
    setCalibration(null);
    setShots([]);
    setSelectedId(null);
    setPhase('calibration');
    setPosition(0);
    setReadyFrame(null);
    setPlacement(null);
    setPlaying(false);
    setRadius('1');
    setCalibrationIssue(null);
    setReviewNotice(null);
    setRallyOpen(false);
    setRallyPosition(null);
    setRallySession(createRallySession());
  }

  function clearSession() {
    cancelImport();
    resetReview();
    setMedia(null);
    setLinkOpen(false);
    setLinkIssue(null);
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
    if (phase === next) return;
    if (next === 'calibration') editCalibration();
    if (next === 'shots') backToReview();
    if (next === 'result') finishReview();
  }

  function navigate(next: number) {
    if (!frames || next < 0 || next >= frames.length) return;
    setPlaying(false);
    setPosition(next);
  }

  function navigateTo(id: string | null) {
    const next = id ? positions.get(id) : undefined;
    if (next !== undefined) navigate(next);
  }

  function selectCalibrationSlot(slot: CalibrationSlot) {
    setPlacement(slot);
    if (slot === 'End landmark 1' || slot === 'End landmark 2') {
      if (frames) navigate(frames.length - 1);
    } else {
      navigateTo(draft.targetFrameId);
    }
  }

  function selectShotSlot(slot: ShotSlot) {
    setPlacement(slot);
    if (slot !== 'Mark cork' && selected) navigateTo(selected.candidate.navigationFrameId);
  }

  function placePoint(point: Point) {
    if (!frame || !frames || readyFrame !== frame.id || !placement) return;
    if (phase === 'calibration' && placement !== 'Mark cork' &&
        placement !== 'Shot landmark 1' && placement !== 'Shot landmark 2') {
      const isEnd = placement === 'End landmark 1' || placement === 'End landmark 2';
      if ((isEnd && position !== frames.length - 1) ||
          (!isEnd && draft.targetFrameId !== null && frame.id !== draft.targetFrameId)) {
        setCalibrationIssue(isEnd ? 'Mark these landmarks on the final frame.' : 'Return to your target frame to place this mark.');
        return;
      }
      setDraft({
        ...draft, targetFrameId: draft.targetFrameId ?? (isEnd ? null : frame.id),
        points: { ...draft.points, [placement]: point },
      });
      setCalibrationIssue(null);
      return;
    }
    if (phase !== 'shots' || !selected) return;
    if (placement === 'Shot landmark 1' || placement === 'Shot landmark 2') {
      if (frame.id !== selected.candidate.navigationFrameId) {
        setReviewNotice('Return to the candidate frame to check these landmarks.');
        return;
      }
      saveShot(editShot(selected, { landmarks: { ...selected.landmarks, [placement]: point } }));
    } else if (placement === 'Mark cork') {
      if (frame.captureUs === null || frame.exposure !== 'distinct') {
        setReviewNotice('Choose a distinct frame with verified capture time before marking the cork.');
        return;
      }
      const radiusPx = Number(radius);
      if (!Number.isFinite(radiusPx) || radiusPx < 1) {
        setReviewNotice('Enter a mark uncertainty of at least one source pixel.');
        return;
      }
      const marks = replaceMark(selected.candidate.marks, { frameId: frame.id, pointPx: point, radiusPx, status: 'usable' });
      saveShot(editShot(selected, {}, { marks }));
    }
  }

  function resetTarget() {
    setDraft({
      ...draft, targetFrameId: null,
      points: { 'End landmark 1': draft.points['End landmark 1'], 'End landmark 2': draft.points['End landmark 2'] },
    });
    setCalibrationIssue(null);
    setPlacement(corners[0]);
  }

  function confirmCalibration() {
    if (media?.timeline !== 'capture') return;
    const revision = calibrationRevision.current + 1;
    const input = calibrationInput(draft, media, revision);
    if (!input) {
      setCalibrationIssue('Place all ten points, then enter the measured width, height, and check length.');
      return;
    }
    const outcome = calibrate(input);
    if (!outcome.ok) {
      setCalibrationIssue(outcome.issue.message);
      return;
    }
    const endIssue = checkFraming(outcome.value, {
      framingId: media.framingId,
      nearShotPx: outcome.value.input.landmarksPx,
      endPx: [draft.points['End landmark 1']!, draft.points['End landmark 2']!],
    });
    if (endIssue) {
      setCalibrationIssue(endIssue.message);
      return;
    }
    calibrationRevision.current = revision;
    setCalibration(outcome.value);
    setShots((previous) => previous.map((shot) => shot.candidate.reviewState === 'skipped'
      ? { ...shot, candidate: { ...shot.candidate, revision: shot.candidate.revision + 1, calibrationRevision: revision } }
      : editShot(shot, {}, { calibrationRevision: revision })));
    setCalibrationIssue(null);
    setPlacement(selectedId ? 'Mark cork' : null);
    setPhase('shots');
  }

  function editCalibration() {
    setPlaying(false);
    setCalibration(null);
    setPlacement(null);
    setPhase('calibration');
    navigateTo(draft.targetFrameId);
  }

  function openShot(id: string) {
    const shot = shots.find(({ candidate }) => candidate.id === id);
    if (!shot) return;
    setReviewNotice(null);
    setSelectedId(id);
    setPlacement('Mark cork');
    setPhase('shots');
    navigateTo(shot.candidate.navigationFrameId);
  }

  function addShot() {
    if (!frame || !frames || !calibration) return;
    const duplicate = shots.find((shot) => {
      if (shot.candidate.navigationFrameId === frame.id) return true;
      const range = contactRange(shot, frames, positions);
      return range && position >= range.before && position <= range.after;
    });
    if (duplicate) {
      openShot(duplicate.candidate.id);
      setReviewNotice(`This strike is already listed as ${shotName(duplicate.candidate.id)}.`);
      return;
    }
    if (readyFrame !== frame.id || frame.captureUs === null || frame.exposure !== 'distinct') {
      setReviewNotice('Choose a decoded frame with verified capture time near the strike.');
      return;
    }
    const shot = createShot(nextShot.current++, frame, calibration);
    setShots([...shots, shot]);
    setSelectedId(shot.candidate.id);
    setPlacement('Mark cork');
    setReviewNotice(null);
  }

  function saveShot(shot: ShotDraft) {
    setReviewNotice(null);
    setShots((previous) => previous.map((entry) => entry.candidate.id === shot.candidate.id ? shot : entry));
  }

  function markImpact(side: 'beforeId' | 'afterId') {
    if (!selected || !frame || readyFrame !== frame.id || frame.captureUs === null || frame.exposure !== 'distinct') {
      setReviewNotice('Choose a distinct decoded frame with verified capture time for the impact bracket.');
      return;
    }
    saveShot(editShot(selected, { [side]: frame.id }));
  }

  function evaluateSelected() {
    if (!selected || hasDuplicateContact(selected)) return;
    saveShot({
      ...selected,
      candidate: {
        ...selected.candidate, revision: selected.candidate.revision + 1,
        reviewState: 'reviewed', skipReason: undefined,
      },
    });
  }

  function hasDuplicateContact(selected: ShotDraft): boolean {
    if (!frames) return false;
    const range = contactRange(selected, frames, positions);
    if (!range) return false;
    const duplicate = shots.find((shot) => {
      if (shot.candidate.id === selected.candidate.id) return false;
      const other = contactRange(shot, frames, positions);
      return other && other.segment === range.segment &&
        Math.max(range.before, other.before) < Math.min(range.after, other.after);
    });
    if (!duplicate) return false;
    setReviewNotice(`This strike is also listed as ${shotName(duplicate.candidate.id)}. Correct the bracket or remove the duplicate shot.`);
    return true;
  }

  function skipSelected(reason: string) {
    if (!selected || hasDuplicateContact(selected)) return;
    saveShot({
      ...selected,
      candidate: {
        ...selected.candidate, revision: selected.candidate.revision + 1,
        reviewState: 'skipped', skipReason: reason.trim() || undefined,
      },
    });
  }

  function removeSelected() {
    if (selected?.candidate.reviewState !== 'unfinished') return;
    setShots((previous) => previous.filter(({ candidate }) => candidate.id !== selected.candidate.id));
    setSelectedId(null);
    setPlacement(null);
    setReviewNotice(null);
  }

  function finishReview() {
    if (!calibration || !rank.reviewedCount || rank.unfinishedCount) return;
    setPlacement(null);
    setPlaying(false);
    setPhase('result');
    if (replayStart !== undefined) setPosition(replayStart);
  }

  function backToReview() {
    setPlaying(false);
    if (selectedId) openShot(selectedId);
    else setPhase('shots');
  }

  function toggleReplay() {
    if (playing) setPlaying(false);
    else if (replayStart !== undefined) {
      setPosition(replayStart);
      setPlaying(true);
    }
  }

  function exportReview() {
    if (media?.timeline !== 'capture' || !calibration || phase !== 'result') return;
    const data = {
      schemaVersion: SCHEMA_VERSION,
      source: {
        ...media.index.clip, byteLength: media.byteLength, codec: media.codec,
        framingId: media.framingId, geometry: media.geometry, timeBase: media.index.timeBase,
        captureMap: media.index.map, frames: media.index.frames,
      },
      calibration, endLandmarks: {
        frameId: media.index.frames.at(-1)?.id,
        pointsPx: endLandmarks.map((slot) => draft.points[slot]),
      },
      reviews, result: rank,
    };
    const json = JSON.stringify(data, null, 2);
    const host = window.SmartSmashHost;
    if (typeof host?.postMessage === 'function') {
      host.postMessage(json);
      return;
    }
    if (exportUrl.current) URL.revokeObjectURL(exportUrl.current);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    exportUrl.current = url;
    const link = document.createElement('a');
    link.href = url;
    link.download = 'smartsmash-review.json';
    link.click();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
      if (exportUrl.current === url) exportUrl.current = null;
    }, 0);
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

  function frameLabel(id: string | null) {
    const index = id ? positions.get(id) : undefined;
    return index === undefined ? 'Unset' : `Frame ${index + 1}`;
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
        <h2>Review your fastest smash</h2>
        <p>Calibrate a recording, mark the shuttle, and compare measured speeds.</p>
      </div>
      <RallyPreview />
      <section className="panel open-panel" aria-labelledby="open-title" aria-busy={loading !== null}>
        <h3 id="open-title">Practice recording</h3>
        <p>Try the measurement workflow with a synthetic recording.</p>
        <button className="primary" type="button" disabled={loading !== null} onClick={() => void openRecording({ kind: 'demo' })}>
          {loading === 'demo' ? 'Opening demo…' : 'Open demo recording'}
        </button>
        {!offline && <button type="button" disabled={loading !== null} onClick={() => setLinkOpen(true)}>Open link</button>}
        <form key={formKey} className="local-import" onSubmit={importRecording}>
          <h4>Open local files</h4>
          <p>Choose a supported MP4 and its matching timing manifest. Pixel 6 qualification is pending.</p>
          <label className="file-field"><span>Recording</span>
            <input type="file" accept="video/mp4,.mp4" disabled={loading !== null}
              onChange={(event) => { setRecording(event.target.files?.[0] ?? null); setImportIssue(null); }} />
          </label>
          <label className="file-field"><span>Timing manifest</span>
            <input type="file" accept="application/json,.json" disabled={loading !== null}
              onChange={(event) => { setManifest(event.target.files?.[0] ?? null); setImportIssue(null); }} />
          </label>
          <button type="submit" disabled={!recording || loading !== null}>
            {loading === 'local' ? 'Checking recording…' : 'Open recording'}
          </button>
        </form>
        {importIssue && <div className="alert" role="alert">
          <strong>{importIssue.code === 'demo-unavailable' ? 'Demo recording could not be opened' :
            importIssue.stage === 'timing' ? 'Capture timing unverified' : 'Recording could not be decoded'}</strong>
          <p>{importIssue.message}</p>
        </div>}
        <p className="privacy-note">Recordings and marks stay on this device.</p>
      </section>
    </main>}
    {media && frame && <main className="review-layout">
      <div className="recording-bar">
        <div className="recording-title">
          <span className="fixture-status">{media.timeline === 'presentation' ? 'Video-time review' :
            media.index.map.route === 'synthetic' ? 'Synthetic practice fixture' : 'Practice recording'}</span>
          <p title={media.label}>{media.label}</p>
          {media.timeline === 'capture' && media.index.map.route === 'synthetic' && <small>Pixel 6 qualification pending</small>}
          {media.timeline === 'presentation' && <small>Smash speed requires verified capture timing.</small>}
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
      {rallyOpen || media.timeline === 'presentation' ? <RallyWorkspace key={formKey} media={media} reviews={reviews} session={rallySession} onChange={setRallySession}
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
          onSelect={selectCalibrationSlot} onEdit={(patch) => { setDraft({ ...draft, ...patch }); setCalibrationIssue(null); }}
          onResetTarget={resetTarget} onConfirm={confirmCalibration} />}
        {phase === 'shots' && selected && <ShotPanel key={selected.candidate.id} shot={selected} review={selectedReview}
          placement={placement} frameLabel={frameLabel} mark={selectedMark} radius={radius}
          onStart={() => markImpact('beforeId')} onEnd={() => markImpact('afterId')}
          onEvidence={(evidence) => saveShot(editShot(selected, { evidence }))}
          onSelect={selectShotSlot} onRadius={setRadius}
          onMarkStatus={(status, reason) => {
            if (!selectedMark) return;
            const marks = replaceMark(selected.candidate.marks, {
              ...selectedMark, status, reason: status === 'usable' ? undefined : reason.trim(),
            });
            saveShot(editShot(selected, {}, { marks }));
          }}
          onRemoveMark={() => {
            const marks = selected.candidate.marks.filter(({ frameId }) => frameId !== frame.id);
            saveShot(editShot(selected, {}, { marks }));
          }}
          onPlane={(plane) => saveShot(editShot(selected, {}, { plane }))}
          onTrack={(trackStatus) => saveShot(editShot(selected, {}, { trackStatus }))}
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
      onClearIssue={() => setLinkIssue(null)} onCancelImport={cancelImport} onClose={closeLink} />}
  </>;
}

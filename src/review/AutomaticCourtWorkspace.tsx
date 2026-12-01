import { useEffect, useMemo, useState } from 'react';
import type { PresentationReviewMedia } from '../media/contracts';
import { createCourtFrameAligner } from '../analysis/court/court-alignment';
import { detectCourt } from '../analysis/court/detect-court';
import type { AutomaticCourtResult } from '../analysis/court/detect-court';
import { playerMovementAt } from '../analysis/players/player-movement';
import { trackPlayers } from '../analysis/players/track-players';
import type { AutomaticPlayersResult, PlayerTrackingProgress, TrackedPlayers } from '../analysis/players/track-players';
import { activePlayAt } from '../analysis/rally/active-play';
import type { ActivePlayAnalysis } from '../analysis/rally/active-play';
import { analyzeActivePlay } from '../analysis/rally/analyze-active-play';
import { recordingSpeedIndex, shotCountAt, speedAt } from '../analysis/rally/replay-measurements';
import { FrameViewer } from './FrameViewer';
import { PlayerAnalytics } from './RallyOverlays';
import type { AutomaticReplayStats } from './RallyOverlays';
import { useRecordingPlayback } from './useRecordingPlayback';
import { YoloPreview } from './YoloPreview';

type CourtAnalysis = AutomaticCourtResult | { readonly status: 'failed' };
type PlayerAnalysis = AutomaticPlayersResult
  | { readonly status: 'tracking'; readonly fraction: number; readonly preview?: TrackedPlayers }
  | { readonly status: 'failed' };

export function AutomaticCourtWorkspace({ media, yoloPreview }: {
  readonly media: PresentationReviewMedia;
  readonly yoloPreview: boolean;
}) {
  const [analysis, setAnalysis] = useState<CourtAnalysis | null>(null);
  const [playerAnalysis, setPlayerAnalysis] = useState<PlayerAnalysis>({ status: 'tracking', fraction: 0 });
  const [activePlay, setActivePlay] = useState<ActivePlayAnalysis | null>(null);
  const [activePlayFailed, setActivePlayFailed] = useState(false);
  const [position, setPosition] = useState(0);
  const court = analysis?.status === 'detected' ? analysis : null;
  const alignment = court?.alignment;
  const { width, height } = media.geometry;
  const alignCourt = useMemo(() => alignment ? createCourtFrameAligner(alignment, width, height) : undefined,
    [alignment, width, height]);
  const playback = useRecordingPlayback(media, setPosition, alignCourt);
  const frames = media.index.frames;
  const replaySpeed = useMemo(() => recordingSpeedIndex(frames), [frames]);
  const frame = frames[position];
  const tracking = playerAnalysis.status === 'tracking' ? playerAnalysis : null;
  const tracked = playerAnalysis.status === 'tracked' ? playerAnalysis : tracking?.preview;

  // Step 1. Detect the court when a recording opens.
  function startCourtDetection() {
    const request = new AbortController();

    function handleResult(result: CourtAnalysis) {
      if (!request.signal.aborted) setAnalysis(result);
    }

    function handleError() {
      if (!request.signal.aborted) setAnalysis({ status: 'failed' });
    }

    void detectCourt(media, request.signal).then(handleResult).catch(handleError);

    return function cancelCourtDetection() {
      request.abort();
    };
  }

  useEffect(startCourtDetection, [media]);

  // Step 2. Once the court is detected, track near-side players and report progress.
  useEffect(() => {
    if (!court) return;
    const request = new AbortController();

    function onProgress({ fraction, preview }: PlayerTrackingProgress) {
      if (request.signal.aborted) return;
      setPlayerAnalysis((current) => {
        if (current.status !== 'tracking') {
          return current;
        }

        return {
          status: 'tracking',
          fraction,
          preview: preview ?? current.preview,
        };
      });
    }

    void trackPlayers(media, court.corners, onProgress, request.signal, court.alignment).then((result) => {
      if (!request.signal.aborted)
        setPlayerAnalysis(result);
    }).catch(() => {
      if (!request.signal.aborted)
        setPlayerAnalysis({ status: 'failed' });
    });
    return () => request.abort();
  }, [court, media]);

  // Step 3. Once the court is detected, analyze rallies in parallel with player tracking.
  // Update the replay as snapshots arrive.
  useEffect(() => {
    if (!court) return;
    const request = new AbortController();
    void analyzeActivePlay(media, court, (snapshot) => {
      if (!request.signal.aborted) setActivePlay(snapshot);
    }, request.signal).catch(() => {
      if (!request.signal.aborted) setActivePlayFailed(true);
    });
    return () => request.abort();
  }, [court, media]);

  function replayStatsAt(timeUs: number): AutomaticReplayStats {
    const speed = speedAt(replaySpeed, timeUs);
    if (analysis && !court) {
      return {
        clock: { status: 'unavailable', reason: 'Elapsed time requires a reliably identified court.' },
        shots: { status: 'unavailable', reason: 'Counting shots requires a reliably identified court.' },
        speed,
      };
    }
    const clock = activePlayAt(activePlay, timeUs);
    const shots = activePlay?.complete && !activePlay.contacts
      ? { status: 'unavailable' as const, reason: 'This recording did not yield a contact analysis.' }
      : shotCountAt(activePlay?.contacts, timeUs);
    return {
      clock: clock.status === 'analyzing' && activePlayFailed
        ? { status: 'unavailable', reason: 'Rally analysis stopped before reaching this frame.' }
        : clock,
      shots: shots.status === 'analyzing' && activePlayFailed
        ? { status: 'unavailable', reason: 'Shot analysis stopped before reaching this frame.' }
        : shots,
      speed,
    };
  }

  function exportRallies() {
    if (!activePlay) return;
    const json = JSON.stringify({
      kind: 'smartsmash-rally-intervals',
      source: { ...media.index.clip, name: media.label, byteLength: media.byteLength },
      ...activePlay,
    }, null, 2);
    const host = window.SmartSmashHost;
    if (typeof host?.postMessage === 'function') {
      host.postMessage(json);
      return;
    }
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'smartsmash-rally-intervals.json';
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

  const trackingInProgress = court !== null && tracking !== null;
  const analysisStatus = <div className="panel automatic-analysis-status">
    <section aria-labelledby="automatic-court-title">
      <h3 id="automatic-court-title">Automatic court analysis</h3>
      <div role="status">
        {!analysis && <p className="notice">Finding the court…</p>}
        {court && <p className="success">Court detected</p>}
        {analysis?.status === 'unavailable' && <div className="notice">
          <strong>Court unavailable</strong>
          <p>{analysis.reason === 'ambiguous-court'
            ? 'Several court outlines fit the visible lines.'
            : 'There weren’t enough stable court lines to identify the court confidently.'}</p>
        </div>}
        {analysis?.status === 'failed' && <div className="alert">
          <strong>Court analysis could not finish</strong>
          <p>Try opening the recording again.</p>
        </div>}
      </div>
    </section>
    {court && <section aria-labelledby="automatic-tracking-title">
      <h3 id="automatic-tracking-title">Near-side player tracking</h3>
      <p>Tracks players on the half closest to the camera.</p>
      <div role="status">
        {tracking && <p>Tracking players…</p>}
        {playerAnalysis.status === 'tracked' && <p className="success">Player tracks ready</p>}
        {playerAnalysis.status === 'unavailable' && <div className="notice">
          <strong>Player tracking unavailable</strong>
          <p>{playerAnalysis.reason === 'model-unavailable'
            ? 'The player tracking model could not load.'
            : 'Too few positions on this half could be tracked reliably.'}</p>
        </div>}
        {playerAnalysis.status === 'failed' && <p className="alert">Player tracking could not finish.</p>}
      </div>
      {tracking && <>
        <div className="player-tracking-progress">
          <progress aria-label="Player tracking progress" value={tracking.fraction} max={1} />
          <span aria-hidden="true">{Math.round(tracking.fraction * 100)}%</span>
        </div>
        <p>Markers and distance estimates appear as tracking progresses through the recording.</p>
      </>}
    </section>}
    {yoloPreview && <YoloPreview recording={media.recording} />}
    {activePlay && (activePlay.reviewedThroughUs !== null || activePlay.complete) && <div className="actions">
      <button type="button" onClick={exportRallies}>
        {activePlay.complete ? 'Export rally intervals' : 'Export analyzed rally intervals'}
      </button>
    </div>}
  </div>;

  return <FrameViewer media={media} position={position} frame={frame} onNavigate={navigate}
    placement={null} marks={[]} playback={playback.playing} onPlaybackChange={playback.pause}
    showNavigation reviewedCount={0} resultSpeedKmh={null} automatic={{ alignCourt, togglePlayback, seekAndPlay, replayStatsAt,
      playersAt: (timeUs) => tracked && timeUs >= tracked.startUs && timeUs <= tracked.endUs
        ? playerMovementAt(tracked.tracks, tracked.startUs, timeUs) : undefined,
      renderWorkspace: (viewer, { players, hasImage }) => <div className="workspace-grid automatic-court-workspace">
        <div className="workspace-column">
          {playback.failure && <p className="alert" role="alert">Playback is unavailable. You can still review individual frames.</p>}
          {viewer}
        </div>
        <aside className="automatic-analysis-sidebar" aria-labelledby="automatic-analysis-title">
          <h2 id="automatic-analysis-title" className="sr-only">Replay analysis</h2>
          {(players || (hasImage && trackingInProgress)) && <PlayerAnalytics players={players}
            presentation scope="recording" trackingInProgress={trackingInProgress} />}
          {analysisStatus}
        </aside>
      </div>,
      video: { ref: playback.videoRef, position: playback.presentedFrame?.position ?? null, courtOffset: playback.presentedFrame?.courtOffset },
    }} />;
}

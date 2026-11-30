import { useEffect, useState } from 'react';
import type { PresentationReviewMedia } from '../media/contracts';
import { detectCourt } from '../rally/automatic-court';
import type { AutomaticCourtResult } from '../rally/automatic-court';
import { trackPlayers } from '../rally/automatic-players';
import type { AutomaticPlayersResult, TrackedPlayers } from '../rally/automatic-players';
import { playerMovementAt } from '../rally/court';
import { FrameViewer } from './FrameViewer';
import { PlayerAnalytics } from './RallyOverlays';
import { useRecordingPlayback } from './useRecordingPlayback';

type CourtAnalysis = AutomaticCourtResult | { readonly status: 'failed' };
type PlayerAnalysis = AutomaticPlayersResult
  | { readonly status: 'tracking'; readonly fraction: number; readonly preview?: TrackedPlayers }
  | { readonly status: 'failed' };

export function AutomaticCourtWorkspace({ media }: { readonly media: PresentationReviewMedia }) {
  const [analysis, setAnalysis] = useState<CourtAnalysis | null>(null);
  const [playerAnalysis, setPlayerAnalysis] = useState<PlayerAnalysis>({ status: 'tracking', fraction: 0 });
  const [position, setPosition] = useState(0);
  const [readyFrame, setReadyFrame] = useState<string | null>(null);
  const playback = useRecordingPlayback(media, setPosition);
  const frames = media.index.frames;
  const frame = frames[position];
  const nativeFrame = playback.presentedPosition === null ? null : frames[playback.presentedPosition];
  const ready = readyFrame === frame.id || nativeFrame?.id === frame.id;
  const court = analysis?.status === 'detected' ? analysis : null;
  const tracking = playerAnalysis.status === 'tracking' ? playerAnalysis : null;
  const tracked = playerAnalysis.status === 'tracked' ? playerAnalysis : tracking?.preview;
  const timeUs = frame.presentationUs;
  const players = ready && tracked && timeUs >= tracked.startUs && timeUs <= tracked.endUs
    ? playerMovementAt(tracked.tracks, tracked.startUs, timeUs)
    : undefined;

  useEffect(() => {
    const request = new AbortController();
    void detectCourt(media, request.signal).then((result) => {
      if (!request.signal.aborted) setAnalysis(result);
    }).catch(() => {
      if (!request.signal.aborted) setAnalysis({ status: 'failed' });
    });
    return () => request.abort();
  }, [media]);

  useEffect(() => {
    if (!court) return;
    const request = new AbortController();
    void trackPlayers(media, court.corners, ({ fraction, preview }) => {
      if (request.signal.aborted) return;
      setPlayerAnalysis((current) => current.status === 'tracking'
        ? { status: 'tracking', fraction, preview: preview ?? current.preview }
        : current);
    }, request.signal).then((result) => {
      if (!request.signal.aborted) setPlayerAnalysis(result);
    }).catch(() => {
      if (!request.signal.aborted) setPlayerAnalysis({ status: 'failed' });
    });
    return () => request.abort();
  }, [court, media]);

  function navigate(next: number) {
    if (next < 0 || next >= frames.length) return;
    playback.pause();
    setPosition(next);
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

  return <div className="workspace-grid automatic-court-workspace">
    <div className="automatic-analysis-sidebar">
      <section className="panel action-panel automatic-court-panel" aria-labelledby="automatic-court-title">
        <h2 id="automatic-court-title" tabIndex={-1}>Automatic court analysis</h2>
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
      {court && <section className="panel action-panel automatic-tracking-panel" aria-labelledby="automatic-tracking-title">
        <h2 id="automatic-tracking-title">Near-side player tracking</h2>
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
          <p>Markers appear as tracking progresses through the recording.</p>
        </>}
      </section>}
    </div>
    <div className="workspace-column">
      <div className="actions" role="group" aria-label="Recording playback">
        <button className="primary" type="button" onClick={togglePlayback}
          disabled={frames.length < 2 || (!playback.playing && !ready)}>
          {playback.playing ? 'Pause recording' : 'Play recording'}
        </button>
      </div>
      {playback.failure && <p className="alert" role="alert">Playback is unavailable. You can still review individual frames.</p>}
      <FrameViewer media={media} position={position} frame={frame} onNavigate={navigate}
        placement={null} marks={[]} onFrameReady={setReadyFrame} playback={playback.playing} onPlaybackChange={playback.pause}
        showNavigation reviewedCount={0} resultSpeedKmh={null} automatic={{ court, players,
          video: { ref: playback.videoRef, frame: nativeFrame },
        }} />
      {playerAnalysis.status === 'tracked' && players && <PlayerAnalytics players={players} presentation scope="recording" />}
    </div>
  </div>;
}

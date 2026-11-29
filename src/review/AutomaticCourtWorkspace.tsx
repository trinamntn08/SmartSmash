import { useEffect, useRef, useState } from 'react';
import type { ReviewMedia } from '../media/contracts';
import { detectCourt } from '../rally/automatic-court';
import type { AutomaticCourtResult } from '../rally/automatic-court';
import { trackPlayers } from '../rally/automatic-players';
import type { AutomaticPlayersResult } from '../rally/automatic-players';
import { playerMovementAt } from '../rally/court';
import { FrameViewer } from './FrameViewer';
import { PlayerAnalytics } from './RallyOverlays';

type CourtAnalysis = AutomaticCourtResult | { readonly status: 'failed' };
type PlayerAnalysis = AutomaticPlayersResult | { readonly status: 'failed' };

export function AutomaticCourtWorkspace({ media }: { readonly media: ReviewMedia }) {
  const [analysis, setAnalysis] = useState<CourtAnalysis | null>(null);
  const [playerAnalysis, setPlayerAnalysis] = useState<PlayerAnalysis | null>(null);
  const [playerProgress, setPlayerProgress] = useState(0);
  const [position, setPosition] = useState(0);
  const [readyFrame, setReadyFrame] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const playbackClock = useRef({ startedAtMs: 0, videoTimeUs: 0 });
  const frames = media.index.frames;
  const frame = frames[position];
  const court = analysis?.status === 'detected' ? analysis : null;
  const players = playerAnalysis?.status === 'tracked'
    ? playerMovementAt(playerAnalysis.tracks, playerAnalysis.startUs, frame.presentationUs)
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
    void trackPlayers(media, court.corners, (fraction) => {
      if (!request.signal.aborted) setPlayerProgress(fraction);
    }, request.signal).then((result) => {
      if (!request.signal.aborted) setPlayerAnalysis(result);
    }).catch(() => {
      if (!request.signal.aborted) setPlayerAnalysis({ status: 'failed' });
    });
    return () => request.abort();
  }, [court, media]);

  useEffect(() => {
    if (!playing || readyFrame !== frame.id) return;
    const next = position + 1;
    if (next === frames.length) {
      setPlaying(false);
      return;
    }
    const { startedAtMs, videoTimeUs } = playbackClock.current;
    const deadline = startedAtMs + (frames[next].presentationUs - videoTimeUs) / 1000;
    const timer = window.setTimeout(() => {
      const targetUs = videoTimeUs + (performance.now() - startedAtMs) * 1000;
      let target = next;
      while (target + 1 < frames.length && frames[target + 1].presentationUs <= targetUs) target++;
      setPosition(target);
    }, Math.max(0, deadline - performance.now()));
    return () => window.clearTimeout(timer);
  }, [playing, readyFrame, frame.id, frames, position]);

  function navigate(next: number) {
    if (next < 0 || next >= frames.length) return;
    setPlaying(false);
    setPosition(next);
  }

  function togglePlayback() {
    if (playing) {
      setPlaying(false);
      return;
    }
    const start = position === frames.length - 1 ? 0 : position;
    playbackClock.current = { startedAtMs: performance.now(), videoTimeUs: frames[start].presentationUs };
    setPosition(start);
    setPlaying(true);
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
          {!playerAnalysis && <p>Tracking players…</p>}
          {playerAnalysis?.status === 'tracked' && <p className="success">Player tracks ready</p>}
          {playerAnalysis?.status === 'unavailable' && <div className="notice">
            <strong>Player tracking unavailable</strong>
            <p>{playerAnalysis.reason === 'model-unavailable'
              ? 'The player tracking model could not load.'
              : 'Too few positions on this half could be tracked reliably.'}</p>
          </div>}
          {playerAnalysis?.status === 'failed' && <p className="alert">Player tracking could not finish.</p>}
        </div>
        {!playerAnalysis && <div className="player-tracking-progress">
          <progress aria-label="Player tracking progress" value={playerProgress} max={1} />
          <span aria-hidden="true">{Math.round(playerProgress * 100)}%</span>
        </div>}
      </section>}
    </div>
    <div className="workspace-column">
      <div className="actions" role="group" aria-label="Recording playback">
        <button className="primary" type="button" onClick={togglePlayback}
          disabled={frames.length < 2 || (!playing && readyFrame !== frame.id)}>
          {playing ? 'Pause recording' : 'Play recording'}
        </button>
      </div>
      <FrameViewer media={media} position={position} frame={frame} onNavigate={navigate}
        placement={null} marks={[]} onFrameReady={setReadyFrame} playback={playing} onPlaybackChange={setPlaying}
        showNavigation reviewedCount={0} resultSpeedKmh={null} automatic={{ court, players }} />
      {players && <PlayerAnalytics players={players} presentation scope="recording" />}
    </div>
  </div>;
}

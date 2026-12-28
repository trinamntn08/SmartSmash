import { useEffect, useMemo, useState } from 'react';
import type { PresentationReviewMedia } from '../media/contracts';
import { presentationPositionAt } from '../media/presentation-clock';
import { highlights } from '../analysis/sessions';
import { createCourtFrameAligner } from '../analysis/court/court-alignment';
import type { AutomaticCourtResult } from '../analysis/court/detect-court';
import { startAutomaticReplay, type AutomaticReplayUpdate } from '../analysis/flow/browser/automatic';
import { playerMovementAt } from '../analysis/players/player-movement';
import type { AutomaticPlayersResult, TrackedPlayers } from '../analysis/players/track-players';
import { activePlayAt } from '../analysis/rally/active-play';
import type { ActivePlayAnalysis } from '../analysis/rally/active-play';
import { recordingSpeedIndex, shotCountAt, speedAt } from '../analysis/rally/replay-measurements';
import { FrameViewer } from './FrameViewer';
import { FlightOverlay, useTrajectory } from './FlightOverlay';
import { MatchSummary } from './MatchSummary';
import { PlayerAnalytics } from './RallyOverlays';
import type { AutomaticReplayStats } from './RallyOverlays';
import { useRecordingPlayback } from './useRecordingPlayback';
import { YoloPreview } from './YoloPreview';

type CourtAnalysis = AutomaticCourtResult | { readonly status: 'failed' };
type PlayerAnalysis = AutomaticPlayersResult
  | { readonly status: 'tracking'; readonly fraction: number; readonly preview?: TrackedPlayers }
  | { readonly status: 'failed' };

export function AutomaticCourtWorkspace({ media, yoloPreview, offline }: {
  readonly media: PresentationReviewMedia;
  readonly yoloPreview: boolean;
  readonly offline: boolean;
}) {
  const [analysis, setAnalysis] = useState<CourtAnalysis | null>(null);
  const [playerAnalysis, setPlayerAnalysis] = useState<PlayerAnalysis>({ status: 'tracking', fraction: 0 });
  const [activePlay, setActivePlay] = useState<ActivePlayAnalysis | null>(null);
  const [activePlayFailed, setActivePlayFailed] = useState(false);
  const [position, setPosition] = useState(0);
  const [trail, showTrail] = useState(true);
  const [playlist, setPlaylist] = useState<{ index: number; single: boolean } | null>(null);
  const [origin, setOrigin] = useState<number | null>(null);
  const court = analysis?.status === 'detected' ? analysis : null;
  const alignment = court?.alignment;
  const { width, height } = media.geometry;
  const alignCourt = useMemo(() => alignment ? createCourtFrameAligner(alignment, width, height) : undefined,
    [alignment, width, height]);
  const playback = useRecordingPlayback(media, setPosition, alignCourt);
  const frames = media.index.frames;
  const replaySpeed = useMemo(() => {
    const index = recordingSpeedIndex(frames);
    if (index.status === 'ready' && index.windows.some(({ comparison }) =>
      comparison && comparison.sourceSha256 !== media.index.clip.sourceSha256)) {
      return { status: 'unavailable' as const, reason: 'Some speed measurements belong to another recording.' };
    }
    return index;
  }, [frames, media.index.clip.sourceSha256]);
  const frame = frames[position];
  const observedAt = useTrajectory(activePlay?.shuttle);
  const contacts = useMemo(() => new Set(activePlay?.contacts?.qualification === 'qualified'
    ? activePlay.contacts.events.map(event => event.frameId) : []), [activePlay?.contacts]);
  const clips = useMemo(() => activePlay?.complete
    ? highlights(activePlay, frames.at(-1)!.presentationUs) : [], [activePlay, frames]);
  const tracking = playerAnalysis.status === 'tracking' ? playerAnalysis : null;
  const tracked = playerAnalysis.status === 'tracked' ? playerAnalysis : tracking?.preview;

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;

    function publish(update: AutomaticReplayUpdate) {
      if (signal.aborted) return;
      switch (update.kind) {
        case 'court':
          setAnalysis(update.result);
          return;
        case 'court-error':
          setAnalysis({ status: 'failed' });
          return;
        case 'players-progress': {
          const { fraction, preview } = update.progress;
          setPlayerAnalysis((current) => current.status === 'tracking'
            ? { status: 'tracking', fraction, preview: preview ?? current.preview }
            : current);
          return;
        }
        case 'players':
          setPlayerAnalysis(update.result);
          return;
        case 'players-error':
          setPlayerAnalysis({ status: 'failed' });
          return;
        case 'active-play':
          setActivePlay(update.analysis);
          return;
        case 'active-play-error':
          setActivePlayFailed(true);
      }
    }

    void startAutomaticReplay(media, publish, signal).catch(() => {
      if (signal.aborted) return;
      setAnalysis((current) => current ?? { status: 'failed' });
      setPlayerAnalysis((current) => current.status === 'tracking' ? { status: 'failed' } : current);
      setActivePlayFailed(true);
    });
    return () => request.abort();
  }, [media]);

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
    const { shuttle: _trail, ...intervals } = activePlay;
    const json = JSON.stringify({
      kind: 'smartsmash-rally-intervals',
      source: { ...media.index.clip, name: media.label, byteLength: media.byteLength },
      ...intervals,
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
    setPlaylist(null);
    playback.pause();
    setPosition(next);
  }

  function seekAndPlay(next: number) {
    if (next < 0 || next >= frames.length) return;
    setPlaylist(null);
    setPosition(next);
    playback.play(next, true);
  }

  function togglePlayback() {
    setPlaylist(null);
    if (playback.playing) {
      playback.pause();
      return;
    }
    const start = position === frames.length - 1 ? 0 : position;
    setPosition(start);
    playback.play(start);
  }

  function playClip(index: number, single: boolean) {
    const clip = clips[index];
    if (!clip) return;
    let start = presentationPositionAt(frames, clip.startUs);
    if (frames[start].presentationUs < clip.startUs && start + 1 < frames.length) start++;
    setPosition(start);
    setPlaylist({ index, single });
    playback.play(start, true);
  }

  useEffect(() => {
    if (!playlist) return;
    if (!playback.playing || !clips[playlist.index]) {
      setPlaylist(null);
      return;
    }
    if (frame.presentationUs < clips[playlist.index].endUs) return;
    if (!playlist.single && playlist.index + 1 < clips.length) playClip(playlist.index + 1, false);
    else navigate(presentationPositionAt(frames, clips[playlist.index].endUs - 2));
  }, [playlist, playback.playing, clips, frame]);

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
    showNavigation reviewedCount={0} resultSpeedKmh={null} automatic={{ court, alignCourt, togglePlayback, seekAndPlay, replayStatsAt,
      playersAt: (timeUs) => tracked && timeUs >= tracked.startUs && timeUs <= tracked.endUs
        ? playerMovementAt(tracked.tracks, tracked.startUs, timeUs) : undefined,
      renderFrameOverlay: ({ id }) => trail && id === frame.id && <FlightOverlay observed={observedAt(id)}
        contact={contacts.has(id)} width={width} height={height} marker />,
      renderWorkspace: (viewer, { players, hasImage, aligned }) => <div className="workspace-grid automatic-court-workspace">
        <div className="workspace-column">
          {playback.failure && <p className="alert" role="alert">Playback is unavailable. You can still review individual frames.</p>}
          {viewer}
          <MatchSummary media={media} analysis={activePlay} aligned={aligned} court={court} tracked={tracked}
            tracking={trackingInProgress} offline={offline} speed={replaySpeed} failed={activePlayFailed || !!analysis && !court}
            showTrail={trail} toggleTrail={() => showTrail(!trail)} clips={clips} playingClip={playlist?.index ?? null}
            play={(index, single) => { setOrigin(position); playClip(index, single); }} origin={origin}
            restore={() => { if (origin !== null) navigate(origin); setOrigin(null); }}
            jump={(timeUs, id) => {
              const found = id ? frames.findIndex(entry => entry.id === id) : -1;
              navigate(found >= 0 ? found : presentationPositionAt(frames, timeUs));
            }} />
        </div>
        <aside className="automatic-analysis-sidebar" aria-labelledby="automatic-analysis-title">
          <h2 id="automatic-analysis-title" className="sr-only">Replay analysis</h2>
          {(players || (hasImage && trackingInProgress)) && <PlayerAnalytics players={players}
            presentation scope="recording" trackingInProgress={trackingInProgress} netY={court?.netY} />}
          {analysisStatus}
        </aside>
      </div>,
      video: { ref: playback.videoRef, position: playback.presentedFrame?.position ?? null, courtOffset: playback.presentedFrame?.courtOffset },
    }} />;
}

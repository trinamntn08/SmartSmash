import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { ReviewMedia } from '../media/contracts';
import type { Point, Quad, ShotReview } from '../measurement/contracts';
import { calibrateCourt, courtCornerLabels } from '../analysis/court/court-geometry';
import type { GroundMark } from '../analysis/players/player-movement';
import { analyzeRally, rallyFrame } from '../analysis/rally/analyze-rally';
import type { RallyDraft } from '../analysis/rally/analyze-rally';
import { isRallyTimeFrame } from '../analysis/rally/stroke-metrics';
import { FrameViewer } from './FrameViewer';
import type { OverlayMark } from './FrameViewer';
import { playerLabel, RallyControls } from './RallyControls';
import type { CornerMarks, CourtCorner, RallyPlacement } from './RallyControls';
import { RallyAnalytics } from './RallyOverlays';

interface RallySession {
  readonly draft: RallyDraft;
  readonly courtFrameId: string | null;
  readonly courtMarks: CornerMarks;
}

export function createRallySession(): RallySession {
  return {
    courtFrameId: null, courtMarks: {},
    draft: {
      startFrameId: null, endFrameId: null, contactFrameIds: [], courtCorners: null,
      players: Array.from({ length: 4 }, (_, index) => ({ id: String(index + 1), name: playerLabel(index), marks: [] })),
    },
  };
}

interface RallyWorkspaceProps {
  readonly media: ReviewMedia;
  readonly reviews: readonly ShotReview[];
  readonly session: RallySession;
  readonly onChange: Dispatch<SetStateAction<RallySession>>;
  readonly position: number;
  readonly onNavigate: (position: number) => void;
}

const cornerShortLabels: Record<CourtCorner, string> = {
  'Near left': 'NL', 'Near right': 'NR', 'Far right': 'FR', 'Far left': 'FL',
};

export function RallyWorkspace({ media, reviews, session, onChange, position, onNavigate }: RallyWorkspaceProps) {
  const frameArea = useRef<HTMLDivElement>(null);
  const focusPoint = useRef(false);
  const playbackClock = useRef<{ startedAtMs: number; timeUs: number } | null>(null);
  const [readyFrame, setReadyFrame] = useState<string | null>(null);
  const [placement, setPlacement] = useState<RallyPlacement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { draft, courtFrameId, courtMarks } = session;
  const frames = media.index.frames;
  const { timeline } = media;
  const frame = frames[position];
  const positions = useMemo(() => new Map(frames.map(({ id }, index) => [id, index])), [frames]);
  const analysis = useMemo(() => analyzeRally(draft, frames, reviews, timeline), [draft, frames, reviews, timeline]);
  const playbackFrames = useMemo(() => Array.from(analysis.frames.values()).map((entry) => ({
    timeUs: entry.timeUs, position: positions.get(entry.id)!,
  })), [analysis.frames, positions]);
  const view = rallyFrame(analysis, frame.id);
  const canAnnotate = !playing && readyFrame === frame.id && isRallyTimeFrame(frame, timeline);
  const inRally = view.elapsedUs !== null;
  const courtChanged = courtCornerLabels.some((corner, index) => courtMarks[corner] !== draft.courtCorners?.[index]);
  const calibratedRallyFrame = inRally && !courtChanged && draft.courtCorners !== null;
  const canTrack = canAnnotate && calibratedRallyFrame;
  const placementLabel = !placement ? null : 'corner' in placement
    ? (isRallyTimeFrame(frame, timeline) && (courtFrameId === null || courtFrameId === frame.id) ? `${placement.corner} court corner` : null)
    : calibratedRallyFrame ? `Place ${draft.players.find(({ id }) => id === placement.playerId)?.name || 'player'} on the floor` : null;

  useEffect(() => {
    const clock = playbackClock.current;
    if (!playing || !clock || readyFrame !== frame.id) return;
    const nextIndex = playbackFrames.findIndex((entry) => entry.position > position);
    if (nextIndex < 0) {
      setPlaying(false);
      return;
    }
    const deadline = clock.startedAtMs + (playbackFrames[nextIndex].timeUs - clock.timeUs) / 1000;
    const timer = window.setTimeout(() => {
      const targetUs = clock.timeUs + (performance.now() - clock.startedAtMs) * 1000;
      let target = nextIndex;
      while (target + 1 < playbackFrames.length && playbackFrames[target + 1].timeUs <= targetUs) target++;
      onNavigate(playbackFrames[target].position);
    }, Math.max(0, deadline - performance.now()));
    return () => window.clearTimeout(timer);
  }, [playing, readyFrame, frame.id, position, onNavigate, playbackFrames]);

  useEffect(() => {
    if (!focusPoint.current || !placementLabel || !canAnnotate) return;
    frameArea.current?.querySelector<HTMLInputElement>('.point-form input')?.focus({ preventScroll: true });
    focusPoint.current = false;
  }, [placement, placementLabel, canAnnotate]);

  function patchDraft(patch: Partial<RallyDraft>) {
    onChange((previous) => ({ ...previous, draft: { ...previous.draft, ...patch } }));
  }

  function frameLabel(id: string | null): string {
    const index = id ? positions.get(id) : undefined;
    return index === undefined ? 'Unset' : `Frame ${index + 1}`;
  }

  function navigate(next: number) {
    if (next < 0 || next >= frames.length) return;
    setNotice(null);
    setPlaying(false);
    onNavigate(next);
  }

  function seek(id: string) {
    const next = positions.get(id);
    if (next !== undefined) navigate(next);
  }

  function togglePlayback() {
    if (playing) {
      setPlaying(false);
      return;
    }
    const range = analysis.range;
    if (!range) return;
    const current = analysis.frames.get(frame.id);
    const start = current && current.timeUs < range.end.timeUs ? current : range.start;
    setPlacement(null);
    setNotice(null);
    seek(start.id);
    playbackClock.current = { startedAtMs: performance.now(), timeUs: start.timeUs };
    setPlaying(true);
  }

  function setBoundary(kind: 'startFrameId' | 'endFrameId', id: string | null) {
    if (id !== null && !canAnnotate) return;
    const patch = { [kind]: id };
    const next = { ...draft, ...patch };
    if (next.startFrameId && next.endFrameId && !analyzeRally(next, frames, [], timeline).range) {
      setNotice(timeline === 'presentation'
        ? 'Choose a start before the end on the video timeline. Clear the other bound to move the rally.'
        : 'The start must precede the end within one verified timing segment. Clear the other bound to move the rally.');
      return;
    }
    patchDraft(patch);
    setNotice(null);
  }

  function changeStroke(id: string, marked: boolean) {
    if (playing || (marked && (!canAnnotate || !analysis.frames.has(id)))) return;
    const remaining = draft.contactFrameIds.filter((existing) => existing !== id);
    patchDraft({ contactFrameIds: marked ? [...remaining, id] : remaining });
    setNotice(null);
  }

  function selectPlacement(next: RallyPlacement, fromKeyboard: boolean) {
    setNotice(null);
    if ('corner' in next && courtFrameId) seek(courtFrameId);
    focusPoint.current = fromKeyboard;
    setPlacement(next);
    const viewer = frameArea.current;
    if (viewer && window.matchMedia('(max-width: 900px)').matches) viewer.scrollIntoView({ block: 'start' });
  }

  function changePlayerMark(id: string, mark: GroundMark | null) {
    if (!canAnnotate || (mark && !canTrack)) return;
    onChange((previous) => ({ ...previous, draft: {
      ...previous.draft,
      players: previous.draft.players.map((player) => {
        if (player.id !== id) return player;
        const remaining = player.marks.filter(({ frameId }) => frameId !== frame.id);
        return { ...player, marks: mark ? [...remaining, mark] : remaining };
      }),
    } }));
    setNotice(null);
  }

  function placePoint(point: Point) {
    if (!canAnnotate || !placement) return;
    if ('playerId' in placement) {
      changePlayerMark(placement.playerId, { frameId: frame.id, pointPx: point });
      return;
    }
    if (courtFrameId && courtFrameId !== frame.id) return;
    const corner = placement.corner;
    onChange((previous) => ({
      ...previous, courtFrameId: frame.id, courtMarks: { ...previous.courtMarks, [corner]: point },
    }));
    setNotice(null);
  }

  function confirmCourt() {
    const [nearLeft, nearRight, farRight, farLeft] = courtCornerLabels.map((corner) => courtMarks[corner]);
    if (!nearLeft || !nearRight || !farRight || !farLeft) return;
    const corners: Quad<Point> = [nearLeft, nearRight, farRight, farLeft];
    if (!calibrateCourt(corners)) {
      setNotice('Mark four separate court corners in perimeter order. Recheck the outer doubles lines.');
      return;
    }
    patchDraft({ courtCorners: corners });
    setPlacement(null);
    setNotice(null);
  }

  function resetCourt() {
    onChange((previous) => ({ ...previous, courtFrameId: null, courtMarks: {}, draft: { ...previous.draft, courtCorners: null } }));
    setPlacement(null);
    setNotice(null);
  }

  function changePlayerName(id: string, name: string) {
    onChange((previous) => ({ ...previous, draft: {
      ...previous.draft, players: previous.draft.players.map((player) => player.id === id ? { ...player, name } : player),
    } }));
  }

  const corners: OverlayMark[] = frame.id === courtFrameId ? courtCornerLabels.flatMap((corner) => {
    const point = courtMarks[corner];
    return point ? [{ point, label: cornerShortLabels[corner], kind: 'target' as const }] : [];
  }) : [];

  return <div className="workspace-grid rally-workspace">
    <div className="workspace-column" ref={frameArea}>
      <div className="rally-playback actions" aria-label="Rally playback" role="group">
        <button className="primary" type="button" disabled={!analysis.range} onClick={togglePlayback}>
          {playing ? 'Pause rally' : 'Play rally'}
        </button>
        {analysis.range && <>
          <button type="button" onClick={() => seek(analysis.range!.start.id)}>Go to rally start</button>
          <button type="button" onClick={() => seek(analysis.range!.end.id)}>Go to rally end</button>
        </>}
        {placement && <button type="button" onClick={() => setPlacement(null)}>Done marking</button>}
      </div>
      <FrameViewer media={media} position={position} frame={frame} onNavigate={navigate} placement={placementLabel}
        marks={corners} onPlace={placePoint} onFrameReady={setReadyFrame} playback={playing} onPlaybackChange={setPlaying}
        showNavigation reviewedCount={0} resultSpeedKmh={null} rally={view} />
      <RallyAnalytics view={view} presentation={timeline === 'presentation'} />
    </div>
    <RallyControls draft={draft} courtMarks={courtMarks} courtFrameId={courtFrameId} frame={frame} frameLabel={frameLabel}
      contacts={analysis.contacts} placement={placement} notice={notice} playing={playing} canAnnotate={canAnnotate}
      inRally={inRally} presentation={timeline === 'presentation'}
      onBoundary={setBoundary} onSeek={seek} onStroke={changeStroke}
      onCourtCorner={(corner, fromKeyboard) => selectPlacement({ corner }, fromKeyboard)} onConfirmCourt={confirmCourt} onResetCourt={resetCourt}
      onPlayerName={changePlayerName} onPlayerSelect={(playerId, fromKeyboard) => selectPlacement({ playerId }, fromKeyboard)}
      onPlayerMark={(id, action) => changePlayerMark(id, action === 'remove' ? null : { frameId: frame.id, pointPx: null })} />
  </div>;
}

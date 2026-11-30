import { useId } from 'react';
import type { CSSProperties } from 'react';
import type { Point } from '../measurement/contracts';
import { courtMidpointY, doublesCourt } from '../analysis/court/court-geometry';
import type { AutomaticCourtResult } from '../analysis/court/detect-court';
import type { RallyPlayerView } from '../analysis/players/player-movement';
import type { ActivePlayClock } from '../analysis/rally/active-play';
import type { RallyFrameView } from '../analysis/rally/analyze-rally';
import type { ReplaySpeedView, ShotCountView } from '../analysis/rally/replay-measurements';
import { RallyMetrics } from './RallyPreview';

export const rallyPlayerColors = ['#ff786a', '#59d6f3', '#ffce68', '#c58af9'] as const;
type PlayerScope = 'rally' | 'recording';

export function DetectedCourtOverlay({ court, offset, width, height }: {
  readonly court: Extract<AutomaticCourtResult, { status: 'detected' }>;
  readonly offset?: Point;
  readonly width: number;
  readonly height: number;
}) {
  const points = (positions: readonly Point[]) => positions.map(({ x, y }) => `${x},${y}`).join(' ');
  const outline = points(court.corners);
  const lines = court.lines.map(([from, to]) => `M${from.x} ${from.y} L${to.x} ${to.y}`).join(' ');
  const net = court.net && points(court.net);

  return <svg className="automatic-court-overlay" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"
    role="img" aria-label={net ? 'Detected badminton court and net' : 'Detected badminton court'}>
    <g transform={offset && `translate(${offset.x} ${offset.y})`}>
      <path className="court-line-shadow" d={lines} vectorEffect="non-scaling-stroke" />
      <polygon className="court-line-shadow" points={outline} vectorEffect="non-scaling-stroke" />
      <path className="court-interior-lines" d={lines} vectorEffect="non-scaling-stroke" />
      <polygon className="court-boundary" points={outline} vectorEffect="non-scaling-stroke" />
      {net && <>
        <polyline className="court-line-shadow" points={net} vectorEffect="non-scaling-stroke" />
        <polyline className="court-net" points={net} vectorEffect="non-scaling-stroke" />
      </>}
    </g>
  </svg>;
}

export function rallyPlayerStyle(index: number): CSSProperties {
  return { '--player-color': rallyPlayerColors[index % rallyPlayerColors.length] } as CSSProperties;
}

function playerStyle(scope: PlayerScope, id: string, index: number): CSSProperties {
  // Automatic tracks use numbered IDs that stay fixed as supported tracks appear or disappear.
  return rallyPlayerStyle(scope === 'recording' ? Number(id) - 1 : index);
}

function elapsedTime(microseconds: number): string {
  const tenths = Math.floor(microseconds / 100_000);
  const minutes = Math.floor(tenths / 600).toString().padStart(2, '0');
  const seconds = Math.floor(tenths / 10 % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}.${tenths % 10}`;
}

export interface AutomaticReplayStats {
  readonly clock: ActivePlayClock;
  readonly shots: ShotCountView;
  readonly speed: ReplaySpeedView;
}

function activePlayMetric(clock: ActivePlayClock) {
  if (clock.status === 'analyzing') return { value: 'Analyzing…', note: 'Rally analysis has yet to reach this frame.' };
  if (clock.status === 'unavailable') return { value: 'Unavailable', note: clock.reason };
  const elapsed = elapsedTime(Math.round(clock.seconds * 1_000_000));
  return clock.status === 'uncertain'
    ? { value: `~${elapsed}`, note: 'This estimate counts supported play. Gaps may contain additional play.' }
    : { value: elapsed, note: 'Elapsed time counts detected active play.' };
}

function shotCountMetric(shots: ShotCountView) {
  switch (shots.status) {
    case 'analyzing':
      return { value: 'Analyzing…', note: 'Shot analysis has yet to reach this frame.' };
    case 'unavailable':
      return { value: 'Unavailable', note: shots.reason };
    case 'partial':
      return { value: shots.count, unit: 'partial', note: 'This shot count covers supported contacts. Gaps may contain more.' };
    case 'confirmed':
      return { value: shots.count };
  }
}

function smashSpeedMetric(speed: ReplaySpeedView) {
  switch (speed.status) {
    case 'analyzing':
      return { value: 'Analyzing…', note: 'Checking the evidence for smash speed.' };
    case 'unavailable':
      return { value: 'Unavailable', note: speed.reason };
    case 'measured':
      return { value: Math.round(speed.kmh), unit: 'km/h', note: 'Average speed from 15 to 45 ms after contact.' };
    case 'idle':
      return { value: '—' };
  }
}

export function AutomaticReplayMetrics({ view, frameFailed }: {
  readonly view: AutomaticReplayStats | null;
  readonly frameFailed: boolean;
}) {
  const descriptionId = useId();
  const missing = { value: frameFailed ? 'Unavailable' : '—' };
  const clock = view ? activePlayMetric(view.clock) : {
    ...missing,
    value: frameFailed ? 'Unavailable' : 'Seeking…',
    note: frameFailed ? 'The requested frame could not be decoded.' : 'Replay stats update when the requested frame is ready.',
  };
  const shots = view ? shotCountMetric(view.shots) : { ...missing, note: undefined };
  const speed = view ? smashSpeedMetric(view.speed) : { ...missing, note: undefined };
  const description = [clock.note, shots.note, speed.note].filter(Boolean).join(' ');

  return <>
    <RallyMetrics label="Replay stats" descriptionId={descriptionId} metrics={[
      { label: 'Elapsed time', ...clock },
      { label: 'Shots played', ...shots },
      { label: 'Average smash speed', ...speed },
    ]} />
    <p className="replay-stats-note" id={descriptionId}>{description}</p>
  </>;
}

export function RallyFrameMetrics({ view, videoTimeUs }: {
  readonly view: RallyFrameView;
  readonly videoTimeUs?: number;
}) {
  const rallyTime = { label: 'Rally time', value: view.elapsedUs === null ? '—' : elapsedTime(view.elapsedUs) };
  const strokes = { label: 'Strokes', value: view.strokeCount ?? '—' };
  return <RallyMetrics label="Rally metrics" metrics={videoTimeUs !== undefined ? [
    { label: 'Video time', value: elapsedTime(videoTimeUs) }, rallyTime, strokes,
  ] : [
    rallyTime, strokes,
    { label: 'Shuttle speed', value: view.speedKmh === null ? '—' : Math.round(view.speedKmh),
      unit: view.speedKmh === null ? undefined : 'km/h' },
  ]} />;
}

export function RallyPlayerMarkers({ players, width, height, scope }: {
  readonly players: readonly RallyPlayerView[];
  readonly width: number;
  readonly height: number;
  readonly scope: PlayerScope;
}) {
  const positionAt = ({ x, y }: Point) => ({ left: `${x / width * 100}%`, top: `${y / height * 100}%` });
  return <div className="player-overlay rally-player-overlay" aria-hidden="true">
    {players.map(({ id, name, pointPx, headPx }, index) => {
      if (!pointPx) return null;
      const labelPoint = scope === 'recording' ? headPx : pointPx;
      return <div key={id} className="rally-player-pin" style={playerStyle(scope, id, index)}>
        <span className="player-ring" style={positionAt(pointPx)} />
        {labelPoint && <span className="player-tag" style={positionAt(labelPoint)}>{name}</span>}
      </div>;
    })}
  </div>;
}

function mapPoint(point: Point) {
  return { x: point.y, y: doublesCourt.widthM - point.x };
}

function CourtMap({ players, scope, netY = courtMidpointY }: {
  readonly players: readonly RallyPlayerView[];
  readonly scope: PlayerScope;
  readonly netY?: number;
}) {
  const { widthM, lengthM } = doublesCourt;
  const serviceNear = courtMidpointY - 1.98;
  const serviceFar = courtMidpointY + 1.98;
  const current = players.filter(({ pointM }) => pointM !== null).map(({ name }) => name);
  const outline = `M0 0 H${lengthM} V${widthM} H0 Z`;
  const serviceLines = [0.76, serviceNear, serviceFar, lengthM - 0.76].map((x) => `M${x} 0 V${widthM}`).join(' ');
  const serviceCentres = `M0 ${widthM / 2} H${serviceNear} M${serviceFar} ${widthM / 2} H${lengthM}`;
  const singlesLines = `M0 .46 H${lengthM} M0 ${widthM - 0.46} H${lengthM}`;

  return <section className="rally-map broadcast-panel" aria-labelledby="rally-map-title">
    <h3 id="rally-map-title">Court map</h3>
    <svg viewBox={`-1 -1 ${lengthM + 2} ${widthM + 2}`} role="img"
      aria-label={current.length ? `Top-down court. Positions shown for ${current.join(', ')}.` : 'Top-down court. No current player positions.'}>
      <path className="rally-court-surface" d={outline} />
      <path className="rally-court-lines" d={`${outline} ${serviceLines} ${serviceCentres} ${singlesLines}`} />
      <path className="rally-court-net" d={`M${netY} -.3 V${widthM + 0.3}`} />
      {players.map(({ id, pointM, trailM }, index) => {
        const point = pointM && mapPoint(pointM);
        return <g key={id} style={playerStyle(scope, id, index)}>
          {trailM.map((segment, segmentIndex) => <polyline className="rally-court-trail" key={segmentIndex}
            points={segment.map(mapPoint).map(({ x, y }) => `${x},${y}`).join(' ')} />)}
          {point && <circle className="rally-court-dot" cx={point.x} cy={point.y} r=".19" />}
        </g>;
      })}
    </svg>
  </section>;
}

export function RallyAnalytics({ view, presentation }: { readonly view: RallyFrameView; readonly presentation: boolean }) {
  return <PlayerAnalytics players={view.players} presentation={presentation} scope="rally" />;
}

export function PlayerAnalytics({ players, presentation, scope, trackingInProgress = false, netY }: {
  readonly players: readonly RallyPlayerView[] | undefined;
  readonly presentation: boolean;
  readonly scope: PlayerScope;
  readonly trackingInProgress?: boolean;
  readonly netY?: number;
}) {
  const greatestDistance = Math.max(0, ...(players ?? []).map(({ distanceM }) => distanceM ?? 0));
  return <div className="rally-analytics">
    <section className="rally-distances broadcast-panel" aria-labelledby="rally-distance-title">
      <h3 id="rally-distance-title">{scope === 'recording' ? 'Estimated player distances' : 'Player distances'}</h3>
      {players ? <>
        <ul>
          {players.map(({ id, name, distanceM, coverage }, index) => <li key={id} style={playerStyle(scope, id, index)}>
            <span className="movement-name">{name}</span>
            <span className="movement-track" aria-hidden="true">
              <span style={{ width: greatestDistance > 0 ? `${(distanceM ?? 0) / greatestDistance * 100}%` : 0 }} />
            </span>
            <span className="movement-distance">{distanceM === null ? '—' : `${distanceM.toFixed(1)} m`}</span>
            <small>{coverage === null ? (presentation ? 'No video-time coverage yet' : 'No coverage yet') :
              `${Math.round(coverage * 100)}% ${presentation ? 'video-time coverage' : 'tracked'}`}</small>
          </li>)}
        </ul>
        <p>{trackingInProgress && 'Tracking in progress. '}{scope === 'recording'
          ? 'Distances and coverage reflect near-side movement tracked up to the current frame.'
          : 'Distances estimate movement during tracked portions of the rally.'}</p>
      </> : <p>Distance estimates will appear when tracking reaches this frame.</p>}
    </section>
    {players && <CourtMap players={players} scope={scope} netY={netY} />}
  </div>;
}

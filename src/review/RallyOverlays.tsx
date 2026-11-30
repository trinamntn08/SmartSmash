import { useId } from 'react';
import type { CSSProperties } from 'react';
import type { Point } from '../measurement/contracts';
import type { ActivePlayClock } from '../rally/active-play';
import { doublesCourt } from '../rally/analysis';
import type { RallyFrameView, RallyPlayerView } from '../rally/analysis';
import { RallyMetrics } from './RallyPreview';

export const rallyPlayerColors = ['#ff786a', '#59d6f3', '#ffce68', '#c58af9'] as const;
type PlayerScope = 'rally' | 'recording';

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

export function AutomaticReplayMetrics({ clock, frameFailed }: {
  readonly clock: ActivePlayClock | null;
  readonly frameFailed: boolean;
}) {
  const descriptionId = useId();
  let elapsed = 'Seeking…';
  let timingNote = 'Elapsed time counts detected active play.';
  if (clock?.status === 'estimated' || clock?.status === 'uncertain') {
    elapsed = elapsedTime(Math.round(clock.seconds * 1_000_000));
    if (clock.status === 'uncertain') {
      elapsed = `~${elapsed}`;
      timingNote = 'This estimate counts supported play. Gaps may contain additional play.';
    }
  } else if (clock?.status === 'analyzing') {
    elapsed = 'Analyzing…';
    timingNote = 'Rally analysis has yet to reach this frame.';
  } else if (clock?.status === 'unavailable' || frameFailed) {
    elapsed = 'Unavailable';
    timingNote = clock?.status === 'unavailable' ? clock.reason : 'The requested frame could not be decoded.';
  }
  return <>
    <RallyMetrics label="Replay stats" descriptionId={descriptionId} metrics={[
      { label: 'Elapsed time', value: elapsed },
      { label: 'Shots played', value: 'Unavailable' },
      { label: 'Shuttle speed', value: 'Unavailable' },
    ]} />
    <p className="replay-stats-note" id={descriptionId}>
      {timingNote} Automatic shot counting is still in development. SmartSmash cannot yet verify capture timing and flight geometry for shuttle speed.
    </p>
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
  return <div className="player-overlay rally-player-overlay" aria-hidden="true">
    {players.map(({ id, name, pointPx }, index) => pointPx && <div key={id} className="rally-player-pin" style={{
      ...playerStyle(scope, id, index), left: `${pointPx.x / width * 100}%`, top: `${pointPx.y / height * 100}%`,
    }}>
      <span className="player-ring" />
      <span className="player-tag">{name}</span>
    </div>)}
  </div>;
}

function mapPoint(point: Point) {
  return { x: point.y, y: doublesCourt.widthM - point.x };
}

function CourtMap({ players, scope }: { readonly players: readonly RallyPlayerView[]; readonly scope: PlayerScope }) {
  const { widthM, lengthM } = doublesCourt;
  const half = lengthM / 2;
  const serviceNear = half - 1.98;
  const serviceFar = half + 1.98;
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
      <path className="rally-court-net" d={`M${half} -.3 V${widthM + 0.3}`} />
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

export function PlayerAnalytics({ players, presentation, scope, trackingInProgress = false }: {
  readonly players: readonly RallyPlayerView[] | undefined;
  readonly presentation: boolean;
  readonly scope: PlayerScope;
  readonly trackingInProgress?: boolean;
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
    {players && <CourtMap players={players} scope={scope} />}
  </div>;
}

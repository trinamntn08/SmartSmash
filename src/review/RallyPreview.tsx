import type { CSSProperties } from 'react';
import courtPreview from '../assets/court-preview.webp';

interface RallyMetric {
  readonly label: string;
  readonly value: string | number;
  readonly unit?: string;
}

export function RallyMetrics({ metrics, label, descriptionId }: {
  readonly metrics: readonly RallyMetric[];
  readonly label?: string;
  readonly descriptionId?: string;
}) {
  return <dl className="rally-metrics broadcast-panel" aria-label={label} aria-describedby={descriptionId}
    role={label ? 'region' : undefined}>
    {metrics.map(({ label, value, unit }) => <div key={label}>
      <dt>{label}</dt>
      <dd>{value}{unit && <> <span>{unit}</span></>}</dd>
    </div>)}
  </dl>;
}

const players = [
  { name: 'An', color: '#ff786a', head: [48.9, 46], feet: [47.7, 74], ring: 11.2, map: [34, 30], trailAngle: -25, metres: 43.5 },
  { name: 'Linh', color: '#59d6f3', head: [38.6, 36], feet: [36.4, 84.9], ring: 16.5, map: [18, 73], trailAngle: 175, metres: 44.4 },
  { name: 'Minh', color: '#ffce68', head: [75.4, 49.7], feet: [74.6, 66.5], ring: 6.2, map: [77, 68], trailAngle: -16, metres: 50.9 },
  { name: 'Phúc', color: '#c58af9', head: [62.6, 49.7], feet: [65.3, 65.4], ring: 8.7, map: [67, 29], trailAngle: -116, metres: 55.6 },
] as const;

export function RallyPreview() {
  return <section className="rally-preview panel" aria-labelledby="preview-title">
    <div className="preview-toolbar">
      <h3 id="preview-title">Rally preview</h3>
      <span>Sample data</span>
    </div>
    <div className="preview-stage">
      <div className="preview-image">
        <img src={courtPreview} width={1672} height={941} alt="Four badminton players on an indoor doubles court" />
        <RallyMetrics metrics={[
          { label: 'Elapsed time', value: '00:42.5' },
          { label: 'Shots played', value: 66 },
          { label: 'Shuttle speed', value: 163, unit: 'km/h' },
        ]} />
        <div className="player-overlay" aria-hidden="true">
          {players.map(({ name, color, head, feet, ring }) => <div key={name} style={{ '--player-color': color } as CSSProperties}>
            <span className="player-tag" style={{ left: `${head[0]}%`, top: `${head[1]}%` }}>{name}</span>
            <span className="player-ring" style={{ left: `${feet[0]}%`, top: `${feet[1]}%`, width: `${ring}%` }} />
          </div>)}
        </div>
      </div>
      <div className="preview-analytics">
        <section className="movement-panel broadcast-panel" aria-labelledby="movement-title">
          <h4 id="movement-title">Distance covered</h4>
          <ul>
            {players.map(({ name, color, metres }) => <li key={name} style={{ '--player-color': color } as CSSProperties}>
              <span className="movement-name">{name}</span>
              <span className="movement-track" aria-hidden="true"><span style={{ width: `${metres / 60 * 100}%` }} /></span>
              <span className="movement-distance">{metres.toFixed(1)} m</span>
            </li>)}
          </ul>
        </section>
        <section className="minimap-panel broadcast-panel" aria-labelledby="minimap-title">
          <h4 id="minimap-title">Court map</h4>
          <div className="map-court" role="img" aria-label="An and Linh on the left side of the court, Minh and Phúc on the right">
            <span className="map-half" /><span className="map-half" />
            {players.map(({ name, color, map, trailAngle }) => <span className="map-player" key={name} style={{
              '--player-color': color, '--trail-angle': `${trailAngle}deg`, left: `${map[0]}%`, top: `${map[1]}%`,
            } as CSSProperties} />)}
          </div>
        </section>
      </div>
    </div>
  </section>;
}

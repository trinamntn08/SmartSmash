import { useMemo } from 'react';
import type { Point, ShuttleTrackSample } from '../analysis/badminton';

type TrajectoryRow = Pick<ShuttleTrackSample, 'frameId' | 'timeUs' | 'point'> & Partial<ShuttleTrackSample>;

/** Look up only observations attached to the exact frame being presented. */
export function useTrajectory(rows?: readonly TrajectoryRow[]) {
  const index = useMemo(() => new Map(rows?.map((row, i) => [row.frameId, i])), [rows]);
  return (frameId: string) => {
    const end = index.get(frameId);
    if (!rows || end === undefined) return;
    const row = rows[end];
    const path: Point[] = [];
    for (let i = end; i >= 0; i--) {
      const current = rows[i];
      if (!current.point || current.segment !== row.segment || row.timeUs - current.timeUs > 320_000) break;
      if (i < end && (rows[i + 1].cutBefore || rows[i + 1].timeUs - current.timeUs > 112_000)) break;
      path.push(current.point);
    }
    return { row, path };
  };
}

function points(path: readonly Point[]) {
  return path.map(({ x, y }) => `${x},${y}`).join(' ');
}

export function FlightOverlay({ observed, model, contact, width, height, marker }: {
  observed?: ReturnType<ReturnType<typeof useTrajectory>>;
  model?: ReturnType<ReturnType<typeof useTrajectory>>;
  contact?: boolean;
  marker?: boolean;
  width: number;
  height: number;
}) {
  const { point, predicted, filtered } = observed?.row ?? {};
  const viewBox = `0 0 ${width} ${height}`;
  const size = Math.max(5, width / 100);
  return <>
    {marker && point && <svg className="flow-shuttle-overlay" role="img" aria-label="Observed shuttle" viewBox={viewBox}>
      <circle className="flow-shuttle-track" cx={point.x} cy={point.y} r={size} vectorEffect="non-scaling-stroke" />
    </svg>}
    {observed && observed.path.length > 1 && <svg className="flow-shuttle-overlay" role="img"
      aria-label="Observed shuttle trail" viewBox={viewBox}>
      <polyline stroke="#86f3e3" strokeWidth="2" points={points(observed.path)} vectorEffect="non-scaling-stroke" />
    </svg>}
    {model && model.path.length > 1 && <svg className="flow-shuttle-overlay" role="img"
      aria-label="Modeled flight" viewBox={viewBox}>
      <polyline stroke="#ffca64" strokeWidth="2" strokeDasharray="5 4" points={points(model.path)} vectorEffect="non-scaling-stroke" />
    </svg>}
    {predicted && <svg className="flow-shuttle-overlay" role="img" aria-label="Predicted position" viewBox={viewBox}>
      <rect x={predicted.x - size} y={predicted.y - size} width={size * 2} height={size * 2} strokeDasharray="3 2"
        stroke="#f8aee8" vectorEffect="non-scaling-stroke" />
    </svg>}
    {filtered && <svg className="flow-shuttle-overlay" role="img" aria-label="Filtered position" viewBox={viewBox}>
      <circle cx={filtered.x} cy={filtered.y} r={size / 3} fill="#bde3ff" stroke="none" />
    </svg>}
    {contact && point && <svg className="flow-shuttle-overlay" role="img" aria-label="Racket contact" viewBox={viewBox}>
      <circle stroke="#ffc96b" strokeWidth="3" cx={point.x} cy={point.y} r={size * 2} vectorEffect="non-scaling-stroke" />
    </svg>}
  </>;
}

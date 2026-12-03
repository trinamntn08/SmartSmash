import type { FlowNet, PlayerDetectionSample, ShuttleCandidateSample, ShuttleTrackSample } from '../analysis/badminton';
import type { Point } from '../measurement/contracts';

export function DetectionOverlay({ sample, width, height }: {
  readonly sample: PlayerDetectionSample;
  readonly width: number;
  readonly height: number;
}) {
  return <svg className="flow-box-overlay" role="img" aria-label={`${sample.boxes.length} ${sample.boxes.length === 1 ? 'person box' : 'person boxes'}`}
    data-frame-id={sample.frameId} viewBox={`0 0 ${width} ${height}`}>
    {sample.boxes.map(({ x, y, width: boxWidth, height: boxHeight, score, eligible }, index) =>
      <rect key={index} className={eligible ? undefined : 'flow-box-excluded'}
        x={x} y={y} width={boxWidth} height={boxHeight} vectorEffect="non-scaling-stroke">
        <title>{Math.round(score * 100)}% confidence{eligible ? '' : ', excluded from tracking'}</title>
      </rect>)}
  </svg>;
}

export function NetOverlay({ net, offset, width, height }: {
  readonly net: FlowNet;
  readonly offset: Point | null | undefined;
  readonly width: number;
  readonly height: number;
}) {
  const points = net.points.map(({ x, y }) => `${x + (offset?.x ?? 0)},${y + (offset?.y ?? 0)}`).join(' ');
  return <svg className="flow-net-overlay" role="img" viewBox={`0 0 ${width} ${height}`}
    aria-label={net.kind === 'observed' ? 'Observed net' : 'Estimated net'}>
    <polyline className={net.kind === 'estimated' ? 'flow-net-estimated' : undefined}
      points={points} vectorEffect="non-scaling-stroke" />
  </svg>;
}

export function ShuttleOverlay({ candidates, track, width, height }: {
  readonly candidates: ShuttleCandidateSample | undefined;
  readonly track: ShuttleTrackSample | undefined;
  readonly width: number;
  readonly height: number;
}) {
  const point = track?.point;
  const rows = candidates?.candidates ?? [];
  if (!rows.length && !point) return null;
  return <svg className="flow-shuttle-overlay" role="img" viewBox={`0 0 ${width} ${height}`}
    data-frame-id={track?.frameId ?? candidates?.frameId}
    aria-label={`${rows.length} shuttle ${rows.length === 1 ? 'candidate' : 'candidates'}${point ? ' and tracked shuttle' : ''}`}>
    {rows.map(({ point: candidate, strength }, index) => <circle key={index} cx={candidate.x} cy={candidate.y} r={5}
      vectorEffect="non-scaling-stroke"><title>Candidate score {strength.toFixed(2)}</title></circle>)}
    {point && <circle className="flow-shuttle-track" cx={point.x} cy={point.y} r={8} vectorEffect="non-scaling-stroke" />}
  </svg>;
}

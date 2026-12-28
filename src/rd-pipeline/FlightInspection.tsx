import { useLayoutEffect, useMemo, useRef } from 'react';
import type { FlowPortValues, FlowRun, Point, ShuttleTrackSample } from '../analysis/badminton';
import type { FlightAnalysis, FlightEstimate } from '../analysis/badminton/flight';
import type { IndexedFrame } from '../measurement/contracts';
import { saveFlowJson } from '../review/save-json';
import { videoSeconds } from './frame-note';
import { algorithmLabel } from './step-labels';
import { reportLabels, timeLabel } from './run-labels';

const coordinates = ({ x, y }: Point) => `${x.toFixed(1)}, ${y.toFixed(1)}`;
const px = (value: number) => `${value.toFixed(2)} px`;
const seconds = (us: number) => `${videoSeconds(us)} s`;

function ShuttleCrop({ image, point, width, height, frame, observed }: {
  image: HTMLCanvasElement | HTMLVideoElement;
  point: Point;
  width: number;
  height: number;
  frame: IndexedFrame;
  observed: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = false;
    const w = image instanceof HTMLVideoElement ? image.videoWidth : image.width;
    const h = image instanceof HTMLVideoElement ? image.videoHeight : image.height;
    if (w && h) context.drawImage(image, (point.x - 32) * w / width, (point.y - 20) * h / height,
      64 * w / width, 40 * h / height, 0, 0, canvas.width, canvas.height);
  }, [frame, image, point, width, height]);
  return <div className="flight-crop">
    <canvas ref={ref} width={256} height={160} role="img" aria-label={observed ? 'Magnified shuttle' : 'Magnified candidate'} />
  </div>;
}

function comparison(run: FlowRun) {
  return run.graph.nodes.flatMap(({ id, contract, algorithm, params }) => {
    if (!['shuttle.detect', 'shuttle.refine', 'shuttle.track', 'flight.fit', 'shot.classify', 'contact.detect'].includes(contract.id)) return [];
    const report = run.nodes.find(item => item.id === id);
    const artifact = run.artifacts?.find(item => item.nodeId === id);
    let metric: string | undefined;
    let coverage: Record<string, number> | undefined;
    let fits: Pick<FlightEstimate, 'startUs' | 'endUs' | 'observedCount' | 'residualPx' | 'reason'>[] | undefined;
    if (artifact?.outcome.status === 'ok') {
      const value = artifact.outcome.value;
      switch (artifact.schema) {
        case 'shuttle-candidates@1': {
          const rows = value as FlowPortValues['shuttle-candidates@1'];
          const detected = rows.filter(row => row.candidates.length).length;
          coverage = { samples: rows.length, detected, missing: rows.length - detected };
          metric = `${detected}/${rows.length} detected`;
          break;
        }
        case 'shuttle-tracks@1': {
          const rows = value as FlowPortValues['shuttle-tracks@1'];
          const observed = rows.filter(row => row.point).length;
          const predictedOnly = rows.filter(row => !row.point && row.predicted).length;
          coverage = { samples: rows.length, observed, predictedOnly, missing: rows.length - observed,
            cuts: rows.filter(row => row.cutBefore).length, misaligned: rows.filter(row => !row.offset).length };
          metric = `${observed}/${rows.length} observed`;
          break;
        }
        case 'flight-estimates@1': {
          const rows = (value as FlightAnalysis).flights;
          const fitted = rows.filter(row => !row.reason).length;
          coverage = { flights: rows.length, fitted, rejected: rows.length - fitted };
          fits = rows.map(({ startUs, endUs, observedCount, residualPx, reason }) =>
            ({ startUs, endUs, observedCount, residualPx, reason }));
          metric = `${fitted}/${rows.length} fitted`;
          break;
        }
        case 'contact-events@1': {
          coverage = { contacts: (value as FlowPortValues['contact-events@1']).length };
          metric = `${coverage.contacts} contacts`;
          break;
        }
        case 'shot-classes@1': {
          const shots = value as FlowPortValues['shot-classes@1'];
          coverage = { total: shots.length, classified: shots.filter(shot => shot.kind !== 'unknown').length };
          metric = `${coverage.classified}/${shots.length} classified`;
          break;
        }
      }
    }
    return [{ id, contract, algorithm, params, metric, coverage, fits, status: report?.status, reason: report?.reason,
      timingMs: report?.timingMs, inputKeys: report?.inputKeys }];
  });
}

function ModelSummary({ model, frame }: { model: FlightAnalysis; frame: IndexedFrame | null }) {
  const { camera } = model;
  const flight = frame && model.flights.find(row => frame.presentationUs >= row.startUs && frame.presentationUs <= row.endUs);
  const sample = flight?.samples.find(row => row.frameId === frame?.id);
  return <section>
    <h4>Flight fit</h4>
    <p>Research only · Video time, unverified speed</p>
    <dl>
      <dt>Camera residual</dt><dd>{px(camera.residualPx)}</dd>
      <dt>Focal length</dt><dd>{px(camera.focalPx)}</dd>
      <dt>Net check</dt><dd>{camera.netChecked ? 'Used' : 'Unavailable'}</dd>
    </dl>
    {flight ? <>
      <p>{seconds(flight.startUs)} – {seconds(flight.endUs)} · {flight.observedCount} observations</p>
      {flight.reason ? <p className="pipeline-evidence-note">{flight.reason}</p> : <>
        <dl>
          {flight.residualPx !== null && <><dt>Fit RMS</dt><dd>{px(flight.residualPx)}</dd></>}
          <dt>Converged starts</dt><dd>{flight.convergedStarts}</dd>
          {flight.angleDeg !== null && <><dt>Attack angle</dt><dd>{flight.angleDeg.toFixed(1)}°</dd></>}
          {flight.crossingUs !== null && <><dt>Net crossing</dt><dd>{seconds(flight.crossingUs)}</dd></>}
          {flight.clearanceM !== null && <><dt>Clearance</dt><dd>{flight.clearanceM.toFixed(2)} m</dd></>}
          {flight.landingM && <><dt>Projected landing</dt><dd>{coordinates(flight.landingM)} m</dd></>}
          {flight.dragSensitivityKmh !== null && <><dt>Drag sensitivity</dt><dd>{flight.dragSensitivityKmh.toFixed(1)} km/h</dd></>}
          {sample && <>
            <dt>Height</dt><dd>{sample.heightM.toFixed(2)} m</dd>
            <dt>Frame residual</dt><dd>{px(sample.residualPx)}</dd>
            <dt>Model speed</dt><dd>{sample.speedKmh.toFixed(1)} km/h</dd>
          </>}
        </dl>
        <SpeedPlot flight={flight} timeUs={frame!.presentationUs} />
        {!!flight.alternateSpeedsKmh.length && <details><summary>Alternate launch speeds</summary>
          <p>{flight.alternateSpeedsKmh.map(speed => speed.toFixed(1)).join(', ')} km/h</p></details>}
      </>}
    </> : <p>Select an observed flight to see its fit.</p>}
  </section>;
}

function SpeedPlot({ flight, timeUs }: { flight: FlightEstimate; timeUs: number }) {
  const { startUs, endUs, samples } = flight;
  const highest = Math.max(...samples.map(s => s.speedKmh));
  if (!highest || endUs <= startUs) return null;
  const x = (t: number) => 4 + 232 * (t - startUs) / (endUs - startUs);
  return <figure className="flight-speed">
    <figcaption>Modeled speed · 0–{Math.ceil(highest)} km/h</figcaption>
    <svg role="img" aria-label={`Modeled speed from ${samples[0].speedKmh.toFixed(1)} to ${samples.at(-1)!.speedKmh.toFixed(1)} km/h`}
      viewBox="0 0 240 65">
      <line x1={x(timeUs)} x2={x(timeUs)} y1="0" y2="65" stroke="currentColor" />
      <polyline stroke="#ffca64" fill="none" strokeWidth="2"
        points={samples.map(s => `${x(s.timeUs)},${61 - s.speedKmh / Math.ceil(highest) * 57}`).join(' ')} />
    </svg>
    <div><span>{seconds(startUs)}</span><span>{seconds(endUs)}</span></div>
  </figure>;
}

export function FlightInspection({ run, node, frame, image, width, height, candidate, track, tracks, model,
  contacts, shots, navigate, showTrajectory, setShowTrajectory }: {
  run: FlowRun;
  node: string;
  frame: IndexedFrame | null;
  image: HTMLCanvasElement | HTMLVideoElement | null;
  width: number;
  height: number;
  candidate?: FlowPortValues['shuttle-candidates@1'][number];
  track?: ShuttleTrackSample;
  tracks?: readonly ShuttleTrackSample[];
  model?: FlightAnalysis;
  contacts?: FlowPortValues['contact-events@1'];
  shots?: FlowPortValues['shot-classes@1'];
  navigate: (id: string) => void;
  showTrajectory: boolean;
  setShowTrajectory: (value: boolean) => void;
}) {
  const rows = useMemo(() => comparison(run), [run]);
  const observations = useMemo(() => tracks?.filter(row => row.point), [tracks]);
  const point = track?.point ?? candidate?.candidates[0]?.point;
  const event = contacts?.find(contact => contact.frameId === frame?.id);
  const shot = shots?.find(item => item.frameId === frame?.id);
  const events = shots ?? contacts;
  const current = rows.find(row => row.id === node);
  const frames = events?.length ? events : observations;
  const previous = frame && frames?.findLast(row => row.timeUs < frame.presentationUs);
  const next = frame && frames?.find(row => row.timeUs > frame.presentationUs);
  const kind = events?.length ? 'event' : 'observation';
  return <div className="flight-inspection">
    <section>
      <h3>Shuttle evidence</h3>
      {current?.reason && <p className="pipeline-evidence-note">{current.reason}</p>}
      {current && <p>{algorithmLabel(current.algorithm.id)} · {current.metric ?? (current.status && reportLabels[current.status])}</p>}
      {current?.coverage?.observed !== undefined && <p>{current.coverage.missing} missing observations
        {' · '}{current.coverage.predictedOnly} predictions without observations · {current.coverage.cuts} cuts</p>}
      <label className="flight-check"><input type="checkbox" checked={showTrajectory}
        onChange={event => setShowTrajectory(event.target.checked)} />Show trajectory</label>
      <p>Solid trail shows observations. Dashed gold shows the fit. A square marks a prediction and a blue dot the filtered position.</p>
      {!!frames?.length && <div className="pipeline-sample-actions">
        <button type="button" disabled={!previous} onClick={() => previous && navigate(previous.frameId)}>Previous {kind}</button>
        <button type="button" disabled={!next} onClick={() => next && navigate(next.frameId)}>Next {kind}</button>
      </div>}
      {model?.flights.length ? <label className="pipeline-field">Flight
        <select value={model.flights.find(row => frame && frame.presentationUs >= row.startUs && frame.presentationUs <= row.endUs)?.frameId ?? ''}
          onChange={event => navigate(event.target.value)}>
          <option value="" disabled>Choose flight</option>
          {model.flights.map(row => <option key={row.frameId} value={row.frameId}>{seconds(row.startUs)} · {row.reason ? 'Rejected' : 'Fitted'}</option>)}
        </select>
      </label> : null}
      {events?.length ? <label className="pipeline-field">Shot or contact
        <select value={event?.frameId ?? shot?.frameId ?? ''} onChange={e => navigate(e.target.value)}>
          <option value="" disabled>Choose event</option>
          {events.map(row => <option key={row.frameId} value={row.frameId}>{seconds(row.timeUs)} · {row.kind}</option>)}
        </select>
      </label> : null}
      {event && <p>{event.side ?? 'Unknown side'} · {event.confidence} confidence · {seconds(event.earliestUs)} – {seconds(event.latestUs)}</p>}
      {shot && <p>Experimental class · {shot.kind}</p>}
      {(shot || event) && <p>{[...new Set([...(event?.evidence ?? []), ...(shot?.evidence ?? [])])].join(' · ')}</p>}
      {point && image && frame && <>
        {!track?.point && <p>Candidate crop · unconfirmed position</p>}
        <ShuttleCrop image={image} point={point} frame={frame} width={width} height={height} observed={!!track?.point} />
      </>}
      {track && !track.point && <p>{track.cutBefore ? 'Camera cut.' : !track.offset ? 'No court alignment.' : 'No observed shuttle on this sample.'}</p>}
      <dl>
        {track?.point && <><dt>Observed</dt><dd>{coordinates(track.point)} px</dd></>}
        {track?.predicted && <><dt>Predicted</dt><dd>{coordinates(track.predicted)} px</dd></>}
        {track?.filtered && <><dt>Filtered</dt><dd>{coordinates(track.filtered)} px</dd></>}
        {track?.uncertaintyPx !== undefined && <><dt>Position σ</dt><dd>{px(track.uncertaintyPx)}</dd></>}
      </dl>
      {candidate && <details><summary>Candidate scores ({candidate.candidates.length})</summary>
        {candidate.candidates.map(({point, strength, confidence}, index) => <p key={index}>{coordinates(point)} px · {strength.toFixed(2)}
          {confidence !== undefined && ` · ${(confidence * 100).toFixed(1)}% confidence`}</p>)}
      </details>}
    </section>
    {model && <ModelSummary model={model} frame={frame} />}
    <section>
      <h4>Experiment comparison</h4>
      <p>Counts describe sample coverage in this run. Accuracy requires independent labels.</p>
      <table aria-label="Experiment comparison">
        <thead><tr><th>Algorithm</th><th>Coverage</th><th>Run</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} aria-current={row.id === node ? 'true' : undefined}>
          <td>{algorithmLabel(row.algorithm.id)}<small>{row.id}</small></td>
          <td>{row.metric ?? (row.status && reportLabels[row.status])}</td>
          <td>{row.status === 'reused' ? 'Cached' : row.timingMs === undefined ? '—' : timeLabel(row.timingMs)}</td>
        </tr>)}</tbody>
      </table>
      <button type="button" disabled={run.phase === 'running'} onClick={() => saveFlowJson('smartflow-comparison.json',
        { schemaVersion: 1, source: run.source, graph: run.resolvedGraph ?? run.graph, provenance: run.provenance, rows })}>Export comparison</button>
    </section>
  </div>;
}

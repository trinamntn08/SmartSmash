import { useState } from 'react';
import type { CorkMark, RankedResult, ShotReview } from '../measurement/contracts';
import {
  checkEnds, corners, endLandmarks, shotLandmarks, shotName, targetLandmarks,
} from './model';
import type { CalibrationDraft, CalibrationSlot, Placement, ShotDraft, ShotSlot } from './model';

interface CalibrationPanelProps {
  readonly draft: CalibrationDraft;
  readonly placement: Placement | null;
  readonly issue: string | null;
  readonly demo: boolean;
  readonly onSelect: (slot: CalibrationSlot) => void;
  readonly onEdit: (patch: Partial<CalibrationDraft>) => void;
  readonly onResetTarget: () => void;
  readonly onConfirm: () => void;
}

type DimensionKey = 'width' | 'height' | 'checkLength' | 'widthTolerance' | 'heightTolerance' | 'checkTolerance' | 'cornerRadius';

export function CalibrationPanel({ draft, placement, issue, demo, onSelect, onEdit, onResetTarget, onConfirm }: CalibrationPanelProps) {
  function fields(inputs: readonly { key: DimensionKey; label: string; min?: number }[]) {
    return inputs.map(({ key, label, min = 0 }) => (
      <label key={key} className="stacked-field">
        <span>{label}</span>
        <input type="number" min={min} step="any" value={draft[key]}
          onChange={(event) => onEdit({ [key]: event.target.value })} />
      </label>
    ));
  }

  function pointActions(slots: readonly CalibrationSlot[]) {
    return <div className="mark-grid">
      {slots.map((slot) => <button className="mark-option" type="button" key={slot}
        aria-label={slot} aria-pressed={slot === placement} onClick={() => onSelect(slot)}>
        <span>{slot}</span><span aria-hidden="true" className={draft.points[slot] ? 'mark-done' : 'mark-open'}>
          {draft.points[slot] ? '✓' : '+'}
        </span>
      </button>)}
    </div>;
  }

  return <section className="panel action-panel" aria-labelledby="calibration-title">
    <h2 id="calibration-title" tabIndex={-1}>Calibrate flight plane</h2>
    <p>{demo ? 'On frame 1, mark the green target corners, the ends of the blue line, and both orange landmarks. Recheck the orange landmarks on the final frame.' :
      'Find a frame showing your measured target. Select a point below, then click the frame or enter its source coordinates.'}</p>
    <fieldset>
      <legend>Target corners</legend>
      {pointActions(corners)}
      <div className="field-grid">{fields([
        { key: 'width', label: 'Target width (m)' }, { key: 'height', label: 'Target height (m)' },
      ])}</div>
      {draft.targetFrameId && <button type="button" className="link-button" onClick={onResetTarget}>Choose a different target frame</button>}
    </fieldset>
    <fieldset>
      <legend>Independent scale check</legend>
      <p>Use a separately measured length inside the target.</p>
      {pointActions(checkEnds)}
      {fields([{ key: 'checkLength', label: 'Check length (m)' }])}
    </fieldset>
    <fieldset>
      <legend>Fixed landmarks</legend>
      <p>Pick two fixed points outside the target. Recheck the same points at the end of the recording.</p>
      {pointActions(targetLandmarks)}
      {pointActions(endLandmarks)}
    </fieldset>
    <details className="tolerances">
      <summary>Measurement tolerances</summary>
      <div className="field-grid">{fields([
        { key: 'widthTolerance', label: 'Width tolerance (m)' },
        { key: 'heightTolerance', label: 'Height tolerance (m)' },
        { key: 'checkTolerance', label: 'Check length tolerance (m)' },
        { key: 'cornerRadius', label: 'Corner mark uncertainty (px)', min: 1 },
      ])}</div>
    </details>
    {issue && <p role="alert" className="alert">{issue}</p>}
    <button className="primary" type="button" onClick={onConfirm}>Confirm calibration</button>
  </section>;
}

interface ShotPanelProps {
  readonly shot: ShotDraft;
  readonly review: ShotReview | undefined;
  readonly placement: Placement | null;
  readonly frameLabel: (id: string | null) => string;
  readonly mark: CorkMark | undefined;
  readonly radius: string;
  readonly onStart: () => void;
  readonly onEnd: () => void;
  readonly onEvidence: (evidence: ShotDraft['evidence']) => void;
  readonly onSelect: (slot: ShotSlot) => void;
  readonly onRadius: (radius: string) => void;
  readonly onMarkStatus: (status: CorkMark['status'], reason: string) => void;
  readonly onRemoveMark: () => void;
  readonly onPlane: (plane: ShotDraft['candidate']['plane']) => void;
  readonly onTrack: (status: ShotDraft['candidate']['trackStatus']) => void;
  readonly onEvaluate: () => void;
  readonly onSkip: (reason: string) => void;
  readonly onRemove: () => void;
}

export function ShotPanel({
  shot, review, placement, frameLabel, mark, radius, onStart, onEnd, onEvidence, onSelect, onRadius,
  onMarkStatus, onRemoveMark, onPlane, onTrack, onEvaluate, onSkip, onRemove,
}: ShotPanelProps) {
  const [markQuality, setMarkQuality] = useState<{ mark: CorkMark | undefined; status: CorkMark['status']; reason: string }>();
  const [skipReason, setSkipReason] = useState(shot.candidate.skipReason ?? '');
  const markStatus = markQuality?.mark === mark && markQuality ? markQuality.status : mark?.status ?? 'usable';
  const markReason = markQuality?.mark === mark && markQuality ? markQuality.reason : mark?.reason ?? '';
  const markedCount = shot.candidate.marks.filter(({ status }) => status === 'usable').length;
  return <section className="panel action-panel" aria-labelledby="shot-title">
    <h2 id="shot-title">Annotate {shotName(shot.candidate.id).toLowerCase()}</h2>
    <fieldset>
      <legend>Bracket impact</legend>
      <p>Step around the strike. Mark the last frame that is definitely before contact and the first frame showing contact or departure.</p>
      <div className="mark-grid">
        <div><button className="mark-option" type="button" onClick={onStart}>Mark last pre-contact frame</button>
          <small>{frameLabel(shot.beforeId)}</small></div>
        <div><button className="mark-option" type="button" onClick={onEnd}>Mark first contact frame</button>
          <small>{frameLabel(shot.afterId)}</small></div>
      </div>
      <label className="stacked-field"><span>Impact evidence</span>
        <select aria-label="Impact evidence" value={shot.evidence} onChange={(event) => onEvidence(event.target.value as ShotDraft['evidence'])}>
          <option value="contact">Contact</option>
          <option value="departure">Departure</option>
          <option value="ambiguous">Ambiguous</option>
        </select>
      </label>
    </fieldset>
    <fieldset>
      <legend>Track the cork</legend>
      <p>Mark the centre of the cork on distinct frames before and after the 15–45 ms window. Keep usable marks at most 10 ms apart.</p>
      <p className="mark-count">{markedCount} usable {markedCount === 1 ? 'mark' : 'marks'} · 4 minimum</p>
      <button type="button" className="mark-option" aria-pressed={placement === 'Mark cork'} onClick={() => onSelect('Mark cork')}>Mark cork</button>
      <label className="stacked-field"><span>Mark uncertainty (px)</span>
        <input type="number" min={1} step="any" value={radius} onChange={(event) => onRadius(event.target.value)} />
      </label>
      {mark && <details className="tolerances">
        <summary>Current cork mark</summary>
        <p>Source pixel {mark.pointPx.x}, {mark.pointPx.y} · {mark.radiusPx} px uncertainty</p>
        <label className="stacked-field"><span>Mark quality</span>
          <select aria-label="Mark quality" value={markStatus} onChange={(event) => setMarkQuality({
            mark, status: event.target.value as CorkMark['status'], reason: markReason,
          })}>
            <option value="usable">Usable</option>
            <option value="excluded">Excluded</option>
            <option value="occluded">Occluded</option>
            <option value="blurred">Blurred</option>
            <option value="misidentified">Misidentified</option>
          </select>
        </label>
        {markStatus !== 'usable' && <label className="stacked-field"><span>Exclusion reason</span>
          <input type="text" value={markReason}
            onChange={(event) => setMarkQuality({ mark, status: markStatus, reason: event.target.value })} />
        </label>}
        <div className="actions">
          <button type="button" disabled={markStatus !== 'usable' && !markReason.trim()}
            onClick={() => onMarkStatus(markStatus, markReason)}>Save mark quality</button>
          <button type="button" onClick={onRemoveMark}>Remove current cork mark</button>
        </div>
      </details>}
    </fieldset>
    <fieldset>
      <legend>Check setup near the strike</legend>
      <div className="mark-grid">
        {shotLandmarks.map((slot) => <button className="mark-option" type="button" key={slot}
          aria-label={slot} aria-pressed={slot === placement} onClick={() => onSelect(slot)}>
          <span>{slot}</span><span aria-hidden="true" className={shot.landmarks[slot] ? 'mark-done' : 'mark-open'}>
            {shot.landmarks[slot] ? '✓' : '+'}</span>
        </button>)}
      </div>
      <div className="field-grid">
        <label className="stacked-field"><span>Flight plane</span>
          <select aria-label="Flight plane" value={shot.candidate.plane} onChange={(event) => onPlane(event.target.value as ShotDraft['candidate']['plane'])}>
            <option value="assumed">Straight in the calibrated plane</option>
            <option value="suspect">Uncertain flight plane</option>
            <option value="out-of-plane">Out of plane</option>
          </select>
        </label>
        <label className="stacked-field"><span>Track consistency</span>
          <select aria-label="Track consistency" value={shot.candidate.trackStatus} onChange={(event) => onTrack(event.target.value as ShotDraft['candidate']['trackStatus'])}>
            <option value="consistent">Consistent</option>
            <option value="needs-remarking">Needs re-marking</option>
          </select>
        </label>
      </div>
    </fieldset>
    {review?.measurement && <p className="success" role="status">Measurable · {Math.round(review.measurement.nominalKmh)} km/h</p>}
    {review && review.issues.length > 0 && <ul className="issues" aria-label="Shot quality">
      {review.issues.map((issue) => <li key={issue.code} className={issue.severity === 'blocking' ? 'alert' : 'notice'}>{issue.message}</li>)}
    </ul>}
    <div className="actions">
      <button className="primary" type="button" onClick={onEvaluate}>Evaluate shot</button>
      <button type="button" onClick={() => onSkip(skipReason)}>Skip shot</button>
      {shot.candidate.reviewState === 'unfinished' && <button type="button" onClick={onRemove}>Remove shot</button>}
    </div>
    <label className="stacked-field"><span>Skip reason (optional)</span>
      <input type="text" value={skipReason} onChange={(event) => setSkipReason(event.target.value)} />
    </label>
  </section>;
}

interface ResultPanelProps {
  readonly rank: RankedResult;
  readonly reviews: readonly ShotReview[];
  readonly playing: boolean;
  readonly onPlay: () => void;
  readonly onEdit: () => void;
  readonly onExport: () => void;
}

export function ResultPanel({ rank, reviews, playing, onPlay, onEdit, onExport }: ResultPanelProps) {
  const winner = reviews.find(({ candidate }) => candidate.id === rank.winnerId)?.measurement;
  const firstIssue = rank.issues.find(({ severity }) => severity === 'blocking');
  return <section className="panel action-panel result-panel" aria-labelledby="result-title">
    <h2 id="result-title" tabIndex={-1}>{rank.state === 'none' ? 'No measurable smash' :
      rank.state === 'close' ? 'Too close to distinguish' : 'Fastest measured smash'}</h2>
    {rank.state !== 'none' && <p>Average speed 15–45 ms after impact</p>}
    {winner && <p className="speed"><strong>{Math.round(winner.nominalKmh)}</strong> <span>km/h</span></p>}
    {rank.state === 'single' && <p className="notice">Only one shot measurable</p>}
    {rank.state === 'close' && <p>The estimates are too close to pick a winner.</p>}
    {rank.state === 'none' && <p>{firstIssue?.message ?? 'Review at least one shot with usable impact and cork marks.'}</p>}
    <p className="coverage">{rank.measurableCount} of {rank.reviewedCount} reviewed shots measurable</p>
    {rank.state !== 'none' && <p>Estimated in the calibrated flight plane</p>}
    {rank.replay && <div className="replay-action">
      <p>{rank.state === 'close' ? 'Example replay' : rank.state === 'single' ? 'Measured shot replay' : 'Winning replay'}
        {rank.replayCandidateId ? ` · ${shotName(rank.replayCandidateId)}` : ''}</p>
      <button type="button" className="primary" onClick={onPlay}>{playing ? 'Pause replay' : 'Play replay'}</button>
    </div>}
    <details className="review-details" open={rank.state === 'close' || undefined}>
      <summary>Review details</summary>
      <ol>
        {reviews.map(({ candidate, measurement, issues }) => <li key={candidate.id}>
          <strong>{shotName(candidate.id)}</strong>{' · '}
          {measurement ? `${measurement.nominalKmh.toFixed(1)} km/h` :
            candidate.reviewState === 'skipped' ? 'Skipped' : 'Unusable'}
          {rank.unresolvedIds.includes(candidate.id) && <span className="contender"> · Close contender</span>}
          {measurement && <small>Modeled range {measurement.lowerKmh.toFixed(1)}–{measurement.upperKmh.toFixed(1)} km/h</small>}
          {issues.map(({ code, message }) => <small key={code}>{message}</small>)}
        </li>)}
      </ol>
    </details>
    <div className="actions">
      <button type="button" onClick={onEdit}>Edit shot review</button>
      <button type="button" onClick={onExport}>Export review</button>
    </div>
    <p className="export-note">Save measurements and source frame references as a JSON file.</p>
  </section>;
}

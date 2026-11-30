import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { youtubeWatchUrl } from '../media/video-link';
import type { YouTubeLink } from '../media/video-link';
import {
  addReferenceStroke, formatReferenceTime, parseReferenceTime, setReferenceBounds, summarizeReferenceRally,
} from '../analysis/rally/reference-rally';
import type { ReferenceRally } from '../analysis/rally/reference-rally';

interface ReferenceRallyPanelProps {
  readonly source: YouTubeLink;
  readonly rally: ReferenceRally;
  readonly disabled: boolean;
  readonly onChange: (rally: ReferenceRally) => void;
}

export function ReferenceRallyPanel({ source, rally, disabled, onChange }: ReferenceRallyPanelProps) {
  const { startMs, endMs, strokeTimesMs } = rally;
  const { durationMs, strokeCount } = summarizeReferenceRally(rally);
  const duration = durationMs === null ? null : formatReferenceTime(durationMs);
  const [startText, setStartText] = useState(startMs === null ? '' : formatReferenceTime(startMs));
  const [endText, setEndText] = useState(endMs === null ? '' : formatReferenceTime(endMs));
  const [strokeText, setStrokeText] = useState('');
  const [boundsError, setBoundsError] = useState<string | null>(null);
  const [strokeError, setStrokeError] = useState<string | null>(null);
  const strokeField = useRef<HTMLInputElement>(null);

  function submitBounds(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const start = parseReferenceTime(startText);
    const end = parseReferenceTime(endText);
    if (start === null || end === null) {
      setBoundsError('Enter a valid time for the rally start and end.');
      return;
    }
    if (start >= end) {
      setBoundsError('Enter a rally end after its start.');
      return;
    }
    const next = setReferenceBounds(rally, start, end);
    if (!next) {
      setBoundsError('These bounds exclude marked strokes. Adjust the bounds or remove those strokes first.');
      return;
    }
    onChange(next);
    setStartText(formatReferenceTime(start));
    setEndText(formatReferenceTime(end));
    setBoundsError(null);
    setStrokeError(null);
  }

  function submitStroke(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const time = parseReferenceTime(strokeText);
    const next = time === null ? null : addReferenceStroke(rally, time);
    if (time === null) {
      setStrokeError('Enter a valid stroke timestamp.');
      return;
    }
    if (!next) {
      setStrokeError(strokeTimesMs.includes(time) ? 'A stroke is already marked at this time.' :
        'Enter a stroke time within the rally bounds.');
      return;
    }
    onChange(next);
    setStrokeText('');
    setStrokeError(null);
    strokeField.current?.focus();
  }

  function removeStroke(time: number) {
    onChange({ ...rally, strokeTimesMs: strokeTimesMs.filter((marked) => marked !== time) });
    setBoundsError(null);
    setStrokeError(null);
    strokeField.current?.focus();
  }

  return <section className="link-reference-section" aria-labelledby="reference-rally-title">
    <h4 id="reference-rally-title">Manual rally analysis</h4>
    <p>Watch on YouTube and enter the video times here. SmartSmash uses your entries to calculate rally duration and count strokes.</p>
    <small id="reference-time-help">Use seconds, M:SS, or H:MM:SS. Fractions are supported, such as 1:32.125.</small>
    <form className="link-reference-form" onSubmit={submitBounds}>
      <div className="reference-bounds">
        <label className="stacked-field">
          <span>Rally start</span>
          <input type="text" value={startText} disabled={disabled} autoComplete="off"
            aria-invalid={Boolean(boundsError)}
            aria-describedby={boundsError ? 'reference-time-help reference-bounds-error' : 'reference-time-help'}
            onChange={(event) => { setStartText(event.target.value); setBoundsError(null); }} />
        </label>
        <label className="stacked-field">
          <span>Rally end</span>
          <input type="text" value={endText} disabled={disabled} autoComplete="off"
            aria-invalid={Boolean(boundsError)}
            aria-describedby={boundsError ? 'reference-time-help reference-bounds-error' : 'reference-time-help'}
            onChange={(event) => { setEndText(event.target.value); setBoundsError(null); }} />
        </label>
      </div>
      {boundsError && <p className="alert" role="alert" id="reference-bounds-error">{boundsError}</p>}
      <div className="actions"><button type="submit" disabled={disabled}>Set rally bounds</button></div>
    </form>
    <dl className="reference-metrics" aria-live="polite" aria-atomic="true">
      <div><dt>Rally duration</dt><dd>{duration ?? '—'}</dd></div>
      <div><dt>Strokes</dt><dd>{strokeCount}</dd></div>
    </dl>
    <form className="link-reference-form" onSubmit={submitStroke}>
      <label className="stacked-field">
        <span>Stroke timestamp</span>
        <input type="text" ref={strokeField} value={strokeText} disabled={disabled || duration === null} autoComplete="off"
          aria-invalid={Boolean(strokeError)}
          aria-describedby={strokeError ? 'reference-time-help reference-stroke-error' : 'reference-time-help'}
          onChange={(event) => { setStrokeText(event.target.value); setStrokeError(null); }} />
      </label>
      {duration === null && <small>Set rally bounds to start marking strokes.</small>}
      {strokeError && <p className="alert" role="alert" id="reference-stroke-error">{strokeError}</p>}
      <div className="actions"><button type="submit" disabled={disabled || duration === null}>Mark stroke</button></div>
    </form>
    {strokeCount > 0 && <ul className="link-bookmark-list reference-stroke-list" aria-label="Marked strokes">
      {strokeTimesMs.map((time) => {
        const label = formatReferenceTime(time);
        return <li key={time}>
          <a href={youtubeWatchUrl(source, Math.floor(time / 1000))} target="_blank" rel="noreferrer"
            aria-label={`Open stroke at ${label} on YouTube`}>{label}</a>
          <button type="button" aria-label={`Remove stroke at ${label}`}
            disabled={disabled} onClick={() => removeStroke(time)}>Remove</button>
        </li>;
      })}
    </ul>}
  </section>;
}

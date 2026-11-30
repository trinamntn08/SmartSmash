import type { IndexedFrame, Point } from '../measurement/contracts';
import { courtCornerLabels, doublesCourt } from '../analysis/court/court-geometry';
import type { RallyAnalysis, RallyDraft } from '../analysis/rally/analyze-rally';
import { rallyPlayerStyle } from './RallyOverlays';

export type CourtCorner = typeof courtCornerLabels[number];
export type CornerMarks = Partial<Record<CourtCorner, Point>>;
export type RallyPlacement = { readonly corner: CourtCorner } | { readonly playerId: string };

export function playerLabel(index: number): string {
  return `Player ${index + 1}`;
}

interface RallyControlsProps {
  readonly draft: RallyDraft;
  readonly courtMarks: CornerMarks;
  readonly courtFrameId: string | null;
  readonly frame: IndexedFrame;
  readonly frameLabel: (id: string | null) => string;
  readonly contacts: RallyAnalysis['contacts'];
  readonly placement: RallyPlacement | null;
  readonly notice: string | null;
  readonly playing: boolean;
  readonly canAnnotate: boolean;
  readonly inRally: boolean;
  readonly presentation: boolean;
  readonly onBoundary: (kind: 'startFrameId' | 'endFrameId', id: string | null) => void;
  readonly onSeek: (id: string) => void;
  readonly onStroke: (id: string, marked: boolean) => void;
  readonly onCourtCorner: (corner: CourtCorner, fromKeyboard: boolean) => void;
  readonly onConfirmCourt: () => void;
  readonly onResetCourt: () => void;
  readonly onPlayerName: (id: string, name: string) => void;
  readonly onPlayerSelect: (id: string, fromKeyboard: boolean) => void;
  readonly onPlayerMark: (id: string, action: 'occluded' | 'remove') => void;
}

export function RallyControls({
  draft, courtMarks, courtFrameId, frame, frameLabel, contacts, placement, notice, playing, canAnnotate, inRally, presentation,
  onBoundary, onSeek, onStroke, onCourtCorner, onConfirmCourt, onResetCourt, onPlayerName, onPlayerSelect, onPlayerMark,
}: RallyControlsProps) {
  const markedStroke = draft.contactFrameIds.includes(frame.id);
  const courtChanged = courtCornerLabels.some((corner, index) => courtMarks[corner] !== draft.courtCorners?.[index]);
  const canTrack = canAnnotate && inRally && !courtChanged && draft.courtCorners !== null;

  return <section className="panel action-panel rally-controls" aria-labelledby="rally-title">
    <h2 id="rally-title" tabIndex={-1}>Rally analysis</h2>
    {notice && <p className="notice" role="status">{notice}</p>}
    <fieldset>
      <legend>Rally timing</legend>
      <p>Seek to the first and last frames of the rally. Use a single fixed camera angle.</p>
      <div className="rally-boundaries">
        {(['start', 'end'] as const).map((side) => {
          const key = side === 'start' ? 'startFrameId' : 'endFrameId';
          const id = draft[key];
          return <div key={side}>
            <button type="button" disabled={!canAnnotate} onClick={() => onBoundary(key, frame.id)}>Set rally {side}</button>
            <div className="rally-saved-frame">
              {id ? <>
                <button className="link-button" type="button" onClick={() => onSeek(id)}
                  aria-label={`Go to rally ${side}, ${frameLabel(id).toLowerCase()}`}>{frameLabel(id)}</button>
                <button className="link-button" type="button" disabled={playing} onClick={() => onBoundary(key, null)}>
                  Clear {side}
                </button>
              </> : <small>Unset</small>}
            </div>
          </div>;
        })}
      </div>
    </fieldset>
    <fieldset>
      <legend>Racket contacts</legend>
      <p>Mark the first frame showing each contact or departure.
        {!presentation && ' Linked smash speeds are averages 15–45 ms after impact.'}</p>
      <div className="actions">
        <button type="button" disabled={!canAnnotate || !inRally || markedStroke} onClick={() => onStroke(frame.id, true)}>Mark stroke</button>
        <button type="button" disabled={!canAnnotate || !markedStroke} onClick={() => onStroke(frame.id, false)}>
          Remove stroke at this frame
        </button>
      </div>
      {contacts.length > 0 && <ol className="rally-strokes" aria-label="Marked strokes">
        {contacts.map(({ frame: contact, speedKmh }, index) => <li key={contact.id}>
          <button type="button" aria-current={contact.id === frame.id ? 'true' : undefined} onClick={() => onSeek(contact.id)}
            aria-label={`Go to stroke ${index + 1}, ${frameLabel(contact.id).toLowerCase()}`}>
            <span>Stroke {index + 1} · {frameLabel(contact.id)}</span>
            {!presentation && <small>{speedKmh === null ? 'Speed unavailable' : `${Math.round(speedKmh)} km/h`}</small>}
          </button>
          <button type="button" disabled={playing} className="link-button" aria-label={`Remove stroke ${index + 1}`}
            onClick={() => onStroke(contact.id, false)}>Remove</button>
        </li>)}
      </ol>}
    </fieldset>
    <fieldset>
      <legend>Court floor</legend>
      <p>Mark the four outer corners of the {doublesCourt.lengthM.toFixed(2)} × {doublesCourt.widthM.toFixed(2)} m doubles court on one frame.
        Choose a near baseline and look toward the far baseline to decide left and right.</p>
      {courtFrameId && <p>Reference · {frameLabel(courtFrameId)}</p>}
      <div className="mark-grid">
        {courtCornerLabels.map((corner) => <button type="button" className="mark-option" key={corner}
          aria-pressed={placement !== null && 'corner' in placement && placement.corner === corner}
          disabled={(!canAnnotate && !courtFrameId) || playing} onClick={(event) => onCourtCorner(corner, event.detail === 0)}>
          <span>Mark {corner.toLowerCase()}</span>
          <span aria-hidden="true" className={courtMarks[corner] ? 'mark-done' : 'mark-open'}>{courtMarks[corner] ? '✓' : '+'}</span>
        </button>)}
      </div>
      <div className="actions">
        <button type="button" className="primary" disabled={playing || !courtChanged || courtCornerLabels.some((corner) => !courtMarks[corner])}
          onClick={onConfirmCourt}>Confirm court</button>
        {courtFrameId && <button type="button" disabled={playing} onClick={onResetCourt}>Reset court</button>}
      </div>
      {draft.courtCorners && !courtChanged && <p className="success" role="status">Court calibrated</p>}
      {draft.courtCorners && courtChanged && <p>Confirm the adjusted court to update distances.</p>}
    </fieldset>
    <fieldset>
      <legend>Players</legend>
      <p>Set the rally bounds and confirm the court. Mark the floor between each player’s feet at turns and at least every 500 ms{presentation ? ' of video time' : ''}. Mark occlusions to break the path.</p>
      <ul className="rally-player-controls">
        {draft.players.map(({ id, name, marks }, index) => {
          const label = playerLabel(index);
          const mark = marks.find(({ frameId }) => frameId === frame.id);
          return <li key={id} style={rallyPlayerStyle(index)}>
            <label className="stacked-field">
              <span className="movement-name">{label} name</span>
              <input type="text" maxLength={28} disabled={playing} value={name} onChange={(event) => onPlayerName(id, event.target.value)}
                onBlur={(event) => onPlayerName(id, event.target.value.trim() || label)} />
            </label>
            <div className="actions">
              <button type="button" disabled={!canTrack} aria-label={`Mark ${label.toLowerCase()} position`}
                aria-pressed={placement !== null && 'playerId' in placement && placement.playerId === id}
                onClick={(event) => onPlayerSelect(id, event.detail === 0)}>Mark position</button>
              <button type="button" disabled={!canTrack} aria-label={`Mark ${label.toLowerCase()} occluded`}
                onClick={() => onPlayerMark(id, 'occluded')}>Occluded</button>
              {mark && <button type="button" disabled={!canAnnotate} aria-label={`Remove ${label.toLowerCase()} mark`}
                onClick={() => onPlayerMark(id, 'remove')}>Remove mark</button>}
            </div>
            {mark && <small>{mark.pointPx ? 'Position marked on this frame' : 'Occluded on this frame'}</small>}
          </li>;
        })}
      </ul>
    </fieldset>
  </section>;
}

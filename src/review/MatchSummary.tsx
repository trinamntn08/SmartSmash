import { useMemo } from 'react';
import type { AutomaticCourtResult, TrackedPlayers } from '../analysis/badminton';
import { activePlayAt, type ActivePlayAnalysis } from '../analysis/rally/active-play';
import { shotCountAt, type ReplaySpeedIndex } from '../analysis/rally/replay-measurements';
import { speedHighlights, type Highlight, type HistorySession } from '../analysis/sessions';
import { isMeasurementFrame } from '../measurement/timing';
import type { PresentationReviewMedia } from '../media/contracts';
import { HighlightExport } from './HighlightExport';
import { Leaderboard } from './Leaderboard';
import { SessionHistory } from './SessionHistory';

type SummaryProps = {
  media: PresentationReviewMedia;
  court: Extract<AutomaticCourtResult, { status: 'detected' }> | null;
  aligned: boolean;
  tracked?: TrackedPlayers;
  tracking: boolean;
  failed: boolean;
  analysis: ActivePlayAnalysis | null;
  speed: ReplaySpeedIndex;
  offline: boolean;
  showTrail: boolean;
  toggleTrail: () => void;
  jump: (timeUs: number, frameId?: string | null) => void;
  clips: readonly Highlight[];
  play: (first: number, single: boolean) => void;
  playingClip: number | null;
  origin: number | null;
  restore: () => void;
};

function seconds(us: number) {
  return (us / 1e6).toFixed(2) + ' s';
}

function RecordingQuality({ media, court, aligned, analysis, tracked, tracking }: SummaryProps) {
  const { frames } = media.index;
  const timing = useMemo(() => {
    const durationUs = frames.at(-1)!.presentationUs - frames[0].presentationUs;
    const fps = durationUs > 0 ? (frames.length - 1) * 1e6 / durationUs : null;
    const longest = frames.reduce((max, frame, i) => i
      ? Math.max(max, frame.presentationUs - frames[i - 1].presentationUs) : max, 0);
    return { fps, longest, verified: frames.filter(isMeasurementFrame).length };
  }, [frames]);
  const shuttle = analysis?.shuttle;
  const observed = useMemo(() => shuttle?.filter(row => row.point).length ?? 0, [shuttle]);
  const movement = useMemo(() => tracked?.tracks.tracks.map(player => ({
    id: player.id, name: player.name, total: player.marks.length,
    count: player.marks.filter(mark => mark.pointM).length,
  })), [tracked]);
  return <details>
    <summary>Recording quality</summary>
    <div className="review-options">
      <p><strong>Court and framing</strong> · {court
        ? [court.net || court.netY !== undefined ? 'Court and net located.' : 'Court located. Net position uncertain.',
          !court.alignment ? 'Camera stability unknown.' : aligned ? 'This frame aligns with the court.' : 'Alignment uncertain on this frame.'].join(' ')
        : 'No reliable court fit yet.'} For a match, fix the camera high behind the baseline. Keep the four corners and net in view.</p>
      <p><strong>Video timing</strong> · {media.geometry.width} × {media.geometry.height}
        {timing.fps !== null && <> · {timing.fps.toFixed(1)} fps on average · longest frame interval {(timing.longest / 1000).toFixed(1)} ms</>}.
        {' '}{timing.verified} of {frames.length} frames have verified capture times. Playback rate alone can’t establish speed.</p>
      <p><strong>Shuttle detail</strong> · {shuttle?.length ? observed + ' of ' + shuttle.length + ' samples have an observed position.'
        : 'No observations available yet.'} Gaps can come from blur, occlusion or low contrast. For speed practice, use a fixed side view,
        a measured flight plane, bright light and original 120 or 240 fps footage with capture timestamps.</p>
      <p><strong>Movement coverage</strong> · {movement?.length
        ? movement.map(row => row.name + ' ' + row.count + '/' + row.total + ' mapped samples').join(' · ')
        : tracking ? 'Checking player visibility…' : 'No stable near-side player tracks.'}</p>
    </div>
  </details>;
}

export function MatchSummary(props: SummaryProps) {
  const { media, analysis, failed, speed, clips, play, playingClip, origin, restore, jump } = props;
  const durationUs = media.index.frames.at(-1)!.presentationUs;
  const count = shotCountAt(analysis?.contacts, durationUs);
  const total = count.status === 'confirmed' ? count.count : null;
  const session = useMemo<HistorySession | undefined>(() => {
    if (!analysis?.complete || analysis.unavailableReason || analysis.reviewedThroughUs === null) return;
    const partialRallies = analysis.intervals.filter(row => row.completeness === 'partial').length;
    const rallies = analysis.intervals.length || (analysis.gaps.length ? null : 0);
    return { id: media.index.clip.sourceSha256, durationUs, savedAt: Date.now(), rallies, partialRallies, shots: total };
  }, [analysis, media, durationUs, total]);
  const windows = speed.status === 'ready' ? speed.windows : undefined;
  const eligible = speed.status === 'ready' ? speed.eligibleSmashes : undefined;
  const measured = useMemo(() => windows?.length ? speedHighlights(windows, clips, media.index.clip.sourceSha256) : null,
    [windows, clips, media.index.clip.sourceSha256]);
  const clock = activePlayAt(analysis, analysis?.reviewedThroughUs ?? 0);
  const contacts = analysis?.contacts?.qualification === 'qualified' ? analysis.contacts.events : undefined;
  const intervals = analysis?.intervals;
  return <section aria-label="Match summary" className="panel match-summary">
    <h3>Match summary</h3>
    {failed ? <p>Analysis stopped. You can still review the available frames.</p>
      : !analysis?.complete && <p>Checking rally boundaries and shot evidence…</p>}
    {analysis && <>
      <div className="summary-stats">
        <div><small>Active time</small><strong>{'seconds' in clock
          ? clock.seconds.toFixed(1) + ' s · ' + clock.status : 'Unavailable'}</strong></div>
        <div><small>Rallies</small><strong>{intervals?.length || (analysis.unavailableReason || !analysis.complete
          || analysis.gaps.length ? 'Uncertain' : 'None detected')}</strong></div>
        <div><small>Shots</small><strong>{count.status === 'partial' ? count.count + ' · partial' : total ?? 'Unconfirmed'}</strong></div>
        <div><small>Measured smashes</small><strong>{windows
          ? eligible === undefined ? windows.length + ' · coverage unknown' : windows.length + ' of ' + eligible + ' eligible'
          : 'Unavailable'}</strong></div>
      </div>
      {!!intervals?.length && <div>
        <h4>Rally timeline</h4>
        <div className="event-strip">{intervals.map((rally, i) =>
          <button type="button" key={i} onClick={() => jump(rally.start.timeUs, rally.start.frameId)}>
            Rally {i + 1} · {seconds(rally.start.timeUs)}<small>{rally.durationSeconds.toFixed(2)} s of video
              {rally.completeness === 'partial' && ' · partial'}</small>
          </button>)}</div>
      </div>}
      {!!contacts?.length && <div>
        <h4>Shot list</h4>
        <div className="event-strip">{contacts.map((event, i) => {
          const clip = clips.findIndex(row => row.startUs <= event.timeUs && event.timeUs < row.endUs);
          return <div key={i}>
            <button type="button" onClick={() => jump(event.timeUs, event.frameId)}>
              {event.kind === 'serve' ? 'Serve' : 'Return'} · {seconds(event.timeUs)}
              <small>{event.side || 'Side uncertain'} · {event.confidence} confidence</small>
            </button>
            {clip >= 0 && <button type="button" onClick={() => play(clip, true)}>Replay shot {i + 1}</button>}
          </div>;
        })}</div>
      </div>}
      {!!windows?.length ? <div>
        <h4>Average speed 15–45 ms after contact</h4>
        <div className="event-strip">{windows.map((row, i) => <button key={i} type="button" onClick={() => jump(row.startUs)}>
          {row.kmh.toFixed(1)} km/h<small>{seconds(row.startUs)}</small>
        </button>)}</div>
      </div> : <p>Speed and angle need verified timing and flight geometry.
        {eligible === undefined && ' Smash coverage is unknown.'}</p>}
      {measured && <div>
        <h4>{measured.kind === 'single' ? 'Only measured smash'
          : measured.kind === 'unresolved' ? 'Close measured smashes · no clear leader' : 'Best among measured smashes'}</h4>
        <div className="event-strip">{measured.items.map(({ window: row, clipIndex }, i) => <button key={i} type="button"
          onClick={() => clipIndex < 0 ? jump(row.startUs) : play(clipIndex, true)}>
          {clipIndex < 0 ? 'Jump to measured smash ' : 'Replay measured smash '}{i + 1} · {seconds(row.startUs)}
          <small>{row.kmh.toFixed(1)} km/h{row.comparison &&
            ' · range ' + row.comparison.lowerKmh.toFixed(1) + '–' + row.comparison.upperKmh.toFixed(1) + ' km/h'}</small>
        </button>)}</div>
      </div>}
      {!!analysis.shuttle?.length && <label className="replay-check"><input type="checkbox" checked={props.showTrail}
        onChange={props.toggleTrail} />Show shuttle trail and contact markers</label>}
      {!!clips.length && <div className="review-options">
        <h4>Highlights · {clips.length} {clips.length === 1 ? 'clip' : 'clips'}</h4>
        <div className="actions">
          <button type="button" className="primary" onClick={() => play(0, false)}>Play highlights</button>
          {origin !== null && <button type="button" onClick={restore}>Return to frame {origin + 1}</button>}
          {!props.offline && <HighlightExport media={media} clips={clips} />}
        </div>
        {playingClip !== null && <p role="status">{clips[playingClip]?.label} · clip {playingClip + 1} of {clips.length}</p>}
      </div>}
    </>}
    <RecordingQuality {...props} />
    <SessionHistory session={session} windows={windows} />
    {!props.offline && <Leaderboard windows={windows} />}
  </section>;
}

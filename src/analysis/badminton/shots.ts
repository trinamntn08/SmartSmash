import type {
  ActivePlayAnalysis, ContactCandidate, ContactEvent, DetectedCourt, IndexedFrame, Point, ShuttleTrackSample, TrackResult,
} from './ports.js';

export interface ShotClass {
  readonly frameId: string;
  readonly timeUs: number;
  readonly kind: 'smash' | 'half-smash' | 'drive' | 'clear' | 'drop' | 'serve' | 'other' | 'unknown';
  readonly side: ContactEvent['side'];
  readonly evidence: readonly string[];
  readonly qualification: 'development';
}

interface Observation extends Point {
  readonly frameId: string;
  readonly timeUs: number;
  readonly segment: number;
}

interface ContactInputs {
  readonly flight: readonly ShuttleTrackSample[];
  readonly players?: TrackResult;
  readonly audio?: readonly number[];
  readonly cues?: readonly ContactCandidate[];
  readonly court?: DetectedCourt;
  readonly play?: ActivePlayAnalysis;
}

const maxGapUs = 80_000;

/** Skip predictions, cuts and frames without a court offset. */
function observed(row: ShuttleTrackSample): Observation | null {
  const { point, offset, segment, frameId, timeUs } = row;
  if (!point || !offset || segment === null || row.cutBefore) return null;
  return { frameId, timeUs, x: point.x - offset.x, y: point.y - offset.y, segment };
}

/** Velocity in frame widths per second. It has no physical speed interpretation. */
function motion(start: Observation, end: Observation, width: number) {
  const dt = (end.timeUs - start.timeUs) / 1e6;
  const x = (end.x - start.x) / (dt * width);
  const y = (end.y - start.y) / (dt * width);
  return { x, y, speed: Math.hypot(x, y) };
}

function continuous(a: Observation, b: Observation) {
  return b.timeUs > a.timeUs && b.timeUs - a.timeUs <= maxGapUs;
}

/** A new segment can follow a reversal only if its first two points lead back to the same contact. */
function departure(pivot: Observation, after: Observation, end: Observation, width: number) {
  if (after.segment !== end.segment || !continuous(pivot, after) || !continuous(after, end)) return false;
  if (pivot.segment === after.segment) return true;
  const dt = (after.timeUs - pivot.timeUs) / (end.timeUs - after.timeUs);
  const dx = (end.x - after.x) * dt, dy = (end.y - after.y) * dt;
  return Math.hypot(after.x - pivot.x - dx, after.y - pivot.y - dy) <= width * 0.015 + Math.hypot(dx, dy) * 0.5;
}

/** Nearest observed player at the event time, without extrapolating across loss of identity. */
function contactLocation(pivot: Observation, players?: TrackResult, court?: DetectedCourt) {
  const result = players?.result;
  if (result?.status !== 'tracked' || pivot.timeUs < result.startUs || pivot.timeUs > result.endUs) return null;
  const net = court?.net && court.netY !== undefined ? court.netY : 6.7;
  const nearby = result.tracks.tracks.flatMap(({ marks }) => {
    let lo = 0, hi = marks.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (marks[mid].time < pivot.timeUs) lo = mid + 1;
      else hi = mid;
    }
    const mark = marks.slice(Math.max(0, lo - 1), lo + 1)
      .sort((a, b) => Math.abs(a.time - pivot.timeUs) - Math.abs(b.time - pivot.timeUs))[0];
    if (!mark?.pointM || !mark.headPx || !mark.pointPx || Math.abs(mark.time - pivot.timeUs) > 85_000
      || (marks[lo]?.breakBefore && mark.time !== pivot.timeUs)) return [];
    const height = mark.pointPx.y - mark.headPx.y;
    const above = (mark.pointPx.y - pivot.y) / height;
    const { x, y } = mark.pointM;
    if (height <= 0 || above < 0.18 || above > 1.35 || Math.abs(mark.pointPx.x - pivot.x) > height * 0.75
      || x < 0 || x > 6.1 || y < 0 || y > 13.4 || Math.abs(y - net) < 0.2) return [];
    return [{ side: y < net ? 'near' as const : 'far' as const, service: Math.abs(y - net) >= 1.98
      && Math.abs(y - net) <= 5.94 && above >= 0.35 && above <= 0.78 }];
  });
  return nearby.length === 1 ? nearby[0] : null;
}

function duringPlay(timeUs: number, play: ActivePlayAnalysis | undefined) {
  if (!play) return true;
  const gap = (g: { startUs: number; endUs: number }) => g.startUs < timeUs && timeUs < g.endUs;
  return play.reviewedThroughUs !== null && timeUs <= play.reviewedThroughUs && !play.gaps.some(gap)
    && play.intervals.some((interval) => interval.start.timeUs <= timeUs && timeUs <= interval.end.timeUs
      && !interval.gaps.some(gap));
}

/** Proposals for review only. Audio and arm motion can support a change but cannot create a hit on their own. */
export function detectVisualContacts(input: ContactInputs, width: number, fusion: boolean): readonly ContactEvent[] {
  const { flight, play } = input;
  const points = flight.map(observed);
  const proposals: { event: ContactEvent; score: number }[] = [];
  let quietFromUs = flight[0]?.timeUs ?? 0;
  for (let i = 0; i + 2 < flight.length; i++) {
    const center = points[i];
    const frame = flight[i];
    if (frame.cutBefore || !frame.offset || (i > 0 && (frame.timeUs <= flight[i - 1].timeUs
      || frame.timeUs - flight[i - 1].timeUs > maxGapUs))) quietFromUs = frame.timeUs;
    if (!center) continue;
    const { timeUs, frameId } = center;
    const preparationUs = timeUs - quietFromUs;
    quietFromUs = timeUs;
    const after = points[i + 1], end = points[i + 2];
    if (!after || !end || !departure(center, after, end, width) || !duringPlay(timeUs, play)) continue;
    const outgoing = motion(center, end, width);
    if (outgoing.speed < 0.11) continue;
    const before = points[i - 1], start = points[i - 2];
    const hasIncoming = start && before && continuous(start, before) && continuous(before, center)
      && start.segment === before.segment && before.segment === center.segment;
    if (!hasIncoming && (!fusion || preparationUs < 600_000)) continue;
    const player = fusion ? contactLocation(center, input.players, input.court) : null;
    const audio = fusion && input.audio?.some((at) => Math.abs(at - timeUs) <= 40_000);
    const cue = fusion && input.cues?.some((candidate) => Math.abs(candidate.timeUs - timeUs) <= 45_000);
    const supported = !!(cue || (player && audio));
    const evidence = [
      ...(player ? ['In reach of tracked player'] : []),
      ...(audio ? ['Synchronized audio transient'] : []),
      ...(cue ? ['Nearby contact proposal'] : []),
    ];
    let score = 0;
    if (hasIncoming) {
      const incoming = motion(start, center, width);
      if (incoming.speed < 0.075) continue;
      const cosine = (incoming.x * outgoing.x + incoming.y * outgoing.y) / (incoming.speed * outgoing.speed);
      const acceleration = outgoing.speed / incoming.speed;
      // Conservative bounce rejection and an immediate kink check avoid rewarding a rolling turn.
      if (incoming.y > 0.12 && outgoing.y < -0.07 && acceleration < 0.85 && !player) continue;
      const arrival = motion(before, center, width);
      const departure = motion(center, after, width);
      const change = Math.hypot(arrival.x - departure.x, arrival.y - departure.y);
      if (change < Math.max(0.1, 0.5 * Math.max(incoming.speed, outgoing.speed))) continue;
      if (cosine <= (supported ? 0.65 : 0.15)) evidence.unshift('Observed flight reversal');
      else if (acceleration > (supported ? 1.8 : 2.8)) evidence.unshift('Observed acceleration');
      else continue;
      score = 1 - cosine + Math.min(change, 2) + (supported ? 0.5 : 0);
    } else {
      if (!cue || !player?.service || outgoing.y >= 0 || !i) continue;
      evidence.unshift('Departing shuttle after service preparation');
      score = 2;
    }
    const event: ContactEvent = {
      timeUs, frameId, earliestUs: Math.round((flight[i - 1].timeUs + timeUs) / 2),
      latestUs: Math.round((after.timeUs + timeUs) / 2), kind: hasIncoming ? 'return' : 'serve',
      side: player?.side ?? null, confidence: supported && player ? 'high' : 'medium', evidence,
    };
    const previous = proposals.at(-1);
    if (previous && timeUs - previous.event.timeUs < 85_000) {
      if (score > previous.score) proposals[proposals.length - 1] = { score, event };
    } else proposals.push({ score, event });
  }
  return proposals.map(({ event }) => event);
}

/** A deliberately image-space, view-dependent rule baseline for labelled comparisons. */
export function classifyShots(events: readonly ContactEvent[], track: readonly ShuttleTrackSample[],
  width: number, smashThreshold: number): readonly ShotClass[] {
  const byFrame = new Map(track.map((row, i) => [row.frameId, i]));
  return events.map(({ frameId, timeUs, side, kind }, n): ShotClass => {
    const result = (kind: ShotClass['kind'], explanation: string): ShotClass =>
      ({ frameId, timeUs, side, kind, qualification: 'development', evidence: [explanation] });
    const index = byFrame.get(frameId);
    if (index === undefined || track[index].timeUs !== timeUs) return result('unknown', 'Missing contact frame');
    if (kind === 'serve') return result('serve', 'Supported service departure');
    const pivot = observed(track[index]);
    if (!pivot) return result('unknown', 'Contact position unavailable');
    let last = pivot;
    let samples = 1;
    const stop = Math.min(timeUs + 120_000, events[n + 1]?.timeUs ?? Infinity);
    for (let i = index + 1; i < track.length && track[i].timeUs < stop; i++) {
      const next = observed(track[i]);
      if (!next || !continuous(last, next) || (samples > 1 && next.segment !== last.segment)) break;
      if (samples === 2 && !departure(pivot, last, next, width)) break;
      last = next;
      samples++;
    }
    if (samples < 3 || last.timeUs - timeUs < 32_000) return result('unknown', 'Insufficient observed departure');
    const vector = motion(pivot, last, width);
    if (vector.speed < 0.08) return result('unknown', 'Motion unresolved');
    const down = vector.y / vector.speed;
    if (down > 0.28) {
      if (vector.speed >= smashThreshold) return result('smash', 'Steep, fast image departure');
      if (vector.speed >= 0.55 * smashThreshold) return result('half-smash', 'Steep, moderate image departure');
      return result('drop', 'Slow downward image departure');
    }
    if (down < -0.45 && vector.speed >= 0.3) return result('clear', 'Sustained upward image departure');
    if (Math.abs(down) <= 0.25 && vector.speed >= 0.35) return result('drive', 'Fast horizontal image departure');
    return result('other', 'Visible departure outside the rule thresholds');
  });
}

/** Source-linked union of windows. Scan each source frame at most once, even with overlapping cues. */
export function refinementFrames(frames: readonly IndexedFrame[], proposals: readonly ContactCandidate[],
  beforeUs: number, afterUs: number): readonly IndexedFrame[] | null {
  const times = new Map(frames.map((frame) => [frame.id, frame.presentationUs]));
  if (proposals.some(({ frameId, timeUs }) => times.get(frameId) !== timeUs)) return null;
  const sorted = proposals.map(({ timeUs }) => timeUs).sort((a, b) => a - b);
  let i = 0;
  return frames.filter(({ presentationUs }) => {
    while (i < sorted.length && sorted[i] + afterUs < presentationUs) i++;
    return i < sorted.length && sorted[i] - beforeUs <= presentationUs;
  });
}

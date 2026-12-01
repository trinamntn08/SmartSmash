import type { CourtAlignment } from '../../src/analysis/court/court-alignment';
import { courtMidpointY, doublesCourt } from '../../src/analysis/court/court-geometry';
import { mapQuad, type Point, type Quad } from '../../src/geometry/projective';
import { trackPlayers } from '../../src/analysis/players/track-players';
import type { TrackedPlayers } from '../../src/analysis/players/track-players';
import { playerTrailDurationUs } from '../../src/analysis/players/player-movement';
import { activePlayAt } from '../../src/analysis/rally/active-play';
import type { ActivePlayAnalysis } from '../../src/analysis/rally/active-play';
import { analyzeActivePlay } from '../../src/analysis/rally/analyze-active-play';
import { recordingSpeedIndex, shotCountAt, speedAt } from '../../src/analysis/rally/replay-measurements';
import { openPresentationMedia } from '../../src/media/local-media';

interface NativeCourt {
  readonly width: number;
  readonly height: number;
  readonly nativeFrameCount?: number;
  readonly corners: Quad<readonly [number, number]>;
  readonly alignment?: CourtAlignment;
  readonly netY?: number;
}

type Metric = readonly [display: string, reason?: string];
type MetricRun = readonly [index: number, ...metric: Metric];
type Report = (part: Record<string, unknown>) => void;

function metricRuns(timesUs: readonly number[], at: (timeUs: number) => Metric) {
  const runs: MetricRun[] = [];
  timesUs.forEach((timeUs, index) => {
    const [display, reason] = at(timeUs);
    const last = runs.at(-1);
    if (!last || last[1] !== display || last[2] !== reason) runs.push([index, display, reason]);
  });
  return runs;
}

function clockMetric(active: ActivePlayAnalysis, timeUs: number): Metric {
  const view = activePlayAt(active, timeUs);
  if (view.status === 'unavailable') return ['Unavailable', view.reason];
  if (view.status === 'analyzing') return ['Analyzing…'];
  const tenths = Math.floor(view.seconds * 10 + 1e-8);
  const minutes = String(Math.floor(tenths / 600)).padStart(2, '0');
  const seconds = String(Math.floor(tenths / 10) % 60).padStart(2, '0');
  const display = `${minutes}:${seconds}.${tenths % 10}`;
  return view.status === 'uncertain' ? [`~${display}`, 'Gaps may contain additional play.'] : [display];
}

function shotMetric(active: ActivePlayAnalysis, timeUs: number): Metric {
  const contacts = active.contacts;
  if (active.unavailableReason) return ['Unavailable', active.unavailableReason];
  if (!contacts && active.complete) return ['Unavailable', 'Contact evidence was unavailable.'];
  if (contacts?.qualification === 'development') {
    if (contacts.reviewedThroughUs === null || timeUs > contacts.reviewedThroughUs) {
      return contacts.complete ? ['Unavailable', 'Contact analysis did not reach this frame.'] : ['Analyzing…'];
    }
    const index = contacts.events.findIndex((event) => event.timeUs > timeUs);
    const count = index < 0 ? contacts.events.length : index;
    const partial = contacts.partialFromUs !== null && timeUs >= contacts.partialFromUs;
    if (!count && partial) return ['Unavailable', 'Too little contact evidence through this frame.'];
    return [`~${count}`, 'Shots are experimental contact estimates.'];
  }
  const view = shotCountAt(contacts, timeUs);
  if (view.status === 'unavailable') return ['Unavailable', view.reason];
  if (view.status === 'analyzing') return ['Analyzing…'];
  return view.status === 'partial' ? [`${view.count} partial`, 'Gaps may contain additional shots.'] : [String(view.count)];
}

function movementSeries(preview: TrackedPlayers) {
  const coordinates = ({ x, y }: Point) => [x, y];
  return {
    startUs: preview.startUs, endUs: preview.endUs, trailDurationUs: playerTrailDurationUs,
    tracks: preview.tracks.tracks.map(({ id, name, marks, edges }) => ({
      id, name, marks: marks.map(({ time, pointM, headPx }) => [time, pointM && coordinates(pointM), headPx && coordinates(headPx)]),
      edges: edges.map(({ fromTime, toTime, distanceM, earlierDistanceM, earlierTimeUs, from, to, heads }) =>
        [fromTime, toTime, distanceM, earlierDistanceM, earlierTimeUs, coordinates(from), coordinates(to), heads?.map(coordinates)]),
    })),
  };
}

export async function analyzeNativeReplay(recording: File, native: NativeCourt, report: Report) {
  const controller = new AbortController();
  const { signal } = controller;
  const result = await openPresentationMedia(recording, signal);
  if (!result.ok) throw new Error(result.issue.message);
  const media = result.value;
  try {
    if (media.timeline !== 'presentation' || media.geometry.width !== native.width || media.geometry.height !== native.height
      || (native.nativeFrameCount && media.index.frames.length !== native.nativeFrameCount)) {
      throw new Error('Replay analysis could not match the native video frame index.');
    }
    const corners = mapQuad(native.corners, ([x, y]) => ({ x, y }));
    const court = { status: 'detected' as const, corners, lines: [], alignment: native.alignment, netY: native.netY };
    const timesUs = media.index.frames.map(({ presentationUs }) => presentationUs);
    const speed = recordingSpeedIndex(media.index.frames);
    const courtMap = { width: doublesCourt.widthM, length: doublesCourt.lengthM, netY: native.netY ?? courtMidpointY };
    report({ timesUs, courtMap, speed: metricRuns(timesUs, (timeUs) => {
      const view = speedAt(speed, timeUs);
      if (view.status === 'unavailable') return ['Unavailable', view.reason];
      if (view.status === 'analyzing') return ['Analyzing…'];
      return view.status === 'measured' ? [`${Math.round(view.kmh)} km/h`] : ['—'];
    }) });

    let updated = -Infinity;
    const active = analyzeActivePlay(media, court, (snapshot) => {
      const now = performance.now();
      if (!snapshot.complete && now - updated < 1000) return;
      updated = now;
      report({ elapsed: metricRuns(timesUs, (time) => clockMetric(snapshot, time)),
        shots: metricRuns(timesUs, (time) => shotMetric(snapshot, time)) });
    }, signal).catch(() => { report({ activeFailed: true }); });
    const players = trackPlayers(media, court, ({ fraction, preview }) => {
      report({ tracking: Math.round(fraction * 100), ...(preview && { distances: movementSeries(preview) }) });
    }, signal).then((tracked) => {
      report({ tracking: null, distances: tracked.status === 'tracked' ? movementSeries(tracked) : null });
    }).catch(() => { report({ tracking: null, distances: null }); });
    await Promise.all([active, players]);
  } finally {
    controller.abort();
    media.dispose();
  }
}

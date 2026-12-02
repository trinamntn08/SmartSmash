import type { ShuttleTrackSample } from '../../flow/badminton';
import type { TrackedPlayers } from '../players/assemble-player-tracks';
import { playerMovementAt } from '../players/player-movement';
import { hasAudioTransient } from '../../media/audio-transients';
import { createActivePlayAccumulator, type ActivePlayAnalysis } from './active-play';
import { buildContactAnalysis, returnContact } from './contact-evidence';
import type { ContactEvent } from './replay-measurements';

export function contactsFromShuttleTrack(
  rows: readonly ShuttleTrackSample[], players: TrackedPlayers, audio: readonly number[], sourceScale: number,
): readonly ContactEvent[] {
  const paths = new Map<number, { x: number; y: number; frameId: string; timeUs: number }[]>();
  for (const { point, offset, segment, frameId, timeUs } of rows) {
    if (!point || !offset || segment === null) continue;
    let path = paths.get(segment);
    if (!path) paths.set(segment, path = []);
    path.push({ x: (point.x - offset.x) * sourceScale, y: (point.y - offset.y) * sourceScale, frameId, timeUs });
  }
  const events: ContactEvent[] = [];
  for (const path of paths.values()) {
    for (let pivot = 2; pivot + 2 < path.length; pivot++) {
      const { timeUs, x, y } = path[pivot];
      if (timeUs < players.startUs || timeUs > players.endUs || !hasAudioTransient(audio, timeUs)) continue;
      const nearPlayer = playerMovementAt(players.tracks, players.startUs, timeUs).some(({ pointPx, headPx }) => {
        if (!pointPx || !headPx) return false;
        const height = (pointPx.y - headPx.y) * sourceScale;
        const aboveFeet = pointPx.y * sourceScale - y;
        return height > 0 && Math.abs(x - pointPx.x * sourceScale) <= 0.72 * height
          && aboveFeet >= 0.18 * height && aboveFeet <= 1.25 * height;
      });
      if (!nearPlayer) continue;
      const event = returnContact(path, pivot, { side: 'near', playerMotion: false, audio: true });
      if (event) events.push(event);
    }
  }
  return events.sort((a, b) => a.timeUs - b.timeUs);
}

export function ralliesFromShuttleTrack(rows: readonly ShuttleTrackSample[], contacts?: readonly ContactEvent[]): ActivePlayAnalysis {
  const play = createActivePlayAccumulator();
  let segment: number | null = null;
  for (const { timeUs, frameId, point, cutBefore, segment: nextSegment } of rows) {
    const changedSegment = nextSegment !== null && segment !== null && nextSegment !== segment;
    if (cutBefore || changedSegment) {
      play.observe({ timeUs, frameId, visibility: 'cut' });
      segment = null;
      continue;
    }
    play.observe({ timeUs, frameId, visibility: point ? 'reviewable' : 'unresolved', shuttle: point ? true : undefined });
    if (nextSegment !== null) segment = nextSegment;
  }
  const snapshot = play.snapshot(true, false);
  return {
    ...snapshot,
    intervals: snapshot.intervals.map((interval) => ({ ...interval, realDurationSeconds: null })),
    timeBasis: 'presentation-only',
    ...(contacts && { contacts: buildContactAnalysis(snapshot, contacts) }),
  };
}

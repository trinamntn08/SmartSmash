import type { Point } from '../../src/geometry/projective';
import { createCourtFrameAligner } from '../../src/analysis/court/court-alignment';
import type { FlowRun } from '../../src/analysis/flow/contracts';
import { playerMovementAt } from '../../src/analysis/players/player-movement';
import { openPresentationMedia } from '../../src/media/local-media';
import type { PlayerObservation } from '../player-benchmark';

export async function collectFlowObservations(recording: File, runs: readonly [FlowRun, FlowRun], frameNumbers: readonly number[]) {
  const opened = await openPresentationMedia(recording);
  if (!opened.ok) throw new Error(opened.issue.message);
  const media = opened.value;
  try {
    if (media.timeline !== 'presentation') throw new Error('Use an unmodified presentation recording.');
    const [a] = runs;
    const { frames, clip } = media.index;
    if (clip.sourceSha256 !== a.source.sourceSha256 || clip.trackId !== a.source.trackId
      || media.framingId !== a.source.framingId || media.byteLength !== a.source.byteLength) {
      throw new Error('This recording does not match the two flow runs.');
    }
    const size = { width: media.geometry.width, height: media.geometry.height };
    const court = a.court?.status === 'detected' ? a.court : null;
    const align = court?.alignment ? createCourtFrameAligner(court.alignment, size.width, size.height) : null;
    const offsets = new Map(a.alignment?.map(({ frameId, offset }) => [frameId, offset]));
    const points = [new Array<PlayerObservation>(), new Array<PlayerObservation>()] as const;
    for (const frameNumber of [...new Set([...frameNumbers, frames.length])].sort((a, b) => a - b)) {
      const { id, presentationUs } = frames[frameNumber - 1] ?? {};
      if (!id || presentationUs === undefined) throw new Error(`Unknown presentation frame ${frameNumber}.`);
      let offset: Point | null = offsets.get(id) ?? null;
      if (!offsets.has(id)) {
        if (align) {
          const bitmap = await media.readFrame(id);
          try { offset = align(bitmap); } finally { bitmap.close(); }
        } else if (court) {
          offset = { x: 0, y: 0 };
        }
      }
      for (const [index, run] of runs.entries()) {
        const tracked = run.players?.status === 'tracked' ? run.players : undefined;
        const valid = tracked && presentationUs >= tracked.startUs && presentationUs <= tracked.endUs;
        const players = valid ? playerMovementAt(tracked.tracks, tracked.startUs, presentationUs) : [];
        points[index].push({ ...size, frameNumber, frameId: id, timeUs: presentationUs,
          players: players.map((player) => ({
            track: String(player.id),
            image: offset && player.pointPx ? { x: player.pointPx.x + offset.x, y: player.pointPx.y + offset.y } : null,
            court: offset ? player.pointM : null,
            distanceM: player.distanceM,
            coveragePercent: player.coverage === null ? null : player.coverage * 100,
          })),
        });
      }
    }
    return { points, finalFrame: frames.length };
  } finally {
    media.dispose();
  }
}

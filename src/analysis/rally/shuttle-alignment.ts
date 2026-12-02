import type { CourtAlignment } from '../badminton';
import { createCourtFrameAligner } from '../court/court-alignment';
import { detectVideoCuts } from '../players/player-image-evidence';

export function createShuttleFrameAlignment(alignment: CourtAlignment | undefined, width: number, height: number) {
  const align = alignment && createCourtFrameAligner(alignment, width, height);
  const isCut = detectVideoCuts();
  let fixedCourtLost = false;
  let offset = align ? null : { x: 0, y: 0 };
  return (image: CanvasImageSource) => {
    let cutBefore = isCut(image);
    if (align) {
      const next = align(image);
      if (offset && next && Math.hypot(next.x - offset.x, next.y - offset.y) > 3.5) cutBefore = true;
      offset = next;
    } else if (cutBefore) {
      fixedCourtLost = true;
    }
    if (fixedCourtLost) offset = null;
    return { offset, cutBefore };
  };
}

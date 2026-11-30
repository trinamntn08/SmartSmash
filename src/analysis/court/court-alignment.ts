import type { Point } from '../../geometry/projective';
import { lineProbes, type LineProbe } from './court-image-evidence';

export interface CourtAlignment {
  readonly width: number;
  readonly height: number;
  readonly along: readonly LineProbe[];
  readonly across: readonly LineProbe[];
  readonly darkMarkings?: true;
}

export function buildCourtAlignment(
  width: number, height: number, ridges: Float32Array, lines: readonly (readonly [Point, Point])[],
  darkMarkings = false,
): CourtAlignment | null {
  const along: LineProbe[] = [];
  const across: LineProbe[] = [];
  for (const [index, line] of lines.entries()) {
    const probes = index >= 4 && index < 10 ? across : along;
    probes.push(...lineProbes(line, ridges, width, height, 11));
  }
  if (along.length < 9 || across.length < 9) return null;
  return { width, height, along, across, ...(darkMarkings && { darkMarkings: true }) };
}

/** A small translation must preserve both families of floor markings. */
export function findCourtOffset(
  { width, height, along, across, darkMarkings }: CourtAlignment, image: Uint8Array, previous?: Point,
): Point | null {
  const maxX = Math.ceil(width * 0.03);
  const maxY = Math.ceil(height * 0.03);
  let bestScore = -Infinity;
  let bestX = 0;
  let bestY = 0;

  function support(probes: readonly LineProbe[], dx: number, dy: number) {
    let supported = 0;
    for (const { x, y, side } of probes) {
      const px = x + dx;
      const py = y + dy;
      if (px < 4 || px >= width - 4 || py < 4 || py >= height - 4) continue;
      const center = py * width + px;
      const a = image[center - side];
      const b = image[center + side];
      const contrast = darkMarkings ? Math.min(a, b) - image[center] : image[center] - Math.max(a, b);
      if (contrast >= 8) supported++;
    }
    return supported / probes.length;
  }

  function consider(dx: number, dy: number) {
    const long = support(along, dx, dy);
    if (long < 0.26) return;
    const cross = support(across, dx, dy);
    const combined = (long + cross) / 2;
    if (cross < 0.26 || combined < 0.40) return;
    const score = combined - 0.001 * (Math.abs(dx) + Math.abs(dy));
    if (score <= bestScore) return;
    bestScore = score;
    bestX = dx;
    bestY = dy;
  }

  // Continuous playback usually needs only a few nearby offsets. Seek and reframing can use the full search.
  if (previous) {
    for (let dy = Math.max(-maxY, previous.y - 2); dy <= Math.min(maxY, previous.y + 2); dy++) {
      for (let dx = Math.max(-maxX, previous.x - 2); dx <= Math.min(maxX, previous.x + 2); dx++) consider(dx, dy);
    }
    if (bestScore >= 0.74) return { x: bestX, y: bestY };
  }
  for (let dy = -maxY; dy <= maxY; dy++) {
    for (let dx = -maxX; dx <= maxX; dx++) consider(dx, dy);
  }
  return bestScore === -Infinity ? null : { x: bestX, y: bestY };
}

export function readCourtLuminance(pixels: Uint8ClampedArray, luminance: Uint8Array): void {
  for (let index = 0; index < luminance.length; index++) {
    const offset = index * 4;
    luminance[index] = (54 * pixels[offset] + 183 * pixels[offset + 1] + 19 * pixels[offset + 2]) >> 8;
  }
}

export function createCourtFrameAligner(alignment: CourtAlignment, sourceWidth: number, sourceHeight: number) {
  const { width, height } = alignment;
  const rows = [...alignment.along, ...alignment.across].map(({ y }) => y);
  const margin = Math.ceil(height * 0.03) + 4;
  const top = Math.max(0, Math.min(...rows) - margin);
  const bottom = Math.min(height, Math.max(...rows) + margin + 1);
  const canvas = new OffscreenCanvas(width, bottom - top);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const luminance = new Uint8Array(width * height);
  const floor = luminance.subarray(top * width, bottom * width);
  let previous: Point | undefined;
  return (source: CanvasImageSource): Point | null => {
    if (!context) return null;
    context.drawImage(source, 0, -top, width, height);
    readCourtLuminance(context.getImageData(0, 0, width, canvas.height).data, floor);
    const offset = findCourtOffset(alignment, luminance, previous);
    previous = offset ?? undefined;
    return offset && { x: offset.x * sourceWidth / width, y: offset.y * sourceHeight / height };
  };
}

import type { Point } from '../../geometry/projective';

export interface CourtEvidence {
  readonly width: number;
  readonly height: number;
  readonly samples: readonly Uint8Array[];
}

export interface ImageLine {
  readonly x: number;
  readonly y: number;
  readonly offset: number;
}

const vicinity = [-2, -1, 0, 1, 2].flatMap((y) => [-2, -1, 0, 1, 2]
  .map((x) => ({ x, y, weight: 1 - 0.15 * Math.hypot(x, y) })));

function lineContrast(center: number, first: number, second: number): number {
  // A marking must be brighter than both neighbours or darker than both.
  const bright = center >= 85 ? center - Math.max(first, second) : 0;
  const dark = Math.min(first, second) - center;
  return Math.max(bright, dark);
}

export function buildCourtEvidence({ width, height, samples }: CourtEvidence) {
  const image = new Uint8Array(width * height);
  const motion = new Float32Array(image.length);
  const values = new Uint8Array(samples.length);
  for (let pixel = 0; pixel < image.length; pixel++) {
    for (let index = 0; index < samples.length; index++) values[index] = samples[index][pixel];
    values.sort();
    const middle = values[Math.floor(values.length / 2)];
    image[pixel] = middle;
    let changed = 0;
    for (const value of values) changed += Math.min(35, Math.max(0, Math.abs(value - middle) - 13));
    motion[pixel] = changed / (35 * values.length);
  }

  const ridges = new Float32Array(image.length);
  const offsets = [1, 2, 4].flatMap((step) => [step, step * width, step * (width + 1), step * (width - 1)]);
  for (let y = 4; y < height - 4; y++) {
    for (let x = 4; x < width - 4; x++) {
      const pixel = y * width + x;
      const center = image[pixel];
      let contrast = 0;
      for (const offset of offsets) {
        contrast = Math.max(contrast, lineContrast(center, image[pixel - offset], image[pixel + offset]));
      }
      ridges[pixel] = Math.min(1, Math.max(0, (contrast - 5) / 28));
    }
  }

  const proximity = new Float32Array(image.length);
  const nearby = vicinity.map(({ x, y, weight }) => ({ offset: y * width + x, weight }));
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const pixel = y * width + x;
      let best = ridges[pixel];
      for (const { offset, weight } of nearby) best = Math.max(best, ridges[pixel + offset] * weight);
      proximity[pixel] = best;
    }
  }
  return { width, height, ridges, proximity, motion };
}

/** Check that enough of the fitted markings recur at the same pixels across the sampled clip. */
export function hasStableLines(
  { width, height, samples }: CourtEvidence, ridges: Float32Array, lines: readonly (readonly [Point, Point])[],
): boolean {
  const probes: { readonly center: number; readonly side: number }[] = [];
  for (const [first, second] of lines) {
    const dx = second.x - first.x;
    const dy = second.y - first.y;
    const length = Math.hypot(dx, dy);
    const stepX = dy / length;
    const stepY = -dx / length;
    const side = Math.round(3.5 * stepX) + Math.round(3.5 * stepY) * width;
    const steps = Math.ceil(length / 8);
    for (let index = 0; index < steps; index++) {
      const fraction = (index + 0.5) / steps;
      const x = Math.round(first.x + dx * fraction);
      const y = Math.round(first.y + dy * fraction);
      if (x < 6 || x >= width - 6 || y < 6 || y >= height - 6) continue;
      let center = y * width + x;
      for (const direction of [-2, -1, 1, 2]) {
        const nearby = (y + Math.round(stepY * direction)) * width + x + Math.round(stepX * direction);
        if (ridges[nearby] > ridges[center]) center = nearby;
      }
      if (ridges[center] >= 0.27) probes.push({ center, side });
    }
  }
  if (probes.length < 18) return false;
  return samples.every((sample) => {
    let supported = 0;
    for (const { center, side } of probes) {
      if (lineContrast(sample[center], sample[center - side], sample[center + side]) >= 8) supported++;
    }
    return supported >= probes.length * 0.38;
  });
}

const normalCount = 360;
const normals = Array.from({ length: normalCount }, (_, index) => {
  const angle = Math.PI * index / normalCount;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});

export function findLines(ridges: Float32Array, width: number, height: number): ImageLine[] {
  const radius = Math.ceil(Math.hypot(width, height));
  const binCount = radius * 2 + 1;
  // Pool several height ranges so short far-court lines can compete with long foreground lines.
  const ranges = [[0.19, 1], [0.45, 0.74], [0.22, 0.51], [0.67, 1]] as const;
  const accumulators = ranges.map(() => new Float32Array(binCount * normalCount));
  const rowVotes = Array.from({ length: height }, (_, row) => accumulators.filter((_, index) => {
    const [start, end] = ranges[index];
    return row >= start * height && row < end * height;
  }));
  for (let pixel = 0; pixel < ridges.length; pixel++) {
    const strength = ridges[pixel];
    if (strength < 0.18) continue;
    const row = Math.floor(pixel / width);
    const accumulatorsAtRow = rowVotes[row];
    if (accumulatorsAtRow.length === 0) continue;
    const x = pixel % width - width / 2;
    const y = row - height / 2;
    for (let index = 0; index < normals.length; index++) {
      const normal = normals[index];
      const bin = radius + Math.round(normal.x * x + normal.y * y);
      for (const votes of accumulatorsAtRow) votes[index * binCount + bin] += strength;
    }
  }

  type Peak = { readonly index: number; readonly offset: number; readonly votes: number };
  const chosen: Peak[] = [];
  const limits = [26, 14, 6, 6];
  for (const [rangeIndex, votes] of accumulators.entries()) {
    const peaks: Peak[] = [];
    for (let index = 0; index < normalCount; index++) {
      for (let bin = 1; bin < binCount - 1; bin++) {
        const position = index * binCount + bin;
        const strength = votes[position];
        if (strength < Math.max(5, width * 0.013) || strength < votes[position - 1] || strength < votes[position + 1]) continue;
        peaks.push({ index, offset: bin - radius, votes: strength });
      }
    }
    peaks.sort((left, right) => right.votes - left.votes);

    const limit = chosen.length + limits[rangeIndex];
    for (const peak of peaks) {
      if (chosen.some((earlier) => {
        const delta = Math.abs(earlier.index - peak.index);
        const opposite = delta > normalCount / 2;
        const angle = opposite ? normalCount - delta : delta;
        return angle <= 3 && Math.abs(peak.offset - (opposite ? -earlier.offset : earlier.offset)) <= 4;
      })) continue;
      chosen.push(peak);
      if (chosen.length === limit) break;
    }
  }
  return chosen.map(({ index, offset }) => {
    const { x, y } = normals[index];
    return { x, y, offset: offset + x * width / 2 + y * height / 2 };
  });
}

export function intersect(first: ImageLine, second: ImageLine): Point | null {
  const determinant = first.x * second.y - first.y * second.x;
  if (Math.abs(determinant) < 0.14) return null;
  return {
    x: (first.offset * second.y - first.y * second.offset) / determinant,
    y: (first.x * second.offset - first.offset * second.x) / determinant,
  };
}

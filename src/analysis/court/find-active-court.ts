import { distance, fitHomography, mapQuad, projectPoint, sameFiniteSide, type Point, type Quad } from '../../geometry/projective';
import { buildCourtAlignment, findCourtOffset, type CourtAlignment } from './court-alignment';
import { estimateCourtCamera } from './court-camera';
import { buildCourtEvidence, findLines, focusOnFloor, hasStableLines, intersect, type CourtEvidence } from './court-image-evidence';
import { doublesCourt } from './court-geometry';
import { findCourtNet } from './court-net';

export type AutomaticCourtResult =
  | { readonly status: 'detected'; readonly corners: Quad<Point>; readonly lines: readonly (readonly [Point, Point])[];
    readonly alignment?: CourtAlignment;
    /** Observed net floor position in metres along the fitted court's length. */
    readonly netY?: number;
    /** Left base, left top, right top, and right base in image pixels. */
    readonly net?: Quad<Point> }
  | { readonly status: 'unavailable'; readonly reason: 'insufficient-evidence' | 'ambiguous-court' };

type FloorFit =
  | (Extract<AutomaticCourtResult, { status: 'detected' }> & { readonly markingScore: number })
  | Extract<AutomaticCourtResult, { status: 'unavailable' }>;

const minimumDarkMarkingScore = 0.65;
const { widthM, lengthM } = doublesCourt;
const sidelines = [0, 0.46, widthM - 0.46, widthM];
const crossLines = [0, 0.76, lengthM / 2 - 1.98, lengthM / 2 + 1.98, lengthM - 0.76, lengthM];
const outline: Quad<Point> = [{ x: 0, y: 0 }, { x: widthM, y: 0 }, { x: widthM, y: lengthM }, { x: 0, y: lengthM }];
const square: Quad<Point> = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
const floorLines: (readonly [Point, Point])[] = [
  ...sidelines.map((x) => [{ x, y: 0 }, { x, y: lengthM }] as const),
  ...crossLines.map((y) => [{ x: 0, y }, { x: widthM, y }] as const),
  [{ x: widthM / 2, y: 0 }, { x: widthM / 2, y: crossLines[2] }],
  [{ x: widthM / 2, y: crossLines[3] }, { x: widthM / 2, y: lengthM }],
];

function lineIntervals(coordinates: readonly number[], minimumSpan: number) {
  return coordinates.flatMap((start, index) => coordinates.slice(index + 1)
    .filter((end) => end - start >= minimumSpan)
    .map((end) => ({ start, span: end - start })));
}

const templateFits = lineIntervals(sidelines, 4).flatMap((x) => lineIntervals(crossLines, 6)
  .map((y) => {
    const normalize = (point: Point) => ({ x: (point.x - x.start) / x.span, y: (point.y - y.start) / y.span });
    return {
      aspect: x.span / y.span,
      corners: mapQuad(outline, normalize),
      lines: floorLines.map(([from, to]) => [normalize(from), normalize(to)] as const),
    };
  }));

function lineSupport(from: Point, to: Point, proximity: Float32Array, width: number, height: number, steps: number): number {
  let score = 0;
  let covered = 0;
  for (let index = 0; index < steps; index++) {
    const fraction = (index + 0.5) / steps;
    const x = Math.round(from.x + (to.x - from.x) * fraction);
    const y = Math.round(from.y + (to.y - from.y) * fraction);
    if (x < 2 || x >= width - 2 || y < 2 || y >= height - 2) continue;
    score += proximity[y * width + x];
    covered++;
  }
  return covered === 0 ? 0 : score / Math.max(steps * 0.55, covered);
}

function shapeIsPlausible([left, right, farRight, farLeft]: Quad<Point>, width: number, height: number): boolean {
  if (left.x >= right.x || farLeft.x >= farRight.x) return false;
  if (left.y < farLeft.y + height * 0.015 || right.y < farRight.y + height * 0.015) return false;
  const depth = (left.y + right.y - farLeft.y - farRight.y) / 2;
  if (depth < height * 0.08 || (left.y + right.y) / 2 < height * 0.53) return false;
  const nearWidth = distance(left, right);
  const farWidth = distance(farLeft, farRight);
  if (nearWidth < width * 0.17 || farWidth < width * 0.085 || farWidth > nearWidth * 1.08) return false;
  if (nearWidth > farWidth * 5 || depth > nearWidth * 2.4) return false;
  const leftLength = distance(left, farLeft);
  const rightLength = distance(right, farRight);
  if (Math.max(leftLength, rightLength) > Math.min(leftLength, rightLength) * 3.2) return false;
  return [left, right, farRight, farLeft].every(({ x, y }) =>
    x >= -width * 0.34 && x <= width * 1.34 && y >= height * 0.04 && y <= height * 1.34);
}

function activity(corners: Quad<Point>, motion: Float32Array, width: number, height: number): number {
  const transform = fitHomography(square, corners);
  if (!transform) return 0;
  let score = 0;
  let count = 0;
  // Sample just inside the floor edges, including the volume immediately above the floor.
  for (let i = 1; i < 15; i++) {
    for (let j = 1; j < 23; j++) {
      const floor = projectPoint(transform, { x: i / 15, y: j / 23 })!;
      for (const offset of [0, 0.025, 0.05]) {
        const x = Math.round(floor.x);
        const y = Math.round(floor.y - offset * height);
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        score += motion[y * width + x];
        count++;
      }
    }
  }
  return count ? score / count : 0;
}

interface Candidate {
  readonly corners: Quad<Point>;
  readonly score: number;
}

function findCandidates(evidence: ReturnType<typeof buildCourtEvidence>): Candidate[] {
  const { width, height, proximity, ridges } = evidence;
  const lines = findLines(ridges, width, height);
  const intersections = lines.map((first) => lines.map((second) => intersect(first, second)));
  const candidates = new Map<string, Candidate>();
  const support = (first: Point, second: Point, steps: number) => lineSupport(first, second, proximity, width, height, steps);

  for (let a = 0; a < lines.length; a++) {
    for (let b = a + 1; b < lines.length; b++) {
      for (let c = 0; c < lines.length; c++) {
        const one = intersections[a][c];
        const two = intersections[b][c];
        if (!one || !two || Math.abs(one.x - two.x) < width * 0.07) continue;
        for (let d = c + 1; d < lines.length; d++) {
          const four = intersections[a][d];
          const three = intersections[b][d];
          if (!three || !four || Math.abs(three.x - four.x) < width * 0.07) continue;
          const cIsNear = one.y + two.y > three.y + four.y;
          const ordered: Quad<Point> = cIsNear ? [one, two, three, four] : [four, three, two, one];
          const [first, second, third, fourth] = ordered;
          const anchor: Quad<Point> = first.x < second.x ? ordered : [second, first, fourth, third];
          if (!shapeIsPlausible(anchor, width, height)) continue;
          if (anchor.some((point, index) => support(point, anchor[(index + 1) % 4], 12) < 0.19)) continue;
          const transform = fitHomography(square, anchor);
          if (!transform) continue;

          for (const fit of templateFits) {
            const { error: cameraError } = estimateCourtCamera(transform, fit.aspect, width, height);
            if (cameraError > 0.13) continue;
            if (!sameFiniteSide(transform, fit.corners)) continue;
            const corners = mapQuad(fit.corners, (point) => projectPoint(transform, point)!);
            if (!shapeIsPlausible(corners, width, height)) continue;
            let total = 0;
            let supportedSides = 0;
            let supportedCrossLines = 0;
            for (let index = 0; index < fit.lines.length; index++) {
              const [start, end] = fit.lines[index];
              const from = projectPoint(transform, start)!;
              const to = projectPoint(transform, end)!;
              const value = support(from, to, index < 4 ? 22 : 16);
              if (value >= 0.30) {
                if (index < 4) supportedSides++;
                else if (index < 10) supportedCrossLines++;
              }
              total += index < 10 ? value : value * 0.6;
            }
            if (supportedSides < 3 || supportedCrossLines < 3 || total < 4.5) continue;
            const key = corners.map(({ x, y }) => `${Math.round(x / 12)},${Math.round(y / 12)}`).join(';');
            const score = total / 11.2 - cameraError * 0.34;
            if (score > (candidates.get(key)?.score ?? 0)) candidates.set(key, { corners, score });
          }
        }
      }
    }
  }
  return [...candidates.values()].sort((left, right) => right.score - left.score);
}

function sameCourt(first: Quad<Point>, second: Quad<Point>): boolean {
  const width = (distance(first[0], first[1]) + distance(first[2], first[3])) / 2;
  return first.reduce((sum, point, index) => sum + distance(point, second[index]), 0) / 4 < Math.max(width * 0.23, 12);
}

function fitCourt(
  input: CourtEvidence, evidence: ReturnType<typeof buildCourtEvidence>, mode: 'bright' | 'reframed' | 'dark',
): FloorFit {
  const { width, height, motion } = evidence;
  const candidates = findCandidates(evidence);
  if (candidates.length === 0) return { status: 'unavailable', reason: 'insufficient-evidence' };

  const ranked = candidates.filter(({ score }) => score >= candidates[0].score - 0.13).slice(0, 60)
    .map((candidate) => ({ ...candidate, rank: candidate.score + 1.35 * activity(candidate.corners, motion, width, height) }))
    .sort((left, right) => right.rank - left.rank);
  const best = ranked[0];
  const alternative = ranked.find(({ corners }) => !sameCourt(best.corners, corners));
  if (alternative && best.rank - alternative.rank < 0.045) return { status: 'unavailable', reason: 'ambiguous-court' };

  // Motion selects the active court. Within a dark-line court, use the fit with the strongest
  // marking support so a tighter singles boundary does not win by excluding quiet floor.
  const fit = mode === 'dark' ? candidates.find(({ corners }) => sameCourt(best.corners, corners))! : best;
  if (mode === 'dark' && fit.score < minimumDarkMarkingScore) {
    return { status: 'unavailable', reason: 'insufficient-evidence' };
  }
  const transform = fitHomography(outline, fit.corners)!;
  const lines = floorLines.map(([start, end]) => [projectPoint(transform, start)!, projectPoint(transform, end)!] as const);
  if (mode !== 'reframed') {
    if (!hasStableLines(input, evidence.ridges, lines)) return { status: 'unavailable', reason: 'insufficient-evidence' };
    const alignment = buildCourtAlignment(width, height, evidence.ridges, lines, mode === 'dark');
    if (mode === 'dark' && !alignment) return { status: 'unavailable', reason: 'insufficient-evidence' };
    return { status: 'detected', corners: fit.corners, lines, alignment: alignment ?? undefined, markingScore: fit.score };
  }
  const alignment = buildCourtAlignment(width, height, evidence.ridges, lines);
  if (!alignment || !input.samples.every((sample) => findCourtOffset(alignment, sample))) {
    return { status: 'unavailable', reason: 'insufficient-evidence' };
  }
  return { status: 'detected', corners: fit.corners, lines, alignment, markingScore: fit.score };
}

function fitDarkCourt(input: CourtEvidence): FloorFit {
  const dark = { ...input, samples: input.samples.map((sample) => sample.map((value) => 255 - value)) };
  return fitCourt(dark, buildCourtEvidence(dark), 'dark');
}

function findFloorCourt(
  input: CourtEvidence, evidence: ReturnType<typeof buildCourtEvidence>, checkWeakBrightFit: boolean,
): FloorFit {
  const bright = fitCourt(input, evidence, 'bright');
  if (!input.color) return bright;
  if (bright.status === 'detected') {
    if (!checkWeakBrightFit || bright.markingScore >= minimumDarkMarkingScore) return bright;
    const dark = fitDarkCourt(input);
    return dark.status === 'detected' ? dark : bright;
  }
  if (bright.reason === 'ambiguous-court') return bright;
  const floor = focusOnFloor(evidence, input.color);
  const reframed = floor ? fitCourt(input, floor, 'reframed') : bright;
  if (reframed.status === 'detected' || reframed.reason === 'ambiguous-court') return reframed;
  return fitDarkCourt(input);
}

export function findActiveCourt(
  input: CourtEvidence, { checkWeakBrightFit = false }: { readonly checkWeakBrightFit?: boolean } = {},
): AutomaticCourtResult {
  if (input.samples.length < 2) return { status: 'unavailable', reason: 'insufficient-evidence' };
  const evidence = buildCourtEvidence(input);
  const fit = findFloorCourt(input, evidence, checkWeakBrightFit);
  if (fit.status !== 'detected') return fit;
  const { markingScore, ...court } = fit;
  const transform = fitHomography(outline, court.corners)!;
  const net = findCourtNet(transform, evidence.image, input.width, input.height);
  return net ? { ...court, netY: net.y, net: net.points } : court;
}

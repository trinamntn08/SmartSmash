import type { BoundingBox } from '@mediapipe/tasks-vision';
import type { PlayerAppearance } from './player-identity';

function shirtColor(box: BoundingBox, context: OffscreenCanvasRenderingContext2D) {
  const { width, height } = context.canvas;
  const x = Math.round(box.originX + box.width / 2);
  const y = Math.round(box.originY + box.height * 0.34);
  const radius = Math.max(1, Math.min(6, Math.floor(box.width * 0.13)));
  if (x < radius || y < radius || x + radius >= width || y + radius >= height) return null;
  const { data } = context.getImageData(x - radius, y - radius, radius * 2 + 1, radius * 2 + 1);
  const channels = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) channels[channel] += data[i + channel];
  }
  const [red, green, blue] = channels.map((channel) => channel / (255 * data.length / 4));
  return [red, green, blue] as const;
}

function shirtTexture(box: BoundingBox, context: OffscreenCanvasRenderingContext2D): number | null {
  if (box.width < 26 || box.height < 55) return null;
  const left = Math.max(0, Math.round(box.originX + box.width * 0.34));
  const right = Math.min(context.canvas.width, Math.round(box.originX + box.width * 0.66));
  const top = Math.max(0, Math.round(box.originY + box.height * 0.23));
  const bottom = Math.min(context.canvas.height, Math.round(box.originY + box.height * 0.40));
  const floorY = Math.round(box.originY + box.height * 1.06);
  if (right <= left || bottom <= top || floorY >= context.canvas.height) return null;
  const { data: floor } = context.getImageData(left, floorY, right - left, 1);
  let floorGreenRed = 0;
  let floorBlueRed = 0;
  for (let i = 0; i < floor.length; i += 4) {
    floorGreenRed += floor[i + 1] - floor[i];
    floorBlueRed += floor[i + 2] - floor[i];
  }
  floorGreenRed /= floor.length / 4;
  floorBlueRed /= floor.length / 4;

  const { data, width, height } = context.getImageData(left, top, right - left, bottom - top);
  const stride = Math.max(1, Math.round(box.width * 0.022));
  const onCourt = (i: number) => Math.hypot(data[i + 1] - data[i] - floorGreenRed, data[i + 2] - data[i] - floorBlueRed) < 20;
  let contrast = 0;
  let samples = 0;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x + stride < width; x += stride) {
      const i = 4 * (y * width + x);
      const j = i + 4 * stride;
      if (onCourt(i) || onCourt(j)) continue;
      const delta = (data[i] + 2 * data[i + 1] + data[i + 2]) - (data[j] + 2 * data[j + 1] + data[j + 2]);
      contrast += Math.min(60, Math.abs(delta) / 4);
      samples++;
    }
  }
  return samples >= 20 ? contrast / samples / 60 : null;
}

function legDarkness(box: BoundingBox, context: OffscreenCanvasRenderingContext2D): number | null {
  if (box.height < 36 || box.width < 14) return null;
  const x = Math.max(0, Math.round(box.originX + box.width * 0.12));
  const y = Math.max(0, Math.round(box.originY + box.height * 0.70));
  const right = Math.min(context.canvas.width, Math.round(box.originX + box.width * 0.88));
  const bottom = Math.min(context.canvas.height, Math.round(box.originY + box.height * 0.88));
  if (right <= x || bottom <= y) return null;
  const { data } = context.getImageData(x, y, right - x, bottom - y);
  let dark = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (Math.max(data[i], data[i + 1], data[i + 2]) < 104) dark++;
  }
  return dark / (data.length / 4);
}

export function detectVideoCuts() {
  const width = 96;
  const height = 54;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Player tracking could not inspect recording edits.');
  let previous = new Int16Array(width * height);
  let current = new Int16Array(width * height);
  let firstFrame = true;
  let previousChange = 0;
  let previousUpperChange = 0;
  const upperPixels = width * 24;
  return (frame: CanvasImageSource) => {
    context.drawImage(frame, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    let upper = 0;
    let lower = 0;
    for (let i = 0; i < current.length; i++) {
      current[i] = data[4 * i] + 2 * data[4 * i + 1] + data[4 * i + 2];
      const difference = Math.abs(current[i] - previous[i]);
      if (i < upperPixels) upper += difference;
      else lower += difference;
    }
    const change = (upper + lower) / (width * height * 1020);
    // Require a change above the court as well as overall so normal play is less likely to look like an edit.
    const upperChange = upper / (upperPixels * 1020);
    const cut = !firstFrame && change >= 0.017 && upperChange >= 0.011 &&
      change > 2.2 * previousChange && upperChange > 2.2 * previousUpperChange;
    [previous, current] = [current, previous];
    firstFrame = false;
    previousChange = change;
    previousUpperChange = upperChange;
    return cut;
  };
}

export function readPlayerAppearance(
  box: BoundingBox, context: OffscreenCanvasRenderingContext2D, sourceHeightPerPixel: number, projectiveDepth: number,
): PlayerAppearance {
  const height = box.height * sourceHeightPerPixel * projectiveDepth;
  const standingScale = box.originY > 2 && box.height >= 1.5 * box.width && height > 0 ? Math.log(height) : null;
  return { shirt: shirtColor(box, context), legDarkness: legDarkness(box, context),
    shirtTexture: shirtTexture(box, context), standingScale };
}

import type { PresentationReviewMedia } from '../../../media/contracts';
import type { IndexedFrame, Point } from '../../badminton';
import type { Person } from '../../rally/yolo-contact-variants';

export interface YoloBox {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  arms?: Person['arms'];
}

function jpegData(canvas: OffscreenCanvas): Promise<string> {
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.94 }).then(blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  }));
}

/** Convert normalized image evidence to oriented source pixels, including pose landmarks. */
function sourceBox(box: YoloBox, width: number, height: number): YoloBox {
  const { x, y, score } = box;
  if (![x, y, box.width, box.height, score].every(Number.isFinite) || x < 0 || y < 0 ||
      x >= 1 || y >= 1 || box.width <= 0 || box.height <= 0 || x + box.width > 1.00001 || y + box.height > 1.00001 || score < 0 || score > 1) {
    throw new Error('YOLO returned an invalid detection.');
  }
  const point = (p: Point) => {
    if (![p.x, p.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) throw new Error('YOLO returned an invalid pose landmark.');
    return { x: p.x * width, y: p.y * height };
  };
  const arms: YoloBox['arms'] = {};
  for (const side of ['left', 'right'] as const) {
    const arm = box.arms?.[side];
    if (arm) {
      if (!Number.isFinite(arm.confidence) || arm.confidence < 0 || arm.confidence > 1) throw new Error('YOLO returned an invalid pose confidence.');
      arms[side] = { shoulder: point(arm.shoulder), elbow: point(arm.elbow), wrist: point(arm.wrist), confidence: arm.confidence };
    }
  }
  return { x: x * width, y: y * height, width: Math.min(1 - x, box.width) * width,
    height: Math.min(1 - y, box.height) * height, score, ...(box.arms && { arms }) };
}

export async function inferYoloFrames(media: PresentationReviewMedia, frames: readonly IndexedFrame[], model: 'pose' | 'shuttle',
  signal: AbortSignal, onFrame?: (index: number, bitmap: ImageBitmap, boxes: readonly YoloBox[]) => void,
  threshold = model === 'pose' ? 0.25 : 0.15): Promise<readonly (readonly YoloBox[])[]> {
  const { width, height } = media.geometry;
  const scale = Math.min(1, 640 / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not read YOLO frame pixels.');
  const samples: YoloBox[][] = [];
  for (let first = 0; first < frames.length; first += 4) {
    const bitmaps: ImageBitmap[] = [];
    try {
      const images: string[] = [];
      for (const frame of frames.slice(first, first + 4)) {
        signal.throwIfAborted();
        const bitmap = await media.readFrame(frame.id, signal);
        bitmaps.push(bitmap);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        images.push(await jpegData(canvas));
      }
      const response = await fetch('/__smartsmash/flow-yolo', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, threshold, images }), signal,
      });
      if (!response.headers.get('Content-Type')?.includes('application/json')) {
        throw new Error('Open the local SmartFlow launcher to run YOLO models.');
      }
      const result = await response.json() as { boxes?: YoloBox[][]; error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Local YOLO inference failed.');
      if (!Array.isArray(result.boxes) || result.boxes.length !== images.length) {
        throw new Error('YOLO returned an incomplete sample batch.');
      }
      signal.throwIfAborted();
      for (const [i, row] of result.boxes.entries()) {
        const boxes = row.map(box => sourceBox(box, width, height));
        onFrame?.(first + i, bitmaps[i], boxes);
        samples.push(boxes);
      }
    } finally {
      for (const bitmap of bitmaps) bitmap.close();
    }
  }
  return samples;
}

import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
import type { Point, Quad } from '../../geometry/projective';
import { projectPoint } from '../../geometry/projective';
import { hasAudioTransient, readAudioTransients } from '../../media/audio-transients';
import { sameOriginFetch } from '../../media/same-origin-fetch';
import { scanAvc } from '../../media/scan-avc';
import { createActivePlayAccumulator } from './active-play';
import type { ActivePlayMessage, ActivePlayRequest } from './analyze-active-play';
import { buildContactAnalysis } from './contact-evidence';
import type { ContactEvent } from './replay-measurements';
import { createCourtFrameAligner, readCourtLuminance } from '../court/court-alignment';
import { calibrateCourt, doublesCourt } from '../court/court-geometry';
import { detectVideoCuts } from '../players/player-image-evidence';
import { createShuttleEvidence, type ShuttlePlayer } from './shuttle-flight';

self.fetch = sameOriginFetch(self.fetch.bind(self), self.location.href);

function send(message: ActivePlayMessage) {
  self.postMessage(message);
}

function repeatedMotion(width: number, height: number) {
  const observations: boolean[] = [];
  let repeated = 0;
  return (current: Uint8Array, previous: Uint8Array) => {
    let delta = 0;
    let count = 0;
    for (let y = 4; y < height; y += 8) {
      for (let x = 4; x < width; x += 8) {
        const i = y * width + x;
        delta += Math.abs(current[i] - previous[i]);
        count++;
      }
    }
    const change = delta / count;
    if (change < 0.08) {
      repeated++;
      return false;
    }
    if (change < 0.60) {
      repeated = 0;
      return false;
    }
    observations.push(repeated >= 2);
    repeated = 0;
    if (observations.length > 12) observations.shift();
    return observations.length >= 8 && observations.filter(Boolean).length >= 7;
  };
}

async function analyze({ recording, width, height, corners, alignment, assets }: ActivePlayRequest) {
  const scale = Math.min(1, 960 / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('The browser could not read the recording image.');
  const sx = canvas.width / width;
  const sy = canvas.height / height;
  const scaledCorners = corners.map(({ x, y }) => ({ x: x * sx, y: y * sy })) as unknown as Quad<Point>;
  const toCourt = calibrateCourt(scaledCorners);
  const margin = canvas.width * 0.05;
  const left = Math.max(0, Math.floor(Math.min(...scaledCorners.map(({ x }) => x)) - margin));
  const right = Math.min(canvas.width, Math.ceil(Math.max(...scaledCorners.map(({ x }) => x)) + margin));
  const top = Math.max(0, Math.floor(Math.min(...scaledCorners.map(({ y }) => y)) - canvas.height * 0.25));
  const bottom = Math.min(canvas.height, Math.ceil(Math.max(...scaledCorners.map(({ y }) => y)) + canvas.height * 0.04));
  const peopleCanvas = new OffscreenCanvas(Math.max(1, right - left), Math.max(1, bottom - top));
  const peopleContext = peopleCanvas.getContext('2d');
  if (!toCourt || !peopleContext) throw new Error('The court could not be mapped.');
  const align = alignment && createCourtFrameAligner(alignment, width, height);
  const isCut = detectVideoCuts();
  const play = createActivePlayAccumulator();
  const contactCandidates: ContactEvent[] = [];
  const scanner = new AbortController();
  const audio = readAudioTransients(recording, scanner.signal).catch(() => []);
  let audioEvents: readonly number[] = [];
  const evidence = createShuttleEvidence(canvas.width, canvas.height, scaledCorners, toCourt,
    (timeUs) => hasAudioTransient(audioEvents, timeUs), (observation) => {
      play.observe(observation);
      if (observation.contact) contactCandidates.push(observation.contact);
    });
  const pixels = canvas.width * canvas.height;
  let current = new Uint8Array(pixels);
  let previous = new Uint8Array(pixels);
  let hasPrevious = false;
  const detectRetiming = repeatedMotion(canvas.width, canvas.height);
  let retimed = false;
  let nextAlignUs = -Infinity;
  let nextPlayersUs = -Infinity;
  let nextPublishUs = -Infinity;
  let lastPublishMs = -Infinity;
  let offset: Point | null = align ? null : { x: 0, y: 0 };
  let players: readonly ShuttlePlayer[] = [];

  const runtime = await FilesetResolver.forVisionTasks(assets, true);
  const detector = await ObjectDetector.createFromOptions(runtime, {
    runningMode: 'IMAGE', baseOptions: { modelAssetPath: new URL('efficientdet_lite0_int8.tflite', assets).href },
    canvas: new OffscreenCanvas(1, 1), scoreThreshold: 0.28, maxResults: 12, categoryAllowlist: ['person'],
  });
  try {
    audioEvents = await audio;
    await scanAvc(recording, 32_000, (frame, index, progress) => {
      const timeUs = index.presentationUs;
      let discontinuity = isCut(frame);
      if (align && (timeUs >= nextAlignUs || discontinuity)) {
        const aligned = align(frame);
        if (offset && aligned && Math.hypot(offset.x - aligned.x, offset.y - aligned.y) > 3.5) discontinuity = true;
        offset = aligned;
        nextAlignUs = timeUs + (offset ? 250_000 : 95_000);
      }
      if (!align && discontinuity) offset = null;
      if (discontinuity || !offset) {
        evidence.cut(timeUs, index.id, discontinuity);
        hasPrevious = false;
        players = [];
        nextPlayersUs = timeUs;
      } else {
        context.drawImage(frame, -offset.x * sx, -offset.y * sy, canvas.width, canvas.height);
        if (timeUs >= nextPlayersUs) {
          const last = players;
          peopleContext.drawImage(canvas, -left, -top);
          players = detector.detect(peopleCanvas).detections.flatMap(({ boundingBox: box }): ShuttlePlayer[] => {
            if (!box || box.height < 18 || box.originY + box.height >= peopleCanvas.height - 2) return [];
            const feet = { x: left + box.originX + box.width / 2, y: top + box.originY + box.height };
            const position = projectPoint(toCourt, feet);
            if (!position || position.x < -0.45 || position.x > doublesCourt.widthM + 0.45
              || position.y < -0.50 || position.y > doublesCourt.lengthM + 0.50) return [];
            const netDistance = Math.abs(position.y - doublesCourt.lengthM / 2);
            return [{ feet, height: box.height, width: box.width,
              nearSide: position.y < doublesCourt.lengthM / 2,
              stable: last.some((player) => Math.hypot(player.feet.x - feet.x, player.feet.y - feet.y) < box.height * 0.12),
              servicePosition: netDistance >= 1.2 && netDistance <= 6.2,
            }];
          });
          nextPlayersUs = timeUs + 220_000;
        }
        readCourtLuminance(context.getImageData(0, 0, canvas.width, canvas.height).data, current);
        if (hasPrevious && !retimed) retimed = detectRetiming(current, previous);
        evidence.observe(timeUs, index.id, current, players);
        [current, previous] = [previous, current];
        hasPrevious = true;
      }
      const now = performance.now();
      if (progress < 1 && timeUs >= nextPublishUs && now - lastPublishMs >= 450) {
        const analysis = play.snapshot(false, retimed);
        if (analysis.reviewedThroughUs !== null) {
          send({ type: 'snapshot', analysis: { ...analysis, contacts: buildContactAnalysis(analysis, contactCandidates) } });
          nextPublishUs = timeUs + 500_000;
          lastPublishMs = now;
        }
      }
    }, scanner.signal);
    evidence.finish();
    const analysis = play.snapshot(true, retimed);
    send({ type: 'snapshot', analysis: { ...analysis, contacts: buildContactAnalysis(analysis, contactCandidates) } });
  } finally {
    detector.close();
  }
}

self.onmessage = ({ data }: MessageEvent<ActivePlayRequest>) => {
  void analyze(data).catch((error: unknown) => {
    console.warn('Active-play analysis could not finish.', error);
    send({ type: 'failed' });
  });
};

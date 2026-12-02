import type { BoundingBox } from '@mediapipe/tasks-vision';
import { invertMatrix3 } from '../../geometry/projective';
import { openPresentationAvcSource, type AvcSource } from '../../media/avc-source';
import { MediaError } from '../../media/media-error';
import { sameOriginFetch } from '../../media/same-origin-fetch';
import { scanOpenedAvc } from '../../media/scan-avc';
import { calibrateCourt, courtMidpointY } from '../court/court-geometry';
import type { PersonBox, PlayerDetectionSample, PlayerDetectorSettings, PlayerFrameEvidence } from '../../flow/badminton';
import type { PlayerDetection } from './assemble-player-tracks';
import type { PlayerFlowJob, PlayerFlowMessage, PlayerFlowOpen, PlayerFlowRequest } from './player-flow';
import {
  createNearPlayerRegion, createPersonDetector, createPlayerFrameEvidence, createPlayerImageRegion,
  projectPlayerDetection, type PlayerImageRegion,
} from './player-pixels';

self.fetch = sameOriginFetch(self.fetch.bind(self), self.location.href);

let session: PlayerFlowOpen | undefined;
let source: AvcSource | undefined;
let detector: Awaited<ReturnType<typeof createPersonDetector>> | undefined;
let detectorOptions: Pick<PlayerDetectorSettings, 'scoreThreshold' | 'maxResults'> | undefined;

function send(message: PlayerFlowMessage): void {
  self.postMessage(message);
}

function progressReporter(total: number) {
  let lastPercent = -1;
  return (done: number) => {
    const percent = total ? Math.floor(done / total * 100) : 100;
    if (percent === lastPercent) return;
    lastPercent = percent;
    send({ kind: 'progress', done, total });
  };
}

function sourceBox(box: BoundingBox, { x, y, width, height, canvas }: PlayerImageRegion): BoundingBox {
  return {
    originX: x + box.originX * width / canvas.width,
    originY: y + box.originY * height / canvas.height,
    width: box.width * width / canvas.width,
    height: box.height * height / canvas.height,
    angle: box.angle,
  };
}

function regionBox(box: BoundingBox, { x, y, width, height, canvas }: PlayerImageRegion): BoundingBox {
  return {
    originX: (box.originX - x) * canvas.width / width,
    originY: (box.originY - y) * canvas.height / height,
    width: box.width * canvas.width / width,
    height: box.height * canvas.height / height,
    angle: box.angle,
  };
}

async function personDetector(assets: string, { scoreThreshold, maxResults }: PlayerDetectorSettings) {
  if (!detector) {
    detector = await createPersonDetector(assets, scoreThreshold, maxResults);
  } else if (detectorOptions?.scoreThreshold !== scoreThreshold || detectorOptions?.maxResults !== maxResults) {
    await detector.setOptions({ scoreThreshold, maxResults });
  }
  detectorOptions = { scoreThreshold, maxResults };
  return detector;
}

async function prepare(opened: PlayerFlowOpen, avc: AvcSource, job: Extract<PlayerFlowJob, { kind: 'prepare' }>, signal: AbortSignal) {
  const { width, height } = avc.metadata.geometry;
  const evidence = createPlayerFrameEvidence(job.court.alignment, width, height, job.cutPeriodUs);
  const frames: PlayerFrameEvidence[] = [];
  const progress = progressReporter(job.frames.length);
  progress(0);
  await scanOpenedAvc(opened.recording, avc, job.frames, (image, { id, presentationUs }) => {
    frames.push({ frameId: id, timeUs: presentationUs, ...evidence.sample(image) });
    progress(frames.length);
  }, signal, evidence.inspect);
  send({ kind: 'prepared', frames });
}

async function detect(opened: PlayerFlowOpen, avc: AvcSource, job: Extract<PlayerFlowJob, { kind: 'detect' }>, signal: AbortSignal) {
  if (job.evidence.length !== job.frames.length || job.evidence.some(({ frameId, timeUs }, index) =>
    frameId !== job.frames[index].id || timeUs !== job.frames[index].presentationUs)) {
    throw new Error('Prepared player evidence does not match the selected recording frames.');
  }
  const { width, height } = avc.metadata.geometry;
  const { corners, netY = courtMidpointY } = job.court;
  const toCourt = calibrateCourt(corners);
  const toSource = toCourt && invertMatrix3(toCourt);
  if (!toCourt || !toSource) throw new Error('Player detection could not map the fitted court.');

  const near = createNearPlayerRegion(corners, toSource, netY, width, height);
  const input = job.settings.id === 'efficientdet-near-crop' ? near : createPlayerImageRegion(0, 0, width, height);
  const frames: PlayerDetectionSample[] = [];
  const progress = progressReporter(job.frames.length);
  progress(0);
  const model = await personDetector(opened.assets, job.settings);
  await scanOpenedAvc(opened.recording, avc, job.frames, (image) => {
    const evidence = job.evidence[frames.length];
    const boxes: PersonBox[] = [];
    const players: PlayerDetection[] = [];
    if (evidence.offset !== null) {
      near.draw(image);
      if (input !== near) input.draw(image);
      for (const { boundingBox, categories } of model.detect(input.canvas).detections) {
        if (!boundingBox || !categories[0]) continue;
        const score = categories[0].score;
        const box = sourceBox(boundingBox, input);
        const normal = input === near ? boundingBox : regionBox(box, near);
        const player = projectPlayerDetection(normal, score, near, toCourt, toSource, netY, evidence.offset);
        if (player) players.push(player);

        const x = Math.max(0, box.originX);
        const y = Math.max(0, box.originY);
        const right = Math.min(width, box.originX + box.width);
        const bottom = Math.min(height, box.originY + box.height);
        if (x < right && y < bottom) boxes.push({ x, y, width: right - x, height: bottom - y, score, eligible: player !== null });
      }
    }
    frames.push({ ...evidence, boxes, players });
    progress(frames.length);
  }, signal);
  send({ kind: 'detected', frames });
}

async function run(job: PlayerFlowJob) {
  if (!session) throw new Error('Open the recording before starting player analysis.');
  const opened = session;
  // The host aborts an in-flight job by terminating the worker, including native inference.
  const { signal } = new AbortController();
  if (!source) {
    const candidate = await openPresentationAvcSource(opened.recording, signal);
    const { metadata } = candidate;
    if (metadata.timeline !== 'presentation' || metadata.framingId !== opened.framingId
      || metadata.playbackOffsetUs !== opened.playbackOffsetUs || metadata.index.frames.length !== opened.frameCount) {
      throw new MediaError('decoder', 'media-source-mismatch', 'Player analysis could not match the open recording.');
    }
    source = candidate;
  }
  if (job.kind === 'prepare') await prepare(opened, source, job, signal);
  else await detect(opened, source, job, signal);
}

self.onmessage = ({ data }: MessageEvent<PlayerFlowRequest>) => {
  if (data.kind === 'close') {
    try { detector?.close(); } finally { self.close(); }
    return;
  }
  if (data.kind === 'open') {
    session = data;
    source = undefined;
    return;
  }
  void run(data).catch((error: unknown) => {
    send({ kind: 'failed', message: error instanceof Error ? error.message : 'Player analysis stopped unexpectedly.',
      ...(error instanceof MediaError ? { mediaIssue: error.issue } : {}) });
  });
};

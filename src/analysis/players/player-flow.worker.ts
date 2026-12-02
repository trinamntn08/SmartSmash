import type { BoundingBox } from '@mediapipe/tasks-vision';
import { invertMatrix3 } from '../../geometry/projective';
import { openPresentationAvcSource, type AvcSource } from '../../media/avc-source';
import { MediaError } from '../../media/media-error';
import { sameOriginFetch } from '../../media/same-origin-fetch';
import { scanOpenedAvc } from '../../media/scan-avc';
import { calibrateCourt, courtMidpointY } from '../court/court-geometry';
import type { PersonBox, PlayerDetectionSample, PlayerDetectorSettings, PlayerFrameEvidence } from '../badminton';
import type { PlayerDetection } from './assemble-player-tracks';
import type { PlayerFlowJob, PlayerFlowMessage, PlayerFlowOpen, PlayerFlowRequest } from './player-flow';
import { PlayerEvidenceStream } from './player-flow-evidence';
import {
  createNearPlayerRegion, createPersonDetector, createPlayerFrameEvidence, createPlayerImageRegion,
  projectPlayerDetection, type PlayerImageRegion,
} from './player-pixels';

self.fetch = sameOriginFetch(self.fetch.bind(self), self.location.href);

let session: PlayerFlowOpen | undefined;
let source: AvcSource | undefined;
let detector: Awaited<ReturnType<typeof createPersonDetector>> | undefined;
let detectorOptions: Pick<PlayerDetectorSettings, 'scoreThreshold' | 'maxResults'> | undefined;
let incomingEvidence: PlayerEvidenceStream | undefined;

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

/** Publish the first frame immediately, then send disjoint batches to bound worker message traffic. */
function chunkReporter<T>(rows: readonly T[], publish: (chunk: readonly T[]) => void) {
  let published = 0;
  let lastTime = -Infinity;
  return (final = false) => {
    const now = performance.now();
    if (published === rows.length || !final && now - lastTime < 100 && rows.length - published < 32) return;
    publish(rows.slice(published));
    published = rows.length;
    lastTime = now;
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
  const publish = job.publishChunks ? chunkReporter(frames, (rows) => send({ kind: 'alignment-chunk', rows })) : undefined;
  const progress = progressReporter(job.frames.length);
  progress(0);
  await scanOpenedAvc(opened.recording, avc, job.frames, (image, { id, presentationUs }) => {
    frames.push({ frameId: id, timeUs: presentationUs, ...evidence.sample(image) });
    publish?.();
    progress(frames.length);
  }, signal, evidence.inspect);
  publish?.(true);
  send({ kind: 'prepared', frames });
}

async function detect(opened: PlayerFlowOpen, avc: AvcSource, job: Extract<PlayerFlowJob, { kind: 'detect' }>,
  evidenceStream: PlayerEvidenceStream, signal: AbortSignal) {
  const { width, height } = avc.metadata.geometry;
  const { corners, netY = courtMidpointY } = job.court;
  const toCourt = calibrateCourt(corners);
  const toSource = toCourt && invertMatrix3(toCourt);
  if (!toCourt || !toSource) throw new Error('Player detection could not map the fitted court.');

  const near = createNearPlayerRegion(corners, toSource, netY, width, height);
  const input = job.settings.id === 'efficientdet-near-crop' ? near : createPlayerImageRegion(0, 0, width, height);
  const frames: PlayerDetectionSample[] = [];
  const publish = job.publishChunks ? chunkReporter(frames, (rows) => send({ kind: 'detection-chunk', rows })) : undefined;
  const progress = progressReporter(job.frames.length);
  progress(0);
  const model = await personDetector(opened.assets, job.settings);
  await scanOpenedAvc(opened.recording, avc, job.frames, (image, index) => {
    const evidence = evidenceStream.get(index);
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
    publish?.();
    progress(frames.length);
  }, signal, undefined, job.evidence ? undefined : (frame) => evidenceStream.waitFor(frame));
  publish?.(true);
  // The producer validates its final output before exhausting the input stream.
  await evidenceStream.waitForEnd();
  send({ kind: 'detected', frames });
}

async function run(job: PlayerFlowJob) {
  if (!session) throw new Error('Open the recording before starting player analysis.');
  const opened = session;
  // Install the receiver synchronously, before opening the file or loading the model.
  incomingEvidence = job.kind === 'detect' ? new PlayerEvidenceStream(job.frames) : undefined;
  if (job.kind === 'detect' && job.evidence) {
    incomingEvidence!.append(job.evidence);
    incomingEvidence!.end();
  }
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
  else await detect(opened, source, job, incomingEvidence!, signal);
  incomingEvidence = undefined;
}

function reportFailure(error: unknown) {
  send({ kind: 'failed', message: error instanceof Error ? error.message : 'Player analysis stopped unexpectedly.',
    ...(error instanceof MediaError ? { mediaIssue: error.issue } : {}) });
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
  if (data.kind === 'evidence' || data.kind === 'end-evidence') {
    try {
      if (!incomingEvidence) throw new Error('Open a detection stage before supplying player evidence.');
      if (data.kind === 'evidence') incomingEvidence.append(data.rows);
      else incomingEvidence.end();
    } catch (error) {
      reportFailure(error);
    }
    return;
  }
  void run(data).catch(reportFailure);
};

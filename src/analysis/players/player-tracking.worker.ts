import { invertMatrix3 } from '../../geometry/projective';
import { sameOriginFetch } from '../../media/same-origin-fetch';
import { scanAvc } from '../../media/scan-avc';
import type { PlayerTrackingMessage, PlayerTrackingRequest } from './track-players';
import { calibrateCourt, courtMidpointY } from '../court/court-geometry';
import { createPlayerTracker, type PlayerDetection, type TrackedPlayers } from './assemble-player-tracks';
import { createPersonDetector } from './player-detector';
import { createPlayerFrameEvidence, createNearPlayerRegion, projectPlayerDetection } from './player-pixels';

const samplingPeriodUs = 166_667;
const cutSamplingPeriodUs = 66_000;
const previewIntervalMs = 750;
self.fetch = sameOriginFetch(self.fetch.bind(self), self.location.href);

function send(message: PlayerTrackingMessage): void {
  self.postMessage(message);
}

async function analyze({
  recording, corners, width, height, assets, startUs, endUs, alignment, netY = courtMidpointY,
}: PlayerTrackingRequest) {
  const toCourt = calibrateCourt(corners);
  const toSource = toCourt && invertMatrix3(toCourt);
  const tracker = createPlayerTracker(corners, startUs, { netY });
  if (!toCourt || !toSource || !tracker) return { status: 'unavailable', reason: 'insufficient-evidence' } as const;
  const region = createNearPlayerRegion(corners, toSource, netY, width, height);
  const detector = await createPersonDetector(assets, 0.28, 5);
  try {
    const evidence = createPlayerFrameEvidence(alignment, width, height, cutSamplingPeriodUs);
    let lastPreviewAttempt = -Infinity;
    let lastPreviewEndUs = -Infinity;
    let progressPercent = -1;
    await scanAvc(recording, samplingPeriodUs, (frame, index, progress) => {
      const percent = Math.floor(progress * 100);
      function updateProgress(preview?: TrackedPlayers) {
        if (preview || percent > progressPercent) {
          send({ type: 'progress', fraction: progress, preview });
          progressPercent = percent;
        }
      }
      const { offset, cutBefore } = evidence.sample(frame);
      if (offset === null) {
        updateProgress();
        return;
      }
      region.draw(frame);
      const players: PlayerDetection[] = [];
      for (const { boundingBox, categories } of detector.detect(region.canvas).detections) {
        if (!boundingBox || !categories[0]) continue;
        const player = projectPlayerDetection(boundingBox, categories[0].score, region, toCourt, toSource, netY, offset);
        if (player) players.push(player);
      }
      const timeUs = index.presentationUs;
      tracker.addFrame({ frameId: index.id, timeUs, players, cutBefore });
      const now = performance.now();
      let preview: TrackedPlayers | undefined;
      if (timeUs - startUs >= 750_000 && progress < 1 && now - lastPreviewAttempt >= previewIntervalMs) {
        lastPreviewAttempt = now;
        const result = tracker.snapshot(timeUs);
        if (result.status === 'tracked' && result.endUs > lastPreviewEndUs) {
          preview = result;
          lastPreviewEndUs = result.endUs;
        }
      }
      updateProgress(preview);
    }, new AbortController().signal, evidence.inspect);
    return tracker.snapshot(endUs, true);
  } finally {
    detector.close();
  }
}

self.onmessage = ({ data }: MessageEvent<PlayerTrackingRequest>) => {
  void analyze(data).then((result) => send({ type: 'result', result })).catch((error: unknown) => {
    console.warn('Player tracking could not finish.', error instanceof Error ? `${error.name}: ${error.message}` : error);
    send({ type: 'result', result: { status: 'unavailable', reason: 'model-unavailable' } });
  });
};

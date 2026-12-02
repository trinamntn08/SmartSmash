import { defineNode, noSettings } from '../define-node.js';
import { replayInputs, replayOutput as output } from '../replay-ports.js';

export const replayOutput = defineNode.contract({
  id: 'replay.output', version: 1, inputs: replayInputs, output,
  algorithms: { 'near-side-overlays': { version: 1, settings: noSettings } },
});

export const replayOutputStage = replayOutput.implement({
  'near-side-overlays': ({ court, detections, tracks, rallies }) => ({ status: 'ok', value: {
    hasCourt: Boolean(court), sampledThroughUs: detections?.at(-1)?.timeUs ?? null,
    trackedThroughUs: tracks?.result.status === 'tracked' ? tracks.result.endUs : null,
    ...(rallies && { supportedRallies: rallies.intervals.length }),
  } }),
});

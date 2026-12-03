import { defineNode, noSettings } from '../define-node.js';
import type { FlowPortValues, FlowReplay } from '../ports.js';
import { replayInputs, replayOutput as output } from '../replay-ports.js';

export const replayOutput = defineNode.contract({
  id: 'replay.output', version: 1, title: 'Render replay', inputs: replayInputs, output,
  algorithms: { 'near-side-overlays': { version: 1, title: 'Near-side overlays', settings: noSettings } },
});

type OverlayInputs = {
  [K in 'court' | 'detections' | 'tracks' | 'rallies']?: FlowPortValues[(typeof replayInputs)[K]['schema']];
};

function overlaySummary({ court, detections, tracks, rallies }: OverlayInputs): FlowReplay {
  return {
    hasCourt: Boolean(court), sampledThroughUs: detections?.at(-1)?.timeUs ?? null,
    trackedThroughUs: tracks?.result.status === 'tracked' ? tracks.result.endUs : null,
    ...(rallies && { supportedRallies: rallies.intervals.length }),
  };
}

export const replayOutputStage = replayOutput.implement({
  'near-side-overlays': (inputs) => ({ status: 'ok', value: overlaySummary(inputs) }),
}, {
  preview(inputs) {
    const hasAnalysis = Object.entries(inputs).some(([port, value]) => port !== 'source' && value !== undefined);
    return hasAnalysis ? overlaySummary(inputs) : undefined;
  },
});

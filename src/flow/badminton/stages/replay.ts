import { defineNode, numberSettings } from '../registry.js';

export const replayOutputStage = defineNode({
  id: 'replay.output', version: 1, inputs: {
    source: { schema: 'recording@1' }, court: { schema: 'court-fit@1', optional: true },
    alignment: { schema: 'frame-evidence@1', optional: true }, detections: { schema: 'player-detections@1', optional: true },
    tracks: { schema: 'player-tracks@1', optional: true },
    net: { schema: 'net-evidence@1', optional: true }, shuttleCandidates: { schema: 'shuttle-candidates@1', optional: true },
    shuttleTracks: { schema: 'shuttle-tracks@1', optional: true }, contacts: { schema: 'contact-events@1', optional: true },
    rallies: { schema: 'rally-intervals@1', optional: true },
  },
  output: { port: 'replay', schema: 'replay@1' },
  algorithms: { 'near-side-overlays': {
    version: 1, settings: numberSettings(),
    run: ({ court, detections, tracks, rallies }) => ({ status: 'ok', value: {
      hasCourt: Boolean(court), sampledThroughUs: detections?.at(-1)?.timeUs ?? null,
      trackedThroughUs: tracks?.result.status === 'tracked' ? tracks.result.endUs : null,
      ...(rallies && { supportedRallies: rallies.intervals.length }),
    } }),
  } },
});

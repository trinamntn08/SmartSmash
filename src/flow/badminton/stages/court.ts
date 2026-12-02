import { indexedFrames, type RecordingProvider } from '../host.js';
import { defineNode, numberSettings } from '../registry.js';

const emptySettings = numberSettings();

export function courtFitStage(recording: RecordingProvider) {
  return defineNode({
    id: 'court.fit', version: 1, inputs: { frames: { schema: 'frame-plan@1' } },
    output: { port: 'fit', schema: 'court-fit@1' },
    algorithms: { 'active-court-lines': {
      version: 1, settings: emptySettings,
      async run({ frames: plan }, _params, { signal }) {
        const host = recording();
        const result = await host.fitCourt(indexedFrames(host.frames, plan.court), signal);
        return result.status === 'detected' ? { status: 'ok', value: result }
          : { status: 'insufficient-evidence', reason: result.reason };
      },
    } },
  });
}

export function netStage(recording: RecordingProvider) {
  return defineNode({
    id: 'net.detect', version: 1, inputs: { court: { schema: 'court-fit@1' } }, output: { port: 'net', schema: 'net-evidence@1' },
    algorithms: {
      'court-guided-net': { version: 1, settings: emptySettings, run({ court }) {
        return court.net ? { status: 'ok', value: { kind: 'observed', points: court.net, floorYM: court.netY ?? null } }
          : { status: 'insufficient-evidence', reason: 'Visible posts and tape could not be established.' };
      } },
      'projected-net': { version: 1, settings: emptySettings, run({ court }) {
        const points = recording().projectNet(court);
        return points ? { status: 'ok', value: { kind: 'estimated', points, floorYM: null } }
          : { status: 'insufficient-evidence', reason: 'The fitted geometry could not project a usable net.' };
      } },
    },
  });
}

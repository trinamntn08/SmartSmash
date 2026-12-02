import { invertMatrix3 } from '../../../geometry/projective';
import { calibrateCourt } from '../../court/court-geometry';
import { estimateCourtNet } from '../../court/court-net';
import { detectCourt } from '../../court/detect-court';
import type { RecordingProvider } from '../browser/recording';
import { defineNode, numberSettings } from '../registry';

const emptySettings = numberSettings();

export function courtFitStage(recording: RecordingProvider) {
  return defineNode({
    id: 'court.fit', version: 1, inputs: { frames: { schema: 'frame-plan@1' } },
    output: { port: 'fit', schema: 'court-fit@1' },
    algorithms: { 'active-court-lines': {
      version: 1, settings: emptySettings,
      async run({ frames: plan }, _params, { signal }) {
        const { media, indexedFrames } = recording();
        const result = await detectCourt(media, signal, indexedFrames(plan.court));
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
        const { width, height } = recording().media.geometry;
        const toCourt = calibrateCourt(court.corners);
        const toSource = toCourt && invertMatrix3(toCourt);
        const points = toSource && estimateCourtNet(toSource, width, height);
        return points ? { status: 'ok', value: { kind: 'estimated', points, floorYM: null } }
          : { status: 'insufficient-evidence', reason: 'The fitted geometry could not project a usable net.' };
      } },
    },
  });
}

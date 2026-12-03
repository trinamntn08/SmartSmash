import { defineNode, noSettings } from '../define-node.js';
import { indexedFrames, type RecordingProvider } from '../host.js';
import { courtUnavailable } from './reasons.js';

export const courtFit = defineNode.contract({
  id: 'court.fit', version: 1, title: 'Fit court', inputs: { frames: { schema: 'frame-plan@1' } },
  output: { port: 'fit', schema: 'court-fit@1' },
  algorithms: { 'active-court-lines': { version: 1, title: 'Court-line fitting', settings: noSettings } },
});

export const net = defineNode.contract({
  id: 'net.detect', version: 1, title: 'Detect net', inputs: { court: { schema: 'court-fit@1' } },
  output: { port: 'net', schema: 'net-evidence@1' },
  algorithms: {
    'court-guided-net': { version: 1, title: 'Post and tape detection', settings: noSettings },
    'projected-net': { version: 1, title: 'Court geometry projection', settings: noSettings },
  },
});

export function courtFitStage(recording: RecordingProvider) {
  return courtFit.implement({
    async 'active-court-lines'({ frames: plan }, _params, { signal }) {
      const host = recording();
      const result = await host.fitCourt(indexedFrames(host.frames, plan.court), signal);
      return result.status === 'detected' ? { status: 'ok', value: result } : courtUnavailable(result.reason);
    },
  });
}

export function netStage(recording: RecordingProvider) {
  return net.implement({
    'court-guided-net'({ court }) {
      return court.net ? { status: 'ok', value: { kind: 'observed', points: court.net, floorYM: court.netY ?? null } }
        : { status: 'insufficient-evidence', reason: 'Visible posts and tape could not be established.' };
    },
    'projected-net'({ court }) {
      const points = recording().projectNet(court);
      return points ? { status: 'ok', value: { kind: 'estimated', points, floorYM: null } }
        : { status: 'insufficient-evidence', reason: 'The fitted geometry could not project a usable net.' };
    },
  });
}

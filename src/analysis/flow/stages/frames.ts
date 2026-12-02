import { finitePoint } from '../../../geometry/projective';
import type { IndexedFrame } from '../../../measurement/contracts';
import { selectAvcFrames } from '../../../media/scan-avc';
import { selectCourtFrames } from '../../court/detect-court';
import { mediaOutcome, type RecordingProvider } from '../browser/recording';
import type { PlayerFrameEvidence } from '../contracts';
import { defineNode, numberSettings } from '../registry';

const emptySettings = numberSettings();

export function verifyFrameEvidence<T extends PlayerFrameEvidence>(rows: readonly T[], expected: readonly IndexedFrame[]): readonly T[] {
  if (!Array.isArray(rows) || rows.length !== expected.length) throw new Error('Analysis returned an incomplete sample list.');
  for (const [index, frame] of expected.entries()) {
    const row = rows[index];
    if (!row || row.frameId !== frame.id || row.timeUs !== frame.presentationUs || typeof row.cutBefore !== 'boolean'
      || (row.offset !== null && (!row.offset || !finitePoint(row.offset)))) {
      throw new Error('Analysis returned invalid source-frame evidence.');
    }
  }
  return rows;
}

export function recordingStages(recording: RecordingProvider) {
  return [
    defineNode({
      id: 'recording.input', version: 1, inputs: {}, output: { port: 'source', schema: 'recording@1' },
      algorithms: { 'local-avc': { version: 1, settings: emptySettings, run: () => ({ status: 'ok', value: recording().source }) } },
    }),
    defineNode({
      id: 'frames.plan', version: 1, inputs: { source: { schema: 'recording@1' } },
      output: { port: 'plan', schema: 'frame-plan@1' },
      algorithms: { 'court-and-player-samples': {
        version: 1, settings: numberSettings({
          periodUs: { defaultValue: 166_667, min: 1, max: 10_000_000, integer: true },
          shuttlePeriodUs: { defaultValue: 0, min: 0, max: 10_000_000, integer: true },
        }),
        run(_inputs, params) {
          const { frames, frameReference } = recording();
          return { status: 'ok', value: {
            court: selectCourtFrames(frames).map(frameReference),
            players: selectAvcFrames(frames, Number(params.periodUs)).map(frameReference),
            ...(Number(params.shuttlePeriodUs) > 0 && {
              shuttle: selectAvcFrames(frames, Number(params.shuttlePeriodUs)).map(frameReference),
            }),
          } };
        },
      } },
    }),
  ];
}

export function frameAlignmentStage(recording: RecordingProvider) {
  return defineNode({
    id: 'frames.prepare', version: 1, inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' } },
    output: { port: 'evidence', schema: 'frame-evidence@1' },
    algorithms: { 'court-offset-and-cuts': {
      version: 1, settings: numberSettings({ cutPeriodUs: { defaultValue: 66_000, min: 1, max: 1_000_000, integer: true } }),
      run: ({ frames: plan, court }, params, { signal, onProgress }) => mediaOutcome(async () => {
        const { indexedFrames, host } = recording();
        const selected = indexedFrames(plan.players);
        return verifyFrameEvidence(await host.prepare(court, selected, Number(params.cutPeriodUs), signal, onProgress), selected);
      }),
    } },
  });
}

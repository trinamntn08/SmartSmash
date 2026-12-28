import { defineNode, numberSettings } from '../define-node.js';
import type { RecordingProvider } from '../host.js';
import { classifyShots, refinementFrames } from '../shots.js';
import { verifyShuttleCandidates } from './verify.js';

export const shuttleRefine = defineNode.contract({
  id: 'shuttle.refine', version: 1, title: 'Refine shuttle near contacts',
  inputs: {
    court: { schema: 'court-fit@1' }, contacts: { schema: 'contact-events@1', optional: true },
    cues: { schema: 'contact-candidates@1', optional: true },
  },
  output: { port: 'candidates', schema: 'shuttle-candidates@1' },
  algorithms: {
    'native-windows': { version: 1, title: 'Native frames around strikes', settings: numberSettings({
      beforeUs: { defaultValue: 160_000, min: 50_000, max: 1_000_000, integer: true, label: 'Before strike (µs)' },
      afterUs: { defaultValue: 620_000, min: 80_000, max: 2_000_000, integer: true, label: 'After strike (µs)' },
      maxCandidates: { defaultValue: 12, min: 1, max: 34, integer: true, label: 'Maximum candidates per frame' },
      maxFrames: { defaultValue: 6000, min: 16, max: 30_000, integer: true, label: 'Native frame budget' },
    }) },
  },
});

export const shotClassify = defineNode.contract({
  id: 'shot.classify', version: 1, title: 'Classify shots',
  inputs: { flight: { schema: 'shuttle-tracks@1' }, contacts: { schema: 'contact-events@1' } },
  output: { port: 'shots', schema: 'shot-classes@1' },
  algorithms: {
    'trajectory-rules': { version: 1, title: 'Image trajectory rules', settings: numberSettings({
      smashThreshold: { defaultValue: 1.15, min: 0.4, max: 10, label: 'Smash threshold (frame widths/s)' },
    }) },
  },
});

export function shotStages(recording: RecordingProvider) {
  return [
    shuttleRefine.implement({
      async 'native-windows'({ court, contacts, cues }, params, { signal, onProgress }) {
        signal.throwIfAborted();
        const host = recording();
        const selected = refinementFrames(host.frames, [...contacts ?? [], ...cues ?? []],
          Number(params.beforeUs), Number(params.afterUs));
        if (!selected) return { status: 'unsupported-input', reason: 'A contact does not match the open recording.' };
        if (!selected.length) return {
          status: 'insufficient-evidence', reason: 'Connect contact events or proposals with a possible strike.',
        };
        if (selected.length > Number(params.maxFrames)) return {
          status: 'unsupported-input', reason: 'Windows exceed the frame budget. Reduce their duration or increase the budget.',
        };
        const limit = Number(params.maxCandidates);
        const outcome = await host.detectShuttle(court, selected, limit, signal, onProgress, true);
        signal.throwIfAborted();
        if (outcome.status !== 'ok') return outcome;
        const rows = verifyShuttleCandidates(outcome.value, selected, limit, host.source);
        // Separate windows even if a single skipped exposure would fit the tracker's gap tolerance.
        const skipped = new Set<number>();
        let next = 0;
        for (const [i, frame] of host.frames.entries()) {
          if (selected[next] !== frame) continue;
          if (next && host.frames[i - 1] !== selected[next - 1]) skipped.add(next);
          next++;
        }
        return { status: 'ok', value: rows.map((row, i) => skipped.has(i)
          ? { ...row, cutBefore: true, candidates: [] } : row) };
      },
    }),
    shotClassify.implement({
      'trajectory-rules'({ flight, contacts }, params, { source }) {
        return { status: 'ok', value: classifyShots(contacts, flight, source.width, Number(params.smashThreshold)) };
      },
    }),
  ];
}

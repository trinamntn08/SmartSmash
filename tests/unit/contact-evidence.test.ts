import { expect, it } from 'vitest';
import type { ActivePlayAnalysis } from '../../src/analysis/rally/active-play';
import { buildContactAnalysis, returnContact } from '../../src/analysis/rally/contact-evidence';
import { shotCountAt, speedAt } from '../../src/analysis/rally/replay-measurements';
import type { ContactEvent } from '../../src/analysis/rally/replay-measurements';

const turningPath = [30, 40, 50, 40, 30].map((x, i) => ({ x, y: x / 4, timeUs: i * 33_333, frameId: String(i) }));

it('proposes a tracked return with player evidence and rejects a smooth flight or missing observations', () => {
  const context = { side: 'far', playerMotion: true, audio: true } as const;
  expect(returnContact(turningPath, 2, context)).toMatchObject({
    kind: 'return', frameId: '2', side: 'far', timeUs: 66_666, earliestUs: 50_000, latestUs: 83_333, confidence: 'high',
  });
  expect(returnContact(turningPath.map((point, i) => ({ ...point, x: 30 + 10 * i, y: 1 })), 2, context)).toBeNull();
  expect(returnContact(turningPath, 2, { ...context, side: null })).toBeNull();
  expect(returnContact(turningPath, 2, { ...context, audio: false, playerMotion: false })).toBeNull();
  const missing = turningPath.map((point, i) => ({ ...point, timeUs: point.timeUs + (i > 2 ? 80_000 : 0) }));
  expect(returnContact(missing, 2, context)).toBeNull();
});

const boundary = (timeUs: number) => ({ timeUs, frameId: String(timeUs), confidence: 'medium' as const, evidence: [] });
const rally = (start: number, end: number) => ({
  start: boundary(start), end: boundary(end), durationSeconds: (end - start) / 1_000_000,
  realDurationSeconds: (end - start) / 1_000_000, completeness: 'complete' as const, gaps: [],
});
const contact = (timeUs: number, options?: Partial<ContactEvent>): ContactEvent => ({
  timeUs, frameId: String(timeUs), earliestUs: timeUs - 15_000, latestUs: timeUs + 25_000,
  kind: 'return', side: 'near', confidence: 'medium', evidence: [], ...options,
});

it('counts the serve and returns within the same reviewed intervals while keeping real quick exchanges', () => {
  const play: ActivePlayAnalysis = {
    schemaVersion: 1, intervals: [rally(100_000, 400_000), rally(900_000, 1_100_000)],
    gaps: [{ startUs: 350_000, endUs: 380_000, reason: 'Occlusion' }],
    reviewedThroughUs: 1_000_000, complete: false, timeBasis: 'presentation-assumed-real-time',
  };
  const serve = contact(100_000, { kind: 'serve' });
  const firstReturn = contact(280_000, { side: 'far', confidence: 'high' });
  const secondReturn = contact(310_000);
  const nextServe = contact(900_000, { kind: 'serve', side: 'far' });
  const candidates = [contact(50_000), serve, contact(265_000, { side: 'far' }), firstReturn, secondReturn,
    contact(365_000), contact(800_000), nextServe, contact(1_050_000)];
  const analysis = buildContactAnalysis(play, candidates, 'qualified');
  expect(analysis.events).toEqual([serve, firstReturn, secondReturn, nextServe]);
  expect(shotCountAt(analysis, 99_999)).toEqual({ status: 'confirmed', count: 0 });
  expect(shotCountAt(analysis, 100_000)).toEqual({ status: 'confirmed', count: 1 });
  expect(shotCountAt(analysis, 300_000)).toEqual({ status: 'confirmed', count: 2 });
  expect(shotCountAt(analysis, 800_000)).toEqual({ status: 'partial', count: 3 });
  expect(shotCountAt(analysis, 900_000)).toEqual({ status: 'partial', count: 4 });
  expect(shotCountAt(analysis, 1_050_000)).toEqual({ status: 'analyzing' });
  expect(shotCountAt(buildContactAnalysis(play, candidates), 100_000).status).toBe('unavailable');
});

it('does not claim a complete count when a clip starts midway through play', () => {
  const play: ActivePlayAnalysis = {
    schemaVersion: 1, intervals: [{ ...rally(0, 300_000),
      start: { ...boundary(0), confidence: 'missing' }, completeness: 'partial' }],
    gaps: [], reviewedThroughUs: 300_000, complete: true, timeBasis: 'presentation-assumed-real-time',
  };
  const result = buildContactAnalysis(play, [contact(120_000)], 'qualified');
  expect(shotCountAt(result, 100_000).status).toBe('unavailable');
  expect(shotCountAt(result, 200_000)).toEqual({ status: 'partial', count: 1 });
  expect(shotCountAt(result, 400_000).status).toBe('unavailable');
});

it('shows the currently measured flight only, including when seeking backwards', () => {
  const index = { status: 'ready', windows: [
    { startUs: 145_000, endUs: 420_000, kmh: 216 },
    { startUs: 945_000, endUs: 1_500_000, kmh: 266 },
  ] } as const;
  expect(speedAt(index, 144_999)).toEqual({ status: 'idle' });
  expect(speedAt(index, 145_000)).toEqual({ status: 'measured', kmh: 216 });
  expect(speedAt(index, 420_000)).toEqual({ status: 'idle' });
  expect(speedAt(index, 1_000_000)).toEqual({ status: 'measured', kmh: 266 });
  expect(speedAt(index, 145_000)).toEqual({ status: 'measured', kmh: 216 });
});

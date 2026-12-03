import { expect, it } from 'vitest';
import { reportLabels, timeLabel } from '../../src/rd-pipeline/run-labels';

it('prints run times in milliseconds below one second and in seconds from there', () => {
  expect(timeLabel(0)).toBe('0.00 ms');
  expect(timeLabel(0.456)).toBe('0.46 ms');
  expect(timeLabel(1)).toBe('1.0 ms');
  expect(timeLabel(250.25)).toBe('250.3 ms');
  expect(timeLabel(1000)).toBe('1.00 s');
  expect(timeLabel(12_340)).toBe('12.34 s');
});

it('names a step that reused an earlier result as cached', () => {
  expect(reportLabels.reused).toBe('Cached');
  expect(reportLabels.unavailable).toBe('Unavailable');
});

import { describe, expect, it } from 'vitest';
import {
  addReferenceStroke, emptyReferenceRally, formatReferenceTime, parseReferenceTime, setReferenceBounds, summarizeReferenceRally,
} from '../../src/analysis/rally/reference-rally';

describe('manually timed reference rallies', () => {
  it.each([
    ['0', 0, '0:00'],
    ['90.25', 90_250, '1:30.25'],
    [' 1:30.007 ', 90_007, '1:30.007'],
    ['1:02:03.4', 3_723_400, '1:02:03.4'],
  ])('normalizes %s to an editable video timestamp', (input, milliseconds, formatted) => {
    expect(parseReferenceTime(input)).toBe(milliseconds);
    expect(formatReferenceTime(milliseconds)).toBe(formatted);
  });

  it.each(['', '-1', '1:60', '1:61:00', '1:02.0001', '1:2:3:4', '99999999999999'])('rejects %j as a timestamp', (input) => {
    expect(parseReferenceTime(input)).toBeNull();
  });

  it('keeps distinct strokes sorted and includes strokes at the rally bounds', () => {
    const bounded = setReferenceBounds(emptyReferenceRally, 10_000, 20_000)!;
    const withEnd = addReferenceStroke(bounded, 20_000)!;
    const withStart = addReferenceStroke(withEnd, 10_000)!;
    expect(withStart.strokeTimesMs).toEqual([10_000, 20_000]);
    expect(summarizeReferenceRally(withStart)).toEqual({ durationMs: 10_000, strokeCount: 2 });
    expect(summarizeReferenceRally(emptyReferenceRally)).toEqual({ durationMs: null, strokeCount: 0 });
    expect(addReferenceStroke(withStart, 10_000)).toBeNull();
    expect(addReferenceStroke(withStart, 20_001)).toBeNull();
    expect(addReferenceStroke(emptyReferenceRally, 10_000)).toBeNull();
  });

  it('rejects bounds that would discard retained strokes', () => {
    const bounded = setReferenceBounds(emptyReferenceRally, 10_000, 20_000)!;
    const withStroke = addReferenceStroke(bounded, 15_000)!;
    expect(setReferenceBounds(withStroke, 16_000, 20_000)).toBeNull();
    expect(setReferenceBounds(withStroke, 15_000, 15_000)).toBeNull();
    expect(setReferenceBounds(withStroke, 14_000, 16_000)?.strokeTimesMs).toEqual([15_000]);
  });
});

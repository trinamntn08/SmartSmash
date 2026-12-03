import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { debouncedSaver } from '../../src/rd-pipeline/debounced-saver';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('saves only the latest value once changes pause for the delay', () => {
  const save = vi.fn<(value: string) => void>();
  const saver = debouncedSaver(save, 300);
  saver.schedule('first');
  vi.advanceTimersByTime(299);
  saver.schedule('second');
  vi.advanceTimersByTime(299);
  expect(save).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(save.mock.calls).toEqual([['second']]);
  vi.advanceTimersByTime(1000);
  expect(save).toHaveBeenCalledTimes(1);
});

it('flushes a pending value immediately and has nothing left to save afterwards', () => {
  const save = vi.fn<(value: string) => void>();
  const saver = debouncedSaver(save, 300);
  saver.flush();
  expect(save).not.toHaveBeenCalled();
  saver.schedule('edit');
  saver.flush();
  expect(save.mock.calls).toEqual([['edit']]);
  saver.flush();
  vi.advanceTimersByTime(1000);
  expect(save).toHaveBeenCalledTimes(1);
});

it('keeps saving later values after a save throws', () => {
  const save = vi.fn<(value: string) => void>().mockImplementationOnce(() => { throw new Error('Storage is full.'); });
  const saver = debouncedSaver(save, 300);
  saver.schedule('rejected');
  expect(() => saver.flush()).toThrow('Storage is full.');
  saver.schedule('accepted');
  vi.advanceTimersByTime(300);
  expect(save.mock.calls).toEqual([['rejected'], ['accepted']]);
});

it('retains a failed write so a later flush can retry the same edit', () => {
  const save = vi.fn<(value: string) => boolean>().mockReturnValueOnce(false).mockReturnValue(true);
  const saver = debouncedSaver(save, 300);
  saver.schedule('edited');
  vi.advanceTimersByTime(300);
  expect(saver.pending).toBe(true);
  saver.flush();
  expect(save.mock.calls).toEqual([['edited'], ['edited']]);
  expect(saver.pending).toBe(false);
});

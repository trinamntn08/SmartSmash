export interface ReferenceRally {
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly strokeTimesMs: readonly number[];
}

export const emptyReferenceRally: ReferenceRally = { startMs: null, endMs: null, strokeTimesMs: [] };

export function summarizeReferenceRally({ startMs, endMs, strokeTimesMs }: ReferenceRally): {
  readonly durationMs: number | null;
  readonly strokeCount: number;
} {
  return {
    durationMs: startMs !== null && endMs !== null ? endMs - startMs : null,
    strokeCount: strokeTimesMs.length,
  };
}

function isTime(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function parseReferenceTime(text: string): number | null {
  const parts = text.trim().split(':');
  const seconds = /^(\d+)(?:\.(\d{1,3}))?$/.exec(parts.pop() ?? '');
  if (!seconds || parts.length > 2 || parts.some((part) => !/^\d+$/.test(part))) return null;

  const [minutes = 0, hours = 0] = parts.map(Number).reverse();
  const wholeSeconds = Number(seconds[1]);
  if ((parts.length > 0 && wholeSeconds >= 60) || (parts.length === 2 && minutes >= 60)) return null;
  const milliseconds = (hours * 3600 + minutes * 60 + wholeSeconds) * 1000 +
    Number((seconds[2] ?? '').padEnd(3, '0'));
  return isTime(milliseconds) ? milliseconds : null;
}

export function formatReferenceTime(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const minuteText = hours ? `${hours}:${String(minutes % 60).padStart(2, '0')}` : String(minutes);
  const fraction = String(milliseconds % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${minuteText}:${String(seconds % 60).padStart(2, '0')}${fraction ? `.${fraction}` : ''}`;
}

export function setReferenceBounds(rally: ReferenceRally, startMs: number, endMs: number): ReferenceRally | null {
  if (!isTime(startMs) || !isTime(endMs) || startMs >= endMs ||
    rally.strokeTimesMs.some((time) => time < startMs || time > endMs)) return null;
  return { ...rally, startMs, endMs };
}

export function addReferenceStroke(rally: ReferenceRally, timeMs: number): ReferenceRally | null {
  const { startMs, endMs, strokeTimesMs } = rally;
  if (!isTime(timeMs) || startMs === null || endMs === null ||
    timeMs < startMs || timeMs > endMs || strokeTimesMs.includes(timeMs)) return null;
  return { ...rally, strokeTimesMs: [...strokeTimesMs, timeMs].sort((left, right) => left - right) };
}

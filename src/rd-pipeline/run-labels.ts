import type { FlowNodeReport } from '../flow';

export const reportLabels: Record<FlowNodeReport['status'], string> = {
  waiting: 'Waiting', running: 'Running', complete: 'Complete', reused: 'Cached',
  blocked: 'Blocked', unavailable: 'Unavailable', failed: 'Failed', cancelled: 'Cancelled',
};

export function timeLabel(milliseconds: number) {
  if (milliseconds >= 1000) return `${(milliseconds / 1000).toFixed(2)} s`;
  return `${milliseconds.toFixed(milliseconds < 1 ? 2 : 1)} ms`;
}

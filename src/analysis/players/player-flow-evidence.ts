import type { AvcFrameSelection } from '../../media/scan-avc';
import type { PlayerFrameEvidence } from '../badminton';

/** Evidence is produced in presentation order. The decoder may request a later P frame before an earlier B frame. */
export class PlayerEvidenceStream {
  private readonly rows = new Map<string, PlayerFrameEvidence>();
  private changed = Promise.withResolvers<void>();
  private ended = false;

  constructor(private readonly frames: readonly AvcFrameSelection[]) {}

  append(rows: readonly PlayerFrameEvidence[]) {
    for (const row of rows) {
      const expected = this.frames[this.rows.size];
      if (this.ended || row.frameId !== expected?.id || row.timeUs !== expected.presentationUs) {
        throw new Error('Prepared player evidence does not match the selected recording frames.');
      }
      this.rows.set(row.frameId, row);
    }
    this.notify();
  }

  end() {
    this.ended = true;
    this.notify();
    if (this.rows.size !== this.frames.length) throw new Error('Player alignment ended before all selected frames were prepared.');
  }

  private notify() {
    this.changed.resolve();
    this.changed = Promise.withResolvers<void>();
  }

  async waitFor(frame: AvcFrameSelection) {
    while (!this.rows.has(frame.id)) {
      if (this.ended) throw new Error('Missing evidence for the selected player frame.');
      await this.changed.promise;
    }
  }

  get(frame: AvcFrameSelection) {
    const row = this.rows.get(frame.id);
    if (!row) throw new Error('Missing evidence for the selected player frame.');
    return row;
  }

  async waitForEnd() {
    while (!this.ended) await this.changed.promise;
  }
}

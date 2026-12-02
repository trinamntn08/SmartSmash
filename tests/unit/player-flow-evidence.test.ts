import { expect, it } from 'vitest';
import { PlayerEvidenceStream } from '../../src/analysis/players/player-flow-evidence';

const frames = [0, 2, 1].map((ordinal, index) => ({ id: String(ordinal), presentationUs: index * 1000, ordinal }));
const rows = frames.map(({ id, presentationUs }) => ({ frameId: id, timeUs: presentationUs, offset: null, cutBefore: true }));

it('gates decode-order samples on their own presentation-order evidence and waits for final validation', async () => {
  const stream = new PlayerEvidenceStream(frames);
  let forwardReady = false;
  const forward = stream.waitFor(frames[2]).then(() => { forwardReady = true; });
  stream.append([rows[0]]);
  await stream.waitFor(frames[0]);
  expect(stream.get(frames[0])).toBe(rows[0]);
  expect(forwardReady).toBe(false);
  stream.append(rows.slice(1));
  await forward;
  expect(stream.get(frames[2])).toBe(rows[2]);
  expect(stream.get(frames[1])).toBe(rows[1]);

  let finished = false;
  const terminal = stream.waitForEnd().then(() => { finished = true; });
  await Promise.resolve();
  expect(finished).toBe(false);
  stream.end();
  await terminal;
  expect(finished).toBe(true);
});

it('rejects reordered or truncated evidence and wakes a decoder waiting for a missing frame', async () => {
  const stream = new PlayerEvidenceStream(frames);
  expect(() => stream.append([rows[1]])).toThrow('does not match');
  stream.append([rows[0]]);
  const waiting = stream.waitFor(frames[1]);
  expect(() => stream.end()).toThrow('before all selected frames');
  await expect(waiting).rejects.toThrow('Missing evidence');
});

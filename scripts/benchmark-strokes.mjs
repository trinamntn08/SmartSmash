import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compareStrokeTimes, directionChangeCandidates } from './stroke-benchmark.ts';

const { values: args } = parseArgs({ options: {
  video: { type: 'string' }, counter: { type: 'string' }, reference: { type: 'string' }, trajectory: { type: 'string' },
  candidates: { type: 'string' }, 'expected-count': { type: 'string' }, 'change-pixels': { type: 'string', default: '50' },
  'tolerance-ms': { type: 'string', default: '166.667' }, 'start-ms': { type: 'string', default: '0' }, 'end-ms': { type: 'string' },
} });

function integer(value, label, minimum = 0) {
  const number = Number(value);
  if (value === undefined || value === '' || !Number.isSafeInteger(number) || number < minimum) throw new Error(`Invalid ${label}`);
  return number;
}

function micros(value, label) {
  const number = Number(value);
  if (value === '' || !Number.isFinite(number) || number < 0 || !Number.isSafeInteger(Math.round(number * 1000))) {
    throw new Error(`Invalid ${label}`);
  }
  return Math.round(number * 1000);
}

async function timesFromJson(path, endUs) {
  const values = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  if (!Array.isArray(values) || values.some((value, index) => !Number.isSafeInteger(value) || value < 0 || value > endUs
    || (index > 0 && value <= values[index - 1]))) {
    throw new Error('Event JSON must be a strictly increasing array of video presentation times in microseconds.');
  }
  return values;
}

function counterTimes(clip, timesUs, stream, counter, threshold) {
  const parts = counter.split(':');
  if (parts.length !== 4) throw new Error('Use --counter width:height:x:y for the burned-in counter.');
  const [width, height, x, y] = parts.map((part, index) => integer(part, 'counter coordinate', index < 2 ? 1 : 0));
  const pixels = width * height;
  const size = timesUs.length * pixels;
  if (!Number.isSafeInteger(size) || size > 128 * 1024 * 1024 || x + width > stream.width || y + height > stream.height) {
    throw new Error('Choose a small counter crop within the video frame.');
  }
  const frames = execFileSync('ffmpeg', ['-v', 'error', '-noautorotate', '-i', clip, '-map', '0:v:0',
    '-vf', `format=gray,crop=${width}:${height}:${x}:${y}:exact=1`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'],
  { maxBuffer: size + 1024 });
  if (frames.length !== size) throw new Error('The decoded images and probed video timeline differ.');

  const contacts = [];
  for (let frame = 1; frame < timesUs.length; frame++) {
    let changes = 0;
    const current = frame * pixels;
    for (let index = 0; index < pixels; index++) {
      if ((frames[current + index] > 185) !== (frames[current - pixels + index] > 185)) changes++;
    }
    if (changes > threshold) contacts.push(timesUs[frame]);
  }
  return contacts;
}

async function trajectoryCandidates(path, timesUs, scale) {
  const [header, ...rows] = (await readFile(path, 'utf8')).trim().split(/\r?\n/);
  const fields = header.replace(/^\uFEFF/, '').split(',').map((field) => field.trim().toLowerCase());
  const columns = ['frame', 'x', 'y', 'confidence'].map((field) => fields.indexOf(field));
  if (columns.includes(-1)) throw new Error('Trajectory CSV must contain frame, x, y and confidence columns.');
  let previousFrame = -1;
  const observations = rows.map((row) => {
    const values = row.split(',');
    const [frame, x, y, confidence] = columns.map((column) => Number(values[column] || NaN));
    if (!Number.isSafeInteger(frame) || frame <= previousFrame || frame >= timesUs.length
      || !Number.isFinite(x) || !Number.isFinite(y) || !(confidence >= 0 && confidence <= 1)) {
      throw new Error('Trajectory rows must contain valid coordinates, probabilities and increasing zero-based video frame indices.');
    }
    previousFrame = frame;
    return { timeUs: timesUs[frame], x: x * scale, y: y * scale, confidence };
  });
  if (!observations.length) return [];
  const first = observations[0].timeUs;
  const last = observations.at(-1).timeUs;
  return directionChangeCandidates(timesUs.filter((timeUs) => timeUs >= first && timeUs <= last), observations);
}

if (!args.video || Boolean(args.counter) === Boolean(args.reference) || (args.trajectory && args.candidates)) {
  throw new Error('Use --video FILE and either --counter width:height:x:y or --reference JSON. Optionally score --trajectory CSV or --candidates JSON.');
}
const clip = resolve(args.video);
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
  '-show_entries', 'stream=width,height:frame=best_effort_timestamp_time', '-of', 'json', clip], { maxBuffer: 32 * 1024 * 1024 }));
const times = probe.frames?.map((frame) => Math.round(Number(frame.best_effort_timestamp_time) * 1_000_000)) ?? [];
if (!probe.streams?.[0] || times.length < 2 || times.some((time, index) => !Number.isSafeInteger(time) || (index > 0 && time <= times[index - 1]))) {
  throw new Error('Video needs a readable presentation timeline with distinct frame timestamps.');
}
const timesUs = times.map((time) => time - times[0]);
const durationUs = timesUs.at(-1);
const toleranceUs = micros(args['tolerance-ms'], 'tolerance');
const startUs = micros(args['start-ms'], 'start time');
const endUs = args['end-ms'] === undefined ? durationUs : micros(args['end-ms'], 'end time');
if (endUs <= startUs || endUs > durationUs) throw new Error('Choose an evaluation range within the video timeline.');
const references = args.reference ? await timesFromJson(args.reference, durationUs)
  : counterTimes(clip, timesUs, probe.streams[0], args.counter, integer(args['change-pixels'], 'change-pixels', 1));
if (args['expected-count'] !== undefined && references.length !== integer(args['expected-count'], 'expected-count')) {
  throw new Error(`Detected ${references.length} reference transitions. Check the crop or expected count.`);
}
const detector = args.trajectory ? 'direction-change prototype' : args.candidates ? 'provided event timeline' : null;
const events = args.trajectory ? await trajectoryCandidates(args.trajectory, timesUs, 1280 / probe.streams[0].width)
  : args.candidates ? await timesFromJson(args.candidates, durationUs) : [];
const inRange = (timeUs) => timeUs >= startUs && timeUs <= endUs;
const hash = createHash('sha256');
for await (const bytes of createReadStream(clip)) hash.update(bytes);
console.log(JSON.stringify({
  schemaVersion: 1,
  sourceSha256: hash.digest('hex'),
  referenceKind: args.counter ? 'provisional overlay changes' : 'provided event timeline',
  referenceTimesUs: references,
  detector,
  startUs, endUs, toleranceUs,
  ...(detector ? { detectedTimesUs: events.filter(inRange), metrics: compareStrokeTimes(references.filter(inRange), events.filter(inRange), toleranceUs) } : {}),
}, null, 2));

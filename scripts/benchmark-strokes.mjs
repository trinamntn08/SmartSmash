import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compareStrokeTimes, directionChangeCandidates } from './stroke-benchmark.ts';
import { compareRallyContacts, readRallyLabels } from './rally-benchmark.ts';
import { readYoloObservations, yoloContactVariants } from './yolo-contact-variants.ts';

const { values: args } = parseArgs({ options: {
  video: { type: 'string' }, counter: { type: 'string' }, reference: { type: 'string' }, trajectory: { type: 'string' },
  'rally-labels': { type: 'string' }, 'frame-times': { type: 'boolean' }, 'contact-export': { type: 'string' },
  'yolo-observations': { type: 'string' }, 'yolo-mode': { type: 'string' },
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

async function readJson(path) {
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
}

function checkedEventTimes(values, endUs) {
  if (!Array.isArray(values) || values.some((value, index) => !Number.isSafeInteger(value) || value < 0 || value > endUs
    || (index > 0 && value <= values[index - 1]))) {
    throw new Error('Event JSON must be a strictly increasing array of video presentation times in microseconds.');
  }
  return values;
}

async function timesFromJson(path, endUs) {
  return checkedEventTimes(await readJson(path), endUs);
}

async function timesFromContactExport(path, sourceSha256, endUs) {
  const analysis = await readJson(path);
  if (analysis?.kind !== 'smartsmash-rally-intervals' || analysis.source?.sourceSha256 !== sourceSha256) {
    throw new Error('The contact export does not match the recording SHA-256.');
  }
  if (!Array.isArray(analysis.contacts?.events)) throw new Error('The analysis export does not contain contact evidence.');
  return checkedEventTimes(analysis.contacts.events.map((event) => event?.timeUs), endUs);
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

async function readTrajectory(path, timesUs) {
  const [header, ...rows] = (await readFile(path, 'utf8')).trim().split(/\r?\n/);
  const fields = header.replace(/^\uFEFF/, '').split(',').map((field) => field.trim().toLowerCase());
  const columns = ['frame', 'x', 'y', 'confidence'].map((field) => fields.indexOf(field));
  if (columns.includes(-1)) throw new Error('Trajectory CSV must contain frame, x, y and confidence columns.');
  let previousFrame = -1;
  return rows.map((row) => {
    const values = row.split(',');
    const [frame, x, y, confidence] = columns.map((column) => Number(values[column] || NaN));
    if (!Number.isSafeInteger(frame) || frame <= previousFrame || frame >= timesUs.length
      || !Number.isFinite(x) || !Number.isFinite(y) || !(confidence >= 0 && confidence <= 1)) {
      throw new Error('Trajectory rows must contain valid coordinates, probabilities and increasing zero-based video frame indices.');
    }
    previousFrame = frame;
    return { timeUs: timesUs[frame], x, y, confidence };
  });
}

function trajectoryCandidates(observations, timesUs, scale) {
  if (!observations.length) return [];
  const first = observations[0].timeUs;
  const last = observations.at(-1).timeUs;
  const scaled = observations.map(({ timeUs, x, y, confidence }) => ({ timeUs, x: x * scale, y: y * scale, confidence }));
  return directionChangeCandidates(timesUs.filter((timeUs) => timeUs >= first && timeUs <= last), scaled);
}

async function yoloComparison(labels, hash, stream, timesUs, track, events, detector, startUs, endUs, toleranceUs) {
  const observed = readYoloObservations(await readJson(args['yolo-observations']), hash, stream.width, stream.height, timesUs);
  const { frames, ...settings } = observed;
  const window = { startUs: Math.max(startUs, frames[0].timeUs), endUs: Math.min(endUs, frames.at(-1).timeUs) };
  if (window.startUs > window.endUs) throw new Error('The YOLO observations do not reach the evaluation window.');
  const variants = yoloContactVariants(observed, directionChangeCandidates, track);
  const mode = args['yolo-mode'];
  if (mode && !Object.hasOwn(variants, mode)) throw new Error('The selected YOLO mode needs evidence from its model or trajectory.');
  const selected = Object.entries(variants).filter(([name]) => !mode || name === mode);
  if (detector) selected.push([track ? 'trajectory-direction-change' : detector, events]);
  const evaluatedFrames = frames.filter(({ timeUs }) => timeUs >= window.startUs && timeUs <= window.endUs);
  return {
    ...settings, observedFrames: frames.length, ...window,
    evaluatedFrames: evaluatedFrames.length,
    ...(observed.models.pose && { framesWithArmPose: evaluatedFrames.filter(({ players }) => players.length).length }),
    ...(observed.models.shuttle && { framesWithShuttleBox: evaluatedFrames.filter(({ shuttles }) => shuttles.length).length }),
    variants: Object.fromEntries(selected.map(([name, candidates]) =>
      [name, compareRallyContacts(labels, candidates, window, toleranceUs)])),
  };
}

const referenceInputs = [args.counter, args.reference, args['rally-labels']].filter(Boolean);
const candidateInputs = [args.trajectory, args.candidates, args['contact-export']].filter(Boolean);
if ((args['yolo-observations'] && !args['rally-labels']) || (args['yolo-mode'] && !args['yolo-observations'])) {
  throw new Error('YOLO comparison needs --rally-labels and --yolo-observations together. Select a variant with --yolo-mode.');
}
const frameTimesOnly = args['frame-times'] && !referenceInputs.length;
if (!args.video || referenceInputs.length > 1 || candidateInputs.length > 1
  || (!frameTimesOnly && !referenceInputs.length) || (frameTimesOnly && candidateInputs.length)) {
  throw new Error('Use --video FILE with one of --counter WIDTH:HEIGHT:X:Y, --reference JSON or --rally-labels JSON. '
    + 'Optionally score --trajectory CSV, --candidates JSON or --contact-export JSON. Use --frame-times to emit the indexed timeline.');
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
const hash = createHash('sha256');
for await (const bytes of createReadStream(clip)) hash.update(bytes);
const sourceSha256 = hash.digest('hex');
const timeline = args['frame-times'] ? { frameTimesUs: timesUs } : {};
if (frameTimesOnly) {
  console.log(JSON.stringify({ schemaVersion: 1, sourceSha256, ...timeline }, null, 2));
} else {
  const toleranceUs = micros(args['tolerance-ms'], 'tolerance');
  const startUs = micros(args['start-ms'], 'start time');
  const endUs = args['end-ms'] === undefined ? durationUs : micros(args['end-ms'], 'end time');
  if (endUs <= startUs || endUs > durationUs) throw new Error('Choose an evaluation range within the video timeline.');
  const labels = args['rally-labels'] ? readRallyLabels(await readJson(args['rally-labels']), sourceSha256, durationUs) : null;
  const references = labels ? labels.rallies.flatMap(({ contacts }) => contacts.map(({ timeUs }) => timeUs))
    : args.reference ? await timesFromJson(args.reference, durationUs)
      : counterTimes(clip, timesUs, probe.streams[0], args.counter, integer(args['change-pixels'], 'change pixels', 1));
  if (args['expected-count'] !== undefined && references.length !== integer(args['expected-count'], 'expected count')) {
    throw new Error(`Detected ${references.length} reference events. Check the reference or expected count.`);
  }
  const detector = args['contact-export'] ? 'SmartSmash automatic contact evidence'
    : args.trajectory ? 'direction-change prototype' : args.candidates ? 'provided event timeline' : null;
  const track = args.trajectory ? await readTrajectory(args.trajectory, timesUs) : undefined;
  const events = args['contact-export'] ? await timesFromContactExport(args['contact-export'], sourceSha256, durationUs)
    : track ? trajectoryCandidates(track, timesUs, 1280 / probe.streams[0].width)
      : args.candidates ? await timesFromJson(args.candidates, durationUs) : [];
  const yolo = args['yolo-observations'] ? await yoloComparison(labels, sourceSha256, probe.streams[0], timesUs,
    track, events, detector, startUs, endUs, toleranceUs) : undefined;
  const inRange = (timeUs) => timeUs >= startUs && timeUs <= endUs;
  const report = detector && (labels ? compareRallyContacts(labels, events, { startUs, endUs }, toleranceUs) : {
    detectedTimesUs: events.filter(inRange),
    metrics: compareStrokeTimes(references.filter(inRange), events.filter(inRange), toleranceUs),
  });
  console.log(JSON.stringify({
    schemaVersion: 1,
    sourceSha256,
    referenceKind: labels ? 'provided rally annotations' : args.counter ? 'provisional overlay changes' : 'provided event timeline',
    referenceTimesUs: references,
    detector,
    startUs, endUs, toleranceUs,
    ...timeline,
    ...report,
    ...(yolo && { yolo }),
  }, null, 2));
}

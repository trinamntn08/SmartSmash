import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { resolve, extname } from 'node:path';
import { parseArgs } from 'node:util';
import { METRIC_VERSION } from '../src/measurement/contracts.ts';
import { benchmarkPairedSpeed } from './paired-speed-benchmark.ts';

const src = new URL('../src/', import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    return next(context.parentURL?.startsWith(src.href) && specifier.startsWith('.') && !extname(specifier)
      ? specifier + '.ts' : specifier, context);
  },
});
const { measureSideOnCapture, verifyCaptureClock } = await import('../src/measurement/flight-capture.ts');
const { sourceFrameId } = await import('../src/measurement/timing.ts');

const { values } = parseArgs({ options: {
  video: { type: 'string' }, evidence: { type: 'string' }, help: { type: 'boolean' },
} });
if (!values.video || values.help) {
  console.log('node scripts/verify-flight-capture.mjs --video original.mp4 [--evidence private-capture.json]');
  console.log('Without evidence, print a template. Supply independently verified hardware data and observations for a research trial.');
  process.exit(values.help ? 0 : 1);
}

const video = resolve(values.video);
const limits = { maxBuffer: 128 * 1024 * 1024, timeout: 120_000, windowsHide: true };
const hash = createHash('sha256');
for await (const chunk of createReadStream(video)) hash.update(chunk);
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries',
  'stream=id,width,height,time_base,codec_name:stream_side_data=rotation:packet=pts,dts,duration,flags', '-of', 'json', video], limits));
const stream = probe.streams?.[0];
if (probe.streams?.length !== 1 || stream.codec_name !== 'h264' || stream.side_data_list?.some(s => s.rotation) ||
    !probe.packets?.length || !Number.isSafeInteger(Number(stream.id))) {
  throw Error('Use an unrotated original MP4 with one AVC video track and packet timestamps.');
}
const [numerator, denominator] = stream.time_base.split('/').map(Number);
const clip = { sourceSha256: hash.digest('hex'), trackId: Number(stream.id) };
const origin = probe.packets.reduce((min, p) => Math.min(min, p.pts), Infinity);
const samples = probe.packets.map(({ pts, dts, duration, flags }, ordinal) => ({
  ordinal, ptsTicks: pts, dtsTicks: dts, durationTicks: duration, sync: flags.includes('K'),
  presentationUs: Math.round((pts - origin) * numerator * 1e6 / denominator),
  exposure: flags.includes('C') ? 'corrupt' : 'uncertain',
}));
const source = { clip, samples, timeBase: { numerator, denominator }, width: stream.width, height: stream.height };
const timeline = samples.slice().sort((a,b) => a.ptsTicks - b.ptsTicks);
if (!values.evidence) {
  console.log(JSON.stringify({
    schemaVersion: 1, recordingSetup: '', session: '',
    source, clock: {
      kind: 'hardware-exposures', fps: null, exposureUs: null, readoutUs: null, clockToleranceUs: null,
      map: { schemaVersion: 1, clip, epoch: '', route: null, segments: [{
        id: '', firstOrdinal: 0, lastOrdinal: samples.length - 1, ptsOriginTicks: origin,
        captureOriginUs: null, rateNumerator: null, rateDenominator: null, tolerancePpm: null, evidenceId: '',
      }] },
      exposures: timeline.map(({ ordinal }) => ({ ordinal, frameId: sourceFrameId(clip, ordinal), sequence: null, sensorUs: null })),
    },
    target: { sourceSha256: clip.sourceSha256, id: '', revision: 1, targetFrameId: '', framingId: '',
      cornersPx: [], cornersM: [], cornerRadiusPx: [], relativeScaleTolerance: { x: null, y: null },
      checkLength: { endpointsPx: [], lengthM: null, toleranceM: null }, landmarksPx: [] },
    attempts: [{
      impact: { beforeFrameId: '', afterFrameId: '', rowsPx: [], evidence: 'ambiguous' },
      flightEndPresentationUs: null, region: { x: 0, y: 0, width: source.width, height: source.height },
      framing: { framingId: '', nearShotPx: [], endPx: [] },
      lane: { distanceM: null, maxDeviationM: null, evidenceId: '', straight: false },
      reference: null, controlReason: null,
    }],
  }, null, 2));
  process.exit(0);
}

// Derive timestamps and pixels afresh. Never use estimates, sample tables or image arrays from the manifest.
const evidence = JSON.parse((await readFile(values.evidence, 'utf8')).replace(/^\uFEFF/, ''));
if (evidence.schemaVersion !== 1 || !Array.isArray(evidence.attempts) || !evidence.attempts.length ||
    evidence.source?.clip?.sourceSha256 !== clip.sourceSha256 || evidence.source?.clip?.trackId !== clip.trackId) {
  throw Error('Use capture evidence for this exact source and at least one attempt.');
}
const { clock, target, recordingSetup, session } = evidence;
// Only a one-to-one hardware log can change an uncertain exposure to distinct. The verifier
// rejects inconsistent identities, gaps, non-monotone counters, corrupt packets and rate errors.
const acquisition = { ...source, samples: samples.map(s => s.exposure === 'uncertain' ? { ...s, exposure: 'distinct' } : s) };
const check = verifyCaptureClock(acquisition, clock);
const output = { schemaVersion: 1, researchOnly: true, recordingSetup, metricVersion: METRIC_VERSION, attempts: [] };
for (const attempt of evidence.attempts) {
  const { impact, flightEndPresentationUs, region, lane, framing, reference, controlReason } = attempt;
  const first = timeline.findIndex(s => sourceFrameId(clip, s.ordinal) === impact.afterFrameId);
  if (first < 1 || sourceFrameId(clip, timeline[first-1].ordinal) !== impact.beforeFrameId) {
    throw Error('Use two consecutive source frame IDs surrounding contact.');
  }
  const impactPresentationUs = Math.round((timeline[first].presentationUs + timeline[first - 1].presentationUs) / 2);
  const result = check.ok ? measureSideOnCapture({
    source: acquisition, clock, target, impact, flightEndPresentationUs, lane, framing,
    crops: decode(first, check.value.frames, region, flightEndPresentationUs),
  }) : check;
  output.attempts.push({
    session, sourceSha256: clip.sourceSha256, impactPresentationUs, reference, controlReason,
    estimate: result.ok ? result.value.measurement : null, issue: result.ok ? null : result.issue,
  });
}
benchmarkPairedSpeed(output, METRIC_VERSION); // Validate paired identity and control annotations before export.
console.log(JSON.stringify(output, null, 2));

function decode(first, frames, { x, y, width, height }, flightEndUs) {
  if (![x,y,width,height].every(Number.isSafeInteger) || width < 7 || height < 7 || x < 0 || y < 0 ||
    x + width > source.width || y + height > source.height) throw Error('Use an in-frame analysis region.');
  const selected = [];
  for (let i = first; i < frames.length; ++i) {
    if (frames[i].captureUs - frames[first].captureUs > 60_000 || frames[i].presentationUs >= flightEndUs) break;
    selected.push(frames[i]);
  }
  const stride = width * height;
  if (!selected.length || stride * selected.length > limits.maxBuffer) throw Error('Choose a bounded post-contact window.');
  const result = spawnSync('ffmpeg', ['-v', 'info', '-nostdin', '-noautorotate', '-copyts', '-i', video, '-map', '0:v:0',
    '-vf', `trim=start_frame=${first}:end_frame=${first + selected.length},format=gray,crop=${width}:${height}:${x}:${y}:exact=1,showinfo`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], limits);
  const times = Array.from(result.stderr?.toString().matchAll(/\bn:\s*\d+\s+pts:\s*(-?\d+)/g) ?? [], m => Number(m[1]));
  if (result.status !== 0 || result.stdout.length !== selected.length * stride || times.length !== selected.length ||
    selected.some((f, i) => f.ptsTicks !== times[i])) throw Error('Decoded frames do not match the original packet timestamps.');
  return selected.map((f, i) => ({ frameId: f.id, x, y, width, height, luma: result.stdout.subarray(i*stride, (i+1)*stride) }));
}

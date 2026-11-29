import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const fixture = JSON.parse(readFileSync(new URL('../tests/fixtures/browser-v1.json', import.meta.url), 'utf8'));
const { width, height, frameCount, framesPerSecond, target, shots, cork } = fixture;
const output = fileURLToPath(new URL('../.tmp/browser-fixtures/', import.meta.url));
const recording = join(output, 'synthetic-smashes.mp4');
const manifest = join(output, 'synthetic-smashes.timing.json');
const retimed = join(output, 'unverified-retimed.mp4');
const fragmented = join(output, 'fragmented-avc.mp4');
const background = Buffer.alloc(width * height * 3);

function rectangle(frame, x, y, w, h, color) {
  for (let row = y; row < y + h; row += 1) {
    for (let col = x; col < x + w; col += 1) {
      const offset = (row * width + col) * 3;
      frame[offset] = color[0];
      frame[offset + 1] = color[1];
      frame[offset + 2] = color[2];
    }
  }
}

function circle(frame, x, y, radius, color) {
  for (let row = Math.floor(y - radius); row <= y + radius; row += 1) {
    for (let col = Math.floor(x - radius); col <= x + radius; col += 1) {
      if (Math.hypot(col - x, row - y) <= radius) rectangle(frame, col, row, 1, 1, color);
    }
  }
}

rectangle(background, 0, 0, width, height, [20, 42, 49]);
rectangle(background, 0, 272, width, 88, [19, 69, 64]);
rectangle(background, 0, 273, width, 2, [87, 142, 123]);
rectangle(background, 0, 341, width, 2, [87, 142, 123]);
for (const [x, y] of target.landmarks) circle(background, x, y, 5, [241, 121, 77]);

function* renderFrames() {
  for (let frameNumber = 1; frameNumber <= frameCount; frameNumber += 1) {
    const frame = Buffer.from(background);
    // The counter makes every synthetic exposure distinct, including idle frames.
    for (let bit = 0; bit < 7; bit += 1) {
      if (frameNumber & (1 << bit)) rectangle(frame, 475 + bit * 12, 19, 8, 8, [159, 204, 192]);
    }
    if (frameNumber === target.frame) {
      rectangle(frame, 64, 72, 529, 2, [162, 199, 144]);
      rectangle(frame, 64, 319, 529, 2, [162, 199, 144]);
      rectangle(frame, 64, 72, 2, 249, [162, 199, 144]);
      rectangle(frame, 591, 72, 2, 249, [162, 199, 144]);
      for (const [x, y] of target.corners) circle(frame, x, y, 6, [212, 255, 155]);
      rectangle(frame, 140, 239, 201, 3, [131, 197, 236]);
      for (const [x, y] of target.checkPoints) circle(frame, x, y, 6, [131, 197, 236]);
    }
    const shot = shots.find(({ before }) => frameNumber >= before && frameNumber <= before + 8);
    if (shot) {
      const offset = frameNumber - shot.before;
      const secondsSinceImpact = Math.max(0, offset - 0.5) / framesPerSecond;
      const x = cork.startX + cork.pixelsPerMetre * shot.speedMps * secondsSinceImpact;
      if (offset <= 1) rectangle(frame, 92 + offset * 20, 167, 5, 27, [193, 221, 173]);
      circle(frame, x - 8, cork.y, 7, [169, 195, 193]);
      circle(frame, x, cork.y, 5, [255, 255, 250]);
    }
    yield frame;
  }
}

mkdirSync(output, { recursive: true });
const encoder = spawn('ffmpeg', [
  '-v', 'error', '-y', '-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', `${width}x${height}`,
  '-framerate', String(framesPerSecond), '-i', 'pipe:0', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
  '-crf', '12', '-bf', '0', '-g', '12', '-sc_threshold', '0', '-threads', '1',
  '-fps_mode', 'passthrough', '-enc_time_base', `1:${framesPerSecond}`,
  '-video_track_timescale', '125000', '-use_editlist', '0', '-movflags', '+faststart', recording,
], { stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
await Promise.all([
  pipeline(Readable.from(renderFrames()), encoder.stdin),
  new Promise((resolve, reject) => {
    encoder.once('error', reject);
    encoder.once('close', (code) => code === 0 ? resolve() : reject(new Error(`FFmpeg exited with code ${code}`)));
  }),
]);

function probeVideo(...args) {
  return JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', ...args, '-of', 'json', recording,
  ], { encoding: 'utf8', windowsHide: true }));
}

const raw = probeVideo('-ignore_editlist', '1', '-show_streams', '-show_packets');
const decoded = probeVideo('-show_frames', '-show_entries', 'frame=best_effort_timestamp');
const frameHashes = execFileSync('ffmpeg', [
  '-v', 'error', '-i', recording, '-an', '-fps_mode', 'passthrough', '-f', 'framehash', '-',
], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)
  .filter((line) => !line.startsWith('#')).map((line) => line.split(',').at(-1).trim());
const stream = raw.streams[0];
const [numerator, denominator] = stream.time_base.split('/').map(Number);
const timeBase = { numerator, denominator };
const tickUs = numerator * 1_000_000 / denominator;
const frameIntervalUs = 1_000_000 / framesPerSecond;

if (stream.width !== width || stream.height !== height || stream.codec_name !== 'h264' ||
    raw.packets.length !== frameCount || decoded.frames.length !== frameCount ||
    frameHashes.length !== frameCount || new Set(frameHashes).size !== frameCount) {
  throw new Error('FFprobe did not find the generated source geometry, codec and exposure count.');
}

const samples = raw.packets.map((packet, ordinal) => {
  const presentationUs = packet.pts * tickUs;
  if (presentationUs !== ordinal * frameIntervalUs || packet.duration * tickUs !== frameIntervalUs ||
      packet.dts !== packet.pts || decoded.frames[ordinal].best_effort_timestamp !== packet.pts) {
    throw new Error(`Generated sample ${ordinal} disagrees with the independent timeline or decoded order.`);
  }
  return {
    ordinal, ptsTicks: packet.pts, dtsTicks: packet.dts, durationTicks: packet.duration, presentationUs,
    sync: packet.flags.includes('K'), exposure: 'distinct',
  };
});

const file = readFileSync(recording);
const clip = { sourceSha256: createHash('sha256').update(file).digest('hex'), trackId: Number(stream.id) };
const captureMap = {
  schemaVersion: fixture.schemaVersion, clip, route: 'synthetic', epoch: 'generated-exposure-0',
  segments: [{
    id: 'generated-contiguous', firstOrdinal: 0, lastOrdinal: samples.length - 1,
    ptsOriginTicks: samples[0].ptsTicks, captureOriginUs: 0, rateNumerator: 1, rateDenominator: 1,
    tolerancePpm: 0, evidenceId: 'browser-v1-renderer-and-ffprobe',
  }],
};
writeFileSync(manifest, JSON.stringify({
  schemaVersion: fixture.schemaVersion, kind: 'smartsmash-synthetic-avc', sourceByteLength: file.length,
  codedWidth: width, codedHeight: height, timeBase, captureMap, samples,
}, null, 2) + '\n');

execFileSync('ffmpeg', [
  '-v', 'error', '-y', '-i', recording, '-an', '-vf', 'setpts=2*PTS,fps=30',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', retimed,
], { stdio: 'inherit', windowsHide: true });

// Keep the fragment headers and samples spread across more than one importer read.
execFileSync('ffmpeg', [
  '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=2',
  '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-threads', '1',
  '-g', '15', '-bf', '2', '-sc_threshold', '0', '-b:v', '4M', '-minrate', '4M', '-maxrate', '4M',
  '-bufsize', '4M', '-x264-params', 'nal-hrd=cbr', '-use_editlist', '0',
  '-movflags', '+empty_moov+frag_keyframe+default_base_moof', fragmented,
], { stdio: 'inherit', windowsHide: true });
if (readFileSync(fragmented).length <= 512 * 1024) throw new Error('Fragmented fixture must span multiple importer reads.');

const demo = fileURLToPath(new URL('../.tmp/web-public/demo/', import.meta.url));
mkdirSync(demo, { recursive: true });
copyFileSync(recording, join(demo, 'synthetic-smashes.mp4'));
copyFileSync(manifest, join(demo, 'synthetic-smashes.timing.json'));

const frames = join(demo, 'frames');
mkdirSync(frames, { recursive: true });
execFileSync('ffmpeg', [
  '-v', 'error', '-y', '-i', recording, '-map', '0:v:0', '-an', '-fps_mode', 'passthrough',
  '-frames:v', String(frameCount), '-threads', '1', '-start_number', '1', join(frames, 'frame-%04d.png'),
], { stdio: 'inherit', windowsHide: true });
const frameSha256 = samples.map(({ ordinal }) => {
  const name = `frame-${String(ordinal + 1).padStart(4, '0')}.png`;
  return createHash('sha256').update(readFileSync(join(frames, name))).digest('hex');
});
writeFileSync(join(demo, 'synthetic-smashes.frames.json'), JSON.stringify({
  schemaVersion: fixture.schemaVersion, sourceSha256: clip.sourceSha256, frameSha256,
}) + '\n');

console.log(`Verified ${samples.length} generated AVC samples with FFprobe in ${output}`);

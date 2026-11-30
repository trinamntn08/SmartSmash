import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const sourceUrl = new URL('../../src/', import.meta.url);
const cacheDirectory = fileURLToPath(new URL('../../.tmp/rd-court-cache/', import.meta.url));

// App imports omit extensions for Vite. Resolve those same modules in the local Node process.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(sourceUrl.href) && specifier.startsWith('.') && !extname(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const { findActiveCourt } = await import('../../src/analysis/court/find-active-court.ts');
const { readCourtLuminance } = await import('../../src/analysis/court/court-alignment.ts');

function run(tool, args, maxBuffer) {
  try {
    return execFileSync(tool, args, { maxBuffer, timeout: 120_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Install ${tool} and make it available on PATH.`);
    if (error.code === 'ETIMEDOUT') throw new Error(`${tool} timed out reading the video.`);
    const detail = error.stderr?.toString().trim().split(/\r?\n/)[0];
    throw new Error(detail ? `${tool} could not read this recording. ${detail}` : `${tool} could not read this recording.`);
  }
}

function probe(input, countFrames = false) {
  const count = countFrames ? ['-count_frames'] : [];
  const output = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', ...count,
    '-show_entries', 'stream=width,height,nb_frames,nb_read_frames:stream_side_data=rotation', '-of', 'json', input]);
  const stream = JSON.parse(output).streams?.[0];
  if (!stream?.width || !stream?.height) throw new Error('The file has no readable video track.');
  return stream;
}

function decodeSamples(input) {
  const stream = probe(input);
  const frameCount = Number(stream.nb_frames) || Number(probe(input, true).nb_read_frames);
  if (!Number.isSafeInteger(frameCount) || frameCount < 1) throw new Error('The video has no decodable frames.');
  const quarterTurn = Math.abs(stream.side_data_list?.[0]?.rotation ?? 0) % 180 === 90;
  const [sourceWidth, sourceHeight] = quarterTurn ? [stream.height, stream.width] : [stream.width, stream.height];
  const scale = Math.min(1, 720 / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const count = Math.min(frameCount, 13);
  const indices = Array.from({ length: count }, (_, index) => Math.floor((index + 0.5) * frameCount / count));
  const select = indices.map((index) => `eq(n\\,${index})`).join('+');
  const frames = run('ffmpeg', ['-v', 'error', '-threads', '2', '-i', input, '-map', '0:v:0',
    '-vf', `select=${select},scale=${width}:${height}:flags=bilinear`, '-frames:v', String(count),
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], count * width * height * 4 + 4096);
  if (frames.length !== count * width * height * 4) throw new Error('Could not decode all the sampled frames.');
  return { metadata: { sourceWidth, sourceHeight, width, height, count }, frames };
}

async function loadSamples(input) {
  const info = await stat(input);
  if (!info.isFile()) throw new Error('Choose a local video file.');
  const key = createHash('sha256').update(JSON.stringify([1, input, info.size, info.mtimeMs])).digest('hex');
  const path = join(cacheDirectory, `${key}.frames`);
  try {
    const data = await readFile(path);
    const boundary = data.indexOf(10);
    if (boundary < 1 || boundary > 256) throw new Error('Invalid sample cache header.');
    const metadata = JSON.parse(data.subarray(0, boundary));
    const frames = data.subarray(boundary + 1);
    if (frames.length === metadata.count * metadata.width * metadata.height * 4) return { metadata, frames };
  } catch {
    // Sample caching is optional. Re-decode whenever the cache is missing or unreadable.
  }
  const decoded = decodeSamples(input);
  const temporary = `${path}.${randomUUID()}.part`;
  try {
    await mkdir(cacheDirectory, { recursive: true });
    const header = Buffer.from(`${JSON.stringify(decoded.metadata)}\n`);
    await writeFile(temporary, Buffer.concat([header, decoded.frames]));
    await rename(temporary, path);
  } catch {
    await rm(temporary, { force: true }).catch(() => {});
  }
  return decoded;
}

async function main() {
  if (!process.argv[2]) throw new Error('Supply a local video path.');
  const input = await realpath(process.argv[2]).catch(() => { throw new Error('The video file could not be opened.'); });
  const { metadata, frames } = await loadSamples(input);
  const { width, height, sourceWidth, sourceHeight, count } = metadata;
  const start = performance.now();
  const sampleSize = width * height;
  const samples = [];
  let color;
  for (let index = 0; index < count; index++) {
    const rgba = new Uint8ClampedArray(frames.buffer, frames.byteOffset + index * sampleSize * 4, sampleSize * 4);
    const luminance = new Uint8Array(sampleSize);
    readCourtLuminance(rgba, luminance);
    samples.push(luminance);
    if (index === Math.floor(count / 2)) color = rgba;
  }
  // FFmpeg samples can yield a weak bright fit before the fitter sees the dark markings.
  const result = findActiveCourt({ width, height, samples, color }, { checkWeakBrightFit: true });
  const base = { status: result.status, width: sourceWidth, height: sourceHeight, fitMs: Math.round(performance.now() - start) };
  const point = ({ x, y }) => [x * sourceWidth / width, y * sourceHeight / height];
  const output = result.status === 'detected' ? {
    ...base, corners: result.corners.map(point), lines: result.lines.map((line) => line.map(point)),
  } : { ...base, reason: result.reason };
  console.log(JSON.stringify(output));
}

await main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

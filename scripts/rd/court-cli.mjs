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
const { calibrateCourt } = await import('../../src/analysis/court/court-geometry.ts');
const { estimateCourtNet } = await import('../../src/analysis/court/court-net.ts');
const { invertMatrix3 } = await import('../../src/geometry/projective.ts');

function run(tool, args, maxBuffer, timeout = 120_000) {
  try {
    return execFileSync(tool, args, { maxBuffer, timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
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
    '-show_entries', 'stream=width,height,codec_name,nb_frames,nb_read_frames:stream_side_data=rotation:format=format_name',
    '-of', 'json', input]);
  const { streams, format } = JSON.parse(output);
  const stream = streams?.[0];
  if (!stream?.width || !stream?.height) throw new Error('The file has no readable video track.');
  return { stream, format };
}

function readFrames(input, selection, width, height, count, inputOptions = [], timeout) {
  const bytes = count * width * height * 4;
  return run('ffmpeg', ['-v', 'error', '-threads', '2', ...inputOptions, '-i', input, '-map', '0:v:0',
    '-vf', `${selection},scale=${width}:${height}:flags=bilinear`, '-frames:v', String(count),
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], bytes + 4096, timeout);
}

function sampleIndices(frameCount) {
  const count = Math.min(frameCount, 13);
  return Array.from({ length: count }, (_, index) => Math.floor((index + 0.5) * frameCount / count));
}

function seekSamples(input, width, height, reportedFrameCount) {
  const deadline = performance.now() + 15_000;
  try {
    const output = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_packets',
      '-show_entries', 'packet=pts,pts_time,flags', '-of', 'json', input], 32 * 1024 * 1024, 10_000);
    const packets = JSON.parse(output).packets?.filter(({ flags }) => !flags.includes('D'));
    if (!packets?.length || (reportedFrameCount && packets.length !== reportedFrameCount)) return null;
    if (packets.some(({ pts, pts_time }) => !Number.isSafeInteger(pts) || !Number.isFinite(Number(pts_time)))) return null;
    packets.sort((a, b) => a.pts - b.pts);
    if (packets[0].pts < 0 || packets.some(({ pts }, index) => index > 0 && pts === packets[index - 1].pts)) return null;

    const frames = [];
    for (const index of sampleIndices(packets.length)) {
      const { pts, pts_time: time } = packets[index];
      const remaining = Math.floor(deadline - performance.now());
      if (remaining <= 0) return null;
      // Seek before the target, then require its exact presentation timestamp.
      const seek = Math.max(0, Number(time) - 0.01).toFixed(6);
      const frame = readFrames(input, `trim=start_pts=${pts}:end_pts=${pts + 1}`, width, height, 1,
        ['-seek_timestamp', '1', '-ss', seek, '-copyts'], remaining);
      if (frame.length !== width * height * 4) return null;
      frames.push(frame);
    }
    return { frames: Buffer.concat(frames), count: frames.length };
  } catch {
    return null;
  }
}

function decodeSamples(input) {
  const { stream, format } = probe(input);
  const quarterTurn = Math.abs(stream.side_data_list?.[0]?.rotation ?? 0) % 180 === 90;
  const [sourceWidth, sourceHeight] = quarterTurn ? [stream.height, stream.width] : [stream.width, stream.height];
  const scale = Math.min(1, 720 / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const reportedFrameCount = Number(stream.nb_frames);
  // AVC MP4 stores a video access unit per packet, including in fragmented recordings.
  const seekableAvc = stream.codec_name === 'h264' && format?.format_name?.split(',').includes('mp4');
  // A single decode is cheaper than starting a process per sample on a short clip.
  const sampled = seekableAvc && (!reportedFrameCount || reportedFrameCount > 390)
    ? seekSamples(input, width, height, reportedFrameCount)
    : null;
  if (sampled) return { metadata: { sourceWidth, sourceHeight, width, height, count: sampled.count }, frames: sampled.frames };

  const frameCount = reportedFrameCount || Number(probe(input, true).stream.nb_read_frames);
  if (!Number.isSafeInteger(frameCount) || frameCount < 1) throw new Error('The video has no decodable frames.');
  const indices = sampleIndices(frameCount);
  const count = indices.length;
  const select = indices.map((index) => `eq(n\\,${index})`).join('+');
  const frames = readFrames(input, `select=${select}`, width, height, count);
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
  if (result.status !== 'detected') {
    console.log(JSON.stringify({ ...base, reason: result.reason }));
    return;
  }
  const toCourt = result.net ? null : calibrateCourt(result.corners);
  const toImage = toCourt && invertMatrix3(toCourt);
  const net = result.net ?? (toImage && estimateCourtNet(toImage, width, height));
  console.log(JSON.stringify({
    ...base, corners: result.corners.map(point), lines: result.lines.map((line) => line.map(point)),
    alignment: result.alignment, netY: result.netY,
    ...(net && { net: net.map(point), netEstimated: !result.net }),
  }));
}

await main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

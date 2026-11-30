import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';
import { directionChangeCandidates } from './stroke-benchmark.ts';
import { readYoloObservations, yoloContactVariants } from './yolo-contact-variants.ts';

const run = promisify(execFile);
const maxUploadBytes = 1024 ** 3;

class PreviewError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function reply(response: ServerResponse, status: number, data: unknown) {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function saveRecording(request: IncomingMessage, recording: string, signal: AbortSignal) {
  let bytes = 0;
  const hash = createHash('sha256');
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > maxUploadBytes) {
        callback(new PreviewError(413, 'The YOLO preview accepts recordings up to 1 GB.'));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(request, limit, createWriteStream(recording, { flags: 'wx' }), { signal });
  return hash.digest('hex');
}

async function clearTemporaryPreview(directory: string) {
  await Promise.all(['recording.mp4', 'observations.json', 'cancel'].map((name) => unlink(join(directory, name)).catch(() => {})));
  await rmdir(directory).catch(() => {});
}

async function analyze(directory: string, sourceSha256: string, frameLimit: number, signal: AbortSignal) {
  const recording = join(directory, 'recording.mp4');
  const output = join(directory, 'observations.json');
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-read_intervals', `%+#${frameLimit + 32}`, '-show_entries',
    'stream=width,height:frame=best_effort_timestamp_time', '-of', 'json', recording],
  { signal, timeout: 60_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  const probe = JSON.parse(stdout);
  const stream = probe.streams?.[0];
  const times = (probe.frames ?? []).slice(0, frameLimit).map((frame: { best_effort_timestamp_time?: string }) =>
    Math.round(Number(frame.best_effort_timestamp_time) * 1_000_000)) as number[];
  if (!stream || !times.length || times.some((time, i) => !Number.isSafeInteger(time) || (i > 0 && time <= times[i - 1]))) {
    throw new PreviewError(422, 'YOLO could not read a frame timeline for this recording.');
  }
  const timesUs = times.map((time) => time - times[0]);
  const modelArgs = [['--pose-model', process.env.SMARTSMASH_YOLO_POSE_MODEL],
    ['--shuttle-model', process.env.SMARTSMASH_YOLO_SHUTTLE_MODEL]].flatMap(([flag, checkpoint]) =>
    checkpoint ? [flag!, checkpoint] : []);
  const python = process.env.SMARTSMASH_YOLO_PYTHON || 'python';
  const cancellation = join(directory, 'cancel');
  // The Windows virtual environment uses a process launcher. Let the real Python process finish
  // its current batch and close FFmpeg before deleting the temporary recording.
  const cancel = () => writeFileSync(cancellation, '');
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await run(python, [resolve('scripts/yolo-contact-observations.py'), '--video', recording, '--output', output,
      '--cancel-file', cancellation, '--end-frame', String(timesUs.length - 1), ...modelArgs],
    { timeout: 15 * 60_000, windowsHide: true });
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', cancel);
  }
  const raw = JSON.parse(await readFile(output, 'utf8'));
  const evidence = readYoloObservations(raw, sourceSha256, stream.width, stream.height, timesUs);
  return {
    analyzedFrames: evidence.frames.length,
    analyzedThroughUs: evidence.frames.at(-1)!.timeUs,
    poseFrames: evidence.frames.filter(({ players }) => players.length).length,
    shuttleFrames: evidence.frames.filter(({ shuttles }) => shuttles.length).length,
    variants: yoloContactVariants(evidence, directionChangeCandidates),
  };
}

export function localYoloPreview(): Plugin {
  const frameLimit = Number(process.env.SMARTSMASH_YOLO_FRAMES || '120');
  if (!Number.isInteger(frameLimit) || frameLimit < 1 || frameLimit > 900) {
    throw new Error('SMARTSMASH_YOLO_FRAMES must be an integer from 1 to 900.');
  }
  const active = new Set<AbortController>();
  return {
    name: 'smartsmash-local-yolo-preview',
    apply: 'serve',
    configureServer(server) {
      server.httpServer?.once('close', () => active.forEach((controller) => controller.abort()));
      server.middlewares.use('/__smartsmash/yolo', async (request, response) => {
        const host = request.headers.host;
        if (request.method !== 'POST' || !host || !/^127\.0\.0\.1:\d+$/.test(host)
          || request.headers.origin !== `http://${host}` || request.socket.remoteAddress !== '127.0.0.1') {
          reply(response, 403, { error: 'YOLO requires a recording selected in this local preview.' });
          return;
        }
        if (Number(request.headers['content-length']) > maxUploadBytes) {
          reply(response, 413, { error: 'The YOLO preview accepts recordings up to 1 GB.' });
          return;
        }
        if ([...active].filter(({ signal }) => !signal.aborted).length >= 2) {
          reply(response, 503, { error: 'YOLO is busy in other preview tabs. Reopen the recording when a scan finishes.' });
          return;
        }
        const controller = new AbortController();
        active.add(controller);
        response.once('close', () => { if (!response.writableEnded) controller.abort(); });
        let temp: string | undefined;
        try {
          temp = await mkdtemp(join(tmpdir(), 'smartsmash-yolo-'));
          const sourceSha256 = await saveRecording(request, join(temp, 'recording.mp4'), controller.signal);
          const result = await analyze(temp, sourceSha256, frameLimit, controller.signal);
          reply(response, 200, result);
        } catch (error) {
          if (!controller.signal.aborted) {
            if (!(error instanceof PreviewError)) server.config.logger.error(`YOLO preview failed: ${String(error)}`);
            reply(response, error instanceof PreviewError ? error.status : 422,
              { error: error instanceof PreviewError ? error.message : 'YOLO analysis failed. Check the local preview log.' });
          } else {
            reply(response, 409, { error: 'YOLO analysis was canceled.' });
          }
        } finally {
          if (temp) await clearTemporaryPreview(temp);
          active.delete(controller);
        }
      });
    },
  };
}

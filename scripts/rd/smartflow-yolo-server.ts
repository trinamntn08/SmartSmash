import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';

type Model = 'pose' | 'shuttle';

/** Resolve only operator-configured paths. Browser requests select a known model by name. */
export function smartFlowYoloPaths(root: string) {
  const tmp = join(root, '.tmp');
  const lab = join(tmp, 'yolo-contact-lab');
  function local(variable: string, ...paths: string[]) {
    const configured = process.env[variable];
    return configured ? resolve(root, configured) : paths.find(path => existsSync(path)) ?? paths[0];
  }
  const executable = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
  return {
    python: local('SMARTSMASH_YOLO_PYTHON', join(lab, '.venv', executable), join(tmp, 'yolo-venv', executable)),
    pose: local('SMARTSMASH_YOLO_POSE_MODEL', join(lab, 'models/yolo11n-pose.pt'), join(tmp, 'models/yolo11n-pose.pt')),
    shuttle: local('SMARTSMASH_YOLO_SHUTTLE_MODEL', join(lab, 'models/yolo11s-ball.pt'), join(tmp, 'models/yolo11s-ball.pt')),
  };
}

function openWorker(root: string, paths: ReturnType<typeof smartFlowYoloPaths>) {
  const config = join(root, '.tmp/yolo-config');
  mkdirSync(config, { recursive: true });
  const child = spawn(paths.python, ['-u', join(root, 'scripts/rd/smartflow-yolo.py'), paths.pose, paths.shuttle], {
    cwd: config, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, YOLO_CONFIG_DIR: config, YOLO_AUTOINSTALL: 'false', YOLO_OFFLINE: 'true' },
  });
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', (data: string) => { diagnostics = (diagnostics + data).slice(-2000); });
  child.on('error', (error) => { diagnostics = error.message; });
  // An import failure can close the Python pipe before the first write.
  child.stdin.on('error', (error) => { diagnostics ||= error.message; });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return {
    close() {
      child.stdin.end();
      child.kill();
    },
    async predict(payload: string) {
      child.stdin.write(payload + '\n');
      const line = await lines.next();
      if (line.done) throw new Error(`The YOLO worker stopped. Check the Python environment. ${diagnostics.trim()}`);
      return JSON.parse(line.value) as { error?: string; boxes?: unknown };
    },
  };
}

async function batch(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw new Error('YOLO image batch is too large.');
    chunks.push(chunk);
  }
  const { images, model, threshold } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if ((model !== 'pose' && model !== 'shuttle') || !Number.isFinite(threshold) || threshold < 0 || threshold > 1
    || !Array.isArray(images) || !images.length || images.length > 4
    || !images.every(image => typeof image === 'string' && image.startsWith('/9j/'))) {
    throw new Error('Expected up to four JPEG samples and a YOLO detector.');
  }
  return { model: model as Model, payload: JSON.stringify({ images, model, threshold }) };
}

function install(server: ViteDevServer | PreviewServer) {
  const root = server.config.root;
  const paths = smartFlowYoloPaths(root);
  let worker: ReturnType<typeof openWorker> | undefined;
  let tail = Promise.resolve();
  let closed = false;
  server.httpServer?.once('close', () => { closed = true; worker?.close(); });

  server.middlewares.use('/__smartsmash/flow-yolo', async (request, response) => {
    const host = request.headers.host;
    if (request.method !== 'POST' || !host || !/^(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host)
      || request.headers.origin !== `http://${host}`
      || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '')) {
      reply(response, 403, { error: 'Run YOLO in the local SmartFlow window.' });
      return;
    }
    try {
      const { model, payload } = await batch(request);
      if (!existsSync(paths.python)) throw new Error('Set SMARTSMASH_YOLO_PYTHON to the local YOLO Python executable and restart SmartFlow.');
      const variable = model === 'pose' ? 'SMARTSMASH_YOLO_POSE_MODEL' : 'SMARTSMASH_YOLO_SHUTTLE_MODEL';
      if (!existsSync(paths[model])) throw new Error(`Set ${variable} to the local ${model} checkpoint and restart SmartFlow.`);
      // Share the loaded checkpoints, but serialize Ultralytics calls. Cancelled requests skip the queue.
      const job = tail.then(async () => {
        if (closed || response.destroyed) return;
        worker ??= openWorker(root, paths);
        const timer = setTimeout(() => worker?.close(), 120_000);
        try {
          const result = await worker.predict(payload);
          reply(response, result.error ? 422 : 200, result);
        } catch (error) {
          worker.close();
          worker = undefined;
          throw error;
        } finally {
          clearTimeout(timer);
        }
      });
      tail = job.catch(() => {});
      await job;
    } catch (error) {
      reply(response, 422, { error: error instanceof Error ? error.message : 'Local YOLO inference failed.' });
    }
  });
}

function reply(response: ServerResponse, status: number, body: unknown) {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

export function smartFlowYoloServer(): Plugin {
  return {
    name: 'smartsmash-smartflow-yolo', configureServer: install,
    configurePreviewServer(server) { if (server.config.mode === 'rd-pipeline') install(server); },
  };
}

import { existsSync, createReadStream } from 'node:fs';
import { join } from 'node:path';
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';

/** Research only. Serve a fixed allowlist, with no route from a workflow to an arbitrary file. */
function install(server: PreviewServer | ViteDevServer) {
  const root = server.config.root;
  const lab = join(root, '.tmp/flight-lab');
  const runtime = join(root, 'node_modules/onnxruntime-web/dist');
  const files = new Map([
    ['tracknet-v3', join(lab, 'tracknet3_fp32.onnx')],
    ['wasb', join(lab, 'wasb.onnx')],
    ...['ort.webgpu.bundle.min.mjs', 'ort-wasm-simd-threaded.asyncify.wasm',
      'ort.wasm.bundle.min.mjs','ort-wasm-simd-threaded.wasm'].map((name):[string,string]=>[name, join(runtime,name)]),
  ]);
  server.middlewares.use('/__smartsmash/temporal', (req,res) => {
    const name = req.url?.slice(1) ?? '';
    const primary = files.get(name);
    const file = name==='tracknet-v3' && primary && !existsSync(primary)
      ? join(root, '.tmp/shuttle-video-test/tracknet3_fp32.onnx') : primary;
    if (!file || req.method !== 'GET' || !/^(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(req.headers.host ?? '')
      || !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')
      || req.headers['sec-fetch-site'] !== 'same-origin' || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Content-Type',name.endsWith('.mjs') ? 'text/javascript' : name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
    const stream = createReadStream(file);
    stream.on('error',()=>res.destroy());
    res.on('close',()=>stream.destroy());
    stream.pipe(res);
  });
}

export function temporalServer(): Plugin {
  return {name:'smartsmash-temporal-models', configureServer:install,
    configurePreviewServer(server) { if (server.config.mode === 'rd-pipeline') install(server); }};
}

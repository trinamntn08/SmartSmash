import { defineConfig } from 'vite';
import { flowBuildProvenance } from './scripts/flow-build-provenance.ts';
import { localYoloPreview } from './scripts/yolo-preview-server.ts';
import { smartFlowYoloServer } from './scripts/rd/smartflow-yolo-server.ts';

export default defineConfig(({ mode }) => ({
  publicDir: mode === 'rd-pipeline' ? false : '.tmp/web-public',
  ...(mode === 'rd-pipeline' && {
    build: { rolldownOptions: { input: 'rd-pipeline.html' } },
    appType: 'mpa',
  }),
  optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
  plugins: [flowBuildProvenance(), smartFlowYoloServer(), ...(process.env.VITE_SMARTSMASH_YOLO === '1' ? [localYoloPreview()] : [])],
}));

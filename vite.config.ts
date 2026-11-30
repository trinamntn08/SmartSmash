import { defineConfig } from 'vite';
import { localYoloPreview } from './scripts/yolo-preview-server.ts';

export default defineConfig({
  publicDir: '.tmp/web-public',
  optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
  plugins: process.env.VITE_SMARTSMASH_YOLO === '1' ? [localYoloPreview()] : [],
});

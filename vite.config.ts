import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: '.tmp/web-public',
  optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
});

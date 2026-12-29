import { defineConfig } from 'vite';
import { flowBuildProvenance } from './scripts/flow-build-provenance.ts';
import { localYoloPreview } from './scripts/yolo-preview-server.ts';
import { smartFlowYoloServer } from './scripts/rd/smartflow-yolo-server.ts';
import { temporalServer } from './scripts/rd/temporal-server.ts';
import { leaderboardServer } from './scripts/rd/leaderboard-server.ts';

export default defineConfig(({ mode }) => ({
  server: {
    watch: { ignored: ['**/.tmp/**', '**/.worktrees/**', '**/dataset/**'] },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.tmp/**', '**/.worktrees/**', '**/dataset/**'] },
  },
  publicDir: mode === 'rd-pipeline' ? false : '.tmp/web-public',
  ...(mode === 'rd-pipeline' && {
    build: { rolldownOptions: { input: 'rd-pipeline.html' } },
    appType: 'mpa',
  }),
  // The SDK changes with sandbox.lock.json, independently of Vite's npm lockfile cache.
  optimizeDeps: { exclude: ['@mediapipe/tasks-vision', '@smartflow/sdk'] },
  plugins: [flowBuildProvenance(), temporalServer(), leaderboardServer(), smartFlowYoloServer(),
    ...(process.env.VITE_SMARTSMASH_YOLO === '1' ? [localYoloPreview()] : [])],
}));

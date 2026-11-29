import { expect, it, vi } from 'vitest';
import { sameOriginFetch } from '../../src/media/same-origin-fetch';

it('loads local model assets and blocks third-party requests before invoking fetch', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response());
  const read = sameOriginFetch(transport, 'https://smartsmash.example/assets/inference-worker.js');

  await expect(read('https://outside.example/metrics', { method: 'POST' })).rejects.toThrow();
  await expect(read(new Request('https://outside.example/metrics'))).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();

  await read('/player-model/weights.tflite', { redirect: 'follow' });
  expect(transport).toHaveBeenCalledWith('/player-model/weights.tflite', { mode: 'same-origin', redirect: 'error' });
});

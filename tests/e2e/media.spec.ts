import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { BrowserFixtureManifest } from '../../src/media/contracts';

const folder = new URL('../../.tmp/browser-fixtures/', import.meta.url);

test('Chrome links FFprobe samples to real images and cancels stale reads', { tag: '@smoke' }, async ({ page }) => {
  const recording = await readFile(new URL('synthetic-smashes.mp4', folder));
  const timing = await readFile(new URL('synthetic-smashes.timing.json', folder), 'utf8');
  const { captureMap, samples } = JSON.parse(timing) as BrowserFixtureManifest;
  await page.goto('/');
  const evidence = await page.evaluate(async ({ original, manifest }) => {
    const modulePath = '/src/media/local-media.ts';
    const { openLocalMedia } = await import(modulePath) as typeof import('../../src/media/local-media');
    const bytes = Uint8Array.from(atob(original), (character) => character.charCodeAt(0));
    const outcome = await openLocalMedia(new File([bytes], 'synthetic-smashes.mp4'), new File([manifest], 'timing.json'));
    if (!outcome.ok) throw new Error(outcome.issue.message);
    const media = outcome.value;
    try {
      const frames = media.index.frames.map(({ ordinal, ptsTicks, dtsTicks, captureUs, presentationUs }) =>
        ({ ordinal, ptsTicks, dtsTicks, captureUs, presentationUs }));
      const controller = new AbortController();
      const stale = media.readFrame(media.index.frames[79].id, controller.signal).then((bitmap) => {
        bitmap.close();
        return 'resolved';
      }, (error: Error) => error.name);
      controller.abort();
      const target = media.index.frames[19];
      const [first, second] = await Promise.all([media.readFrame(target.id), media.readFrame(target.id)]);
      first.close();
      const canvas = new OffscreenCanvas(second.width, second.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(second, 0, 0);
      const pixel = Array.from(context.getImageData(252, 180, 1, 1).data);
      second.close();
      const pending = media.readFrame(media.index.frames[95].id).then((bitmap) => {
        bitmap.close();
        return 'resolved';
      }, (error: Error) => error.name);
      media.dispose();
      return { frames, pixel, stale: await stale, disposed: await pending, clip: media.index.clip };
    } finally {
      media.dispose();
    }
  }, { original: recording.toString('base64'), manifest: timing });
  expect(evidence.clip).toEqual(captureMap.clip);
  expect(evidence.frames).toEqual(samples.map(({ ordinal, ptsTicks, dtsTicks, presentationUs }) =>
    ({ ordinal, ptsTicks, dtsTicks, captureUs: ordinal * 8_000, presentationUs })));
  expect(Math.min(...evidence.pixel.slice(0, 3))).toBeGreaterThan(215);
  expect(evidence.stale).toBe('AbortError');
  expect(evidence.disposed).toBe('AbortError');
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_RECORDING_BYTES } from '../../src/media/fixture-manifest';
import { openLinkedMedia, parseVideoLink, youtubeWatchUrl } from '../../src/media/video-link';

const videoId = 'aB1cD2eF3_4';

afterEach(() => vi.unstubAllGlobals());

describe('video links', () => {
  it.each([
    [`https://www.youtube.com/watch?v=${videoId}&t=1m23s&list=example`, 83],
    [`  https://youtu.be/${videoId}?si=example#t=120  `, 120],
    [`https://m.youtube.com/shorts/${videoId}`, 0],
    [`https://www.youtube-nocookie.com/embed/${videoId}?start=44`, 44],
  ])('recognizes %s', (url, startSeconds) => {
    const result = parseVideoLink(url);
    expect(result).toEqual({ ok: true, value: { kind: 'youtube', videoId, startSeconds } });
    if (!result.ok || result.value.kind !== 'youtube') throw new Error('Expected a YouTube link');
    expect(youtubeWatchUrl(result.value, 39)).toBe(`https://www.youtube.com/watch?v=${videoId}&t=39s`);
  });

  it.each([
    'http://video.example/clip.mp4',
    'https://user:password@video.example/clip.mp4',
    'https://www.youtube.com/playlist?list=example',
    'https://youtu.be/not-a-valid-id',
    `https://www.youtube.com/watch?v=${videoId}&t=-5`,
  ])('rejects %s', (url) => {
    expect(parseVideoLink(url).ok).toBe(false);
  });

  it('preserves a direct media query for the fetch and drops its fragment', () => {
    expect(parseVideoLink('https://media.example/abc?signature=example#clip')).toEqual({
      ok: true, value: { kind: 'mp4', url: 'https://media.example/abc?signature=example' },
    });
  });

  it('stops a download that exceeds the limit without a length header', async () => {
    const chunk = new Uint8Array(MAX_RECORDING_BYTES / 16);
    let sent = 0;
    let canceled = false;
    const body = new ReadableStream({
      pull(controller) {
        sent++;
        controller.enqueue(chunk);
      },
      cancel() { canceled = true; },
    });
    const fetchMedia = vi.fn(async () => new Response(body, { headers: { 'content-type': 'video/mp4' } }));
    vi.stubGlobal('fetch', fetchMedia);
    const url = 'https://media.example/clip.mp4?signature=example';
    await expect(openLinkedMedia({ kind: 'mp4', url }, null)).resolves.toMatchObject({
      ok: false, issue: { code: 'linked-video-too-large' },
    });
    expect(fetchMedia).toHaveBeenCalledWith(url, expect.objectContaining({ credentials: 'omit', mode: 'cors' }));
    expect(sent).toBeLessThan(20);
    expect(canceled).toBe(true);
  });
});

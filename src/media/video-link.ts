import type { Outcome } from '../measurement/contracts';
import type { ReviewMedia } from './contracts';
import { MAX_RECORDING_BYTES } from './fixture-manifest';
import { openLocalMedia, openPresentationMedia } from './local-media';
import { failureIssue, MediaError } from './media-error';

export interface YouTubeLink {
  readonly kind: 'youtube';
  readonly videoId: string;
  readonly startSeconds: number;
}

export interface Mp4Link {
  readonly kind: 'mp4';
  readonly url: string;
}

export type VideoLink = YouTubeLink | Mp4Link;

const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const shortHosts = new Set(['youtu.be', 'www.youtu.be']);
const embedHosts = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);
const downloadTimeoutMs = 30_000;

function linkError(code: string, message: string): MediaError {
  return new MediaError('decoder', code, message);
}

function linkTimestamp(value: string | null): number | null {
  if (value === null) return 0;
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) ? seconds : null;
  }
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(value);
  if (!parts || !value) return null;
  const [, hours, minutes, seconds] = parts;
  const total = Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
  return Number.isSafeInteger(total) ? total : null;
}

export function parseVideoLink(text: string): Outcome<VideoLink> {
  const url = URL.parse(text.trim());
  if (!url || url.protocol !== 'https:' || url.username || url.password) {
    return { ok: false, issue: linkError('invalid-video-link', 'Enter an HTTPS YouTube video or direct MP4 link.').issue };
  }
  const short = shortHosts.has(url.hostname);
  const youtube = youtubeHosts.has(url.hostname);
  const embed = embedHosts.has(url.hostname);
  if (!short && !youtube && !embed) {
    url.hash = '';
    return { ok: true, value: { kind: 'mp4', url: url.href } };
  }

  const shortId = /^\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
  const embedId = /^\/embed\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
  const shortsId = /^\/shorts\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
  const videoId = short ? shortId : embed ? embedId
    : url.pathname === '/watch' ? url.searchParams.get('v') : embedId ?? shortsId;
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId) || url.port) {
    return { ok: false, issue: linkError('invalid-youtube-video', 'Paste the link to a single YouTube video.').issue };
  }
  const fragment = new URLSearchParams(url.hash.slice(1));
  const startSeconds = linkTimestamp(url.searchParams.get('t') ?? url.searchParams.get('start') ?? fragment.get('t'));
  if (startSeconds === null) {
    return { ok: false, issue: linkError('invalid-youtube-time', 'Use a YouTube link with a valid starting time.').issue };
  }
  return { ok: true, value: { kind: 'youtube', videoId, startSeconds } };
}

export function youtubeWatchUrl(source: YouTubeLink, startSeconds = source.startSeconds): string {
  const url = new URL('https://www.youtube.com/watch');
  url.searchParams.set('v', source.videoId);
  if (startSeconds > 0) url.searchParams.set('t', `${startSeconds}s`);
  return url.href;
}

function downloadTooLarge(): MediaError {
  return linkError('linked-video-too-large', 'Use a direct MP4 file up to 16 MB.');
}

async function downloadRecording(url: string, signal: AbortSignal): Promise<File> {
  let response: Response;
  try {
    response = await fetch(url, {
      signal, credentials: 'omit', mode: 'cors', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    });
  } catch {
    signal.throwIfAborted();
    throw linkError('linked-video-unreadable',
      'The browser could not read this link. Use a direct MP4 link from a host that allows browser access.');
  }
  if (response.status !== 200) {
    void response.body?.cancel().catch(() => undefined);
    throw linkError('linked-video-unavailable', 'The linked video is unavailable. Check access or try a fresh direct MP4 link.');
  }
  const mediaType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (mediaType && mediaType !== 'video/mp4' && mediaType !== 'application/mp4' && mediaType !== 'application/octet-stream') {
    void response.body?.cancel().catch(() => undefined);
    throw linkError('linked-video-not-mp4', 'This link did not return an MP4 file. Use the direct file address.');
  }
  if (Number(response.headers.get('content-length')) > MAX_RECORDING_BYTES) {
    void response.body?.cancel().catch(() => undefined);
    throw downloadTooLarge();
  }
  if (!response.body) throw linkError('linked-video-empty', 'The linked video is empty.');

  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_RECORDING_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw downloadTooLarge();
      }
      chunks.push(new Uint8Array(value));
    }
  } finally {
    reader.releaseLock();
  }
  if (!length) throw linkError('linked-video-empty', 'The linked video is empty.');
  return new File(chunks, 'Linked recording.mp4', { type: 'video/mp4' });
}

export async function openLinkedMedia(
  source: Mp4Link, manifest: File | null, signal?: AbortSignal,
): Promise<Outcome<ReviewMedia>> {
  const link = parseVideoLink(source.url);
  if (!link.ok) return link;
  if (link.value.kind !== 'mp4') {
    return { ok: false, issue: linkError('linked-video-not-mp4', 'Open YouTube links as video references.').issue };
  }
  const deadline = AbortSignal.timeout(downloadTimeoutMs);
  const downloadSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let recording: File;
  try {
    recording = await downloadRecording(link.value.url, downloadSignal);
  } catch (error) {
    signal?.throwIfAborted();
    return {
      ok: false,
      issue: deadline.aborted ? linkError('linked-video-timeout', 'The clip took too long to load. Try a shorter MP4 or open the file locally.').issue
        : error instanceof MediaError ? failureIssue(error)
          : linkError('linked-video-incomplete', 'The video download was interrupted. Try the link again.').issue,
    };
  }
  return manifest ? openLocalMedia(recording, manifest, signal) : openPresentationMedia(recording, signal);
}

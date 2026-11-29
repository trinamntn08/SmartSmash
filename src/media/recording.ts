import type { Outcome } from '../measurement/contracts';
import type { ReviewMedia } from './contracts';
import { openBundledFrameMedia } from './demo-frames';
import { openLocalMedia, openPresentationMedia } from './local-media';
import { openLinkedMedia } from './video-link';
import type { Mp4Link, YouTubeLink } from './video-link';

export type RecordingImport =
  | { readonly kind: 'demo' }
  | { readonly kind: 'local'; readonly recording: File; readonly manifest: File | null }
  | { readonly kind: 'link'; readonly source: Mp4Link; readonly manifest: File | null }
  | { readonly kind: 'reference-file'; readonly source: YouTubeLink; readonly recording: File };

async function demoFile(name: string, type: string, signal: AbortSignal): Promise<File> {
  const response = await fetch(`${import.meta.env.BASE_URL}demo/${name}`, {
    signal, mode: 'same-origin', redirect: 'error',
  });
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
    throw new Error('Demo asset unavailable');
  }
  return new File([await response.blob()], name, { type });
}

export async function loadRecording(
  input: RecordingImport, offline: boolean, signal: AbortSignal,
): Promise<Outcome<ReviewMedia>> {
  if (input.kind === 'link') return openLinkedMedia(input.source, input.manifest, signal);
  if (input.kind === 'local') {
    return input.manifest
      ? openLocalMedia(input.recording, input.manifest, signal)
      : openPresentationMedia(input.recording, signal);
  }
  if (input.kind === 'reference-file') return openPresentationMedia(input.recording, signal);
  const [clip, timing] = await Promise.all([
    demoFile('synthetic-smashes.mp4', 'video/mp4', signal),
    demoFile('synthetic-smashes.timing.json', 'application/json', signal),
  ]);
  return offline
    ? openBundledFrameMedia(clip, timing, new URL(`${import.meta.env.BASE_URL}demo/`, window.location.origin), signal)
    : openLocalMedia(clip, timing, signal);
}

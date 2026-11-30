import type { Outcome } from '../measurement/contracts';
import type { ReviewMedia } from './contracts';
import { openLocalMedia, openPresentationMedia } from './local-media';
import { openLinkedMedia } from './video-link';
import type { Mp4Link, YouTubeLink } from './video-link';

export type RecordingImport =
  | { readonly kind: 'local'; readonly recording: File; readonly manifest: File | null }
  | { readonly kind: 'link'; readonly source: Mp4Link; readonly manifest: File | null }
  | { readonly kind: 'reference-file'; readonly source: YouTubeLink; readonly recording: File };

export async function loadRecording(
  input: RecordingImport, signal: AbortSignal,
): Promise<Outcome<ReviewMedia>> {
  if (input.kind === 'link') return openLinkedMedia(input.source, input.manifest, signal);
  if (input.kind === 'local') {
    return input.manifest
      ? openLocalMedia(input.recording, input.manifest, signal)
      : openPresentationMedia(input.recording, signal);
  }
  return openPresentationMedia(input.recording, signal);
}

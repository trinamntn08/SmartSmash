import type { CaptureMap, FrameIndex, SourceSample, TrackTimeBase } from '../measurement/contracts';
import type { OrientedGeometry } from './source-geometry';

/** Expected track metadata from the independently probed generated recording. */
export interface BrowserFixtureManifest {
  readonly schemaVersion: 1;
  readonly kind: 'smartsmash-synthetic-avc';
  readonly sourceByteLength: number;
  readonly codedWidth: number;
  readonly codedHeight: number;
  readonly timeBase: TrackTimeBase;
  readonly captureMap: CaptureMap;
  readonly samples: readonly SourceSample[];
}

interface ReviewMediaBase {
  readonly label: string;
  readonly byteLength: number;
  readonly framingId: string;
  readonly codec: string;
  readonly geometry: OrientedGeometry;
  /** The consumer owns the returned bitmap and closes it after rendering. */
  readFrame(frameId: string, signal?: AbortSignal): Promise<ImageBitmap>;
  dispose(): void;
}

export type CaptureReviewMedia = ReviewMediaBase & { readonly timeline: 'capture'; readonly index: FrameIndex };

export type PresentationReviewMedia = ReviewMediaBase & {
  readonly timeline: 'presentation';
  readonly index: Omit<FrameIndex, 'map'>;
  /** Add this to an indexed presentation time to address the recording's native playback clock. */
  readonly playbackOffsetUs: number;
  readonly recording: File;
};

export type ReviewMedia = CaptureReviewMedia | PresentationReviewMedia;

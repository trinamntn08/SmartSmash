import type { QualityIssue } from '../measurement/contracts';
import type { CaptureReviewMedia, PresentationReviewMedia } from './contracts';

export type MediaMetadata = Omit<CaptureReviewMedia, 'readFrame' | 'dispose'> |
  Omit<PresentationReviewMedia, 'readFrame' | 'dispose' | 'recording'>;

export type MediaRequest =
  | { type: 'open'; id: number; recording: File; manifest: File | null }
  | { type: 'read'; id: number; frameId: string }
  | { type: 'cancel'; id: number }
  | { type: 'dispose' };

export type MediaResponse =
  | { type: 'opened'; id: number; media: MediaMetadata }
  | { type: 'frame'; id: number; bitmap: ImageBitmap }
  | { type: 'failed'; id: number; issue: QualityIssue };

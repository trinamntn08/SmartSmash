import type { QualityIssue } from '../measurement/contracts';
import type { ReviewMedia } from './contracts';

export type MediaMetadata = Omit<ReviewMedia, 'readFrame' | 'dispose'>;

export type MediaRequest =
  | { type: 'open'; id: number; recording: File; manifest: File }
  | { type: 'read'; id: number; frameId: string }
  | { type: 'cancel'; id: number }
  | { type: 'dispose' };

export type MediaResponse =
  | { type: 'opened'; id: number; media: MediaMetadata }
  | { type: 'frame'; id: number; bitmap: ImageBitmap }
  | { type: 'failed'; id: number; issue: QualityIssue };

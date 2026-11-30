import type { CourtEvidence } from './court-image-evidence';
import { findActiveCourt } from './find-active-court';

self.onmessage = ({ data }: MessageEvent<CourtEvidence>) => self.postMessage(findActiveCourt(data));

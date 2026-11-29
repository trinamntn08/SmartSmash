import type { CourtEvidence } from './court-evidence';
import { findCourt } from './court-fit';

self.onmessage = ({ data }: MessageEvent<CourtEvidence>) => self.postMessage(findCourt(data));

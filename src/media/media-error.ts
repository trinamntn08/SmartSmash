import type { QualityIssue } from '../measurement/contracts';

export class MediaError extends Error {
  readonly issue: QualityIssue;

  constructor(stage: 'timing' | 'decoder', code: string, message: string) {
    super(message);
    this.issue = { stage, code, message, severity: 'blocking' };
  }
}

export function failureIssue(error: unknown): QualityIssue {
  return error instanceof MediaError
    ? error.issue
    : {
        stage: 'decoder',
        code: 'media-decode-failed',
        message: 'Chrome could not decode the recording. Use the generated AVC fixture with its matching timing manifest.',
        severity: 'blocking',
      };
}

export function aborted(): DOMException {
  return new DOMException('The media request was cancelled.', 'AbortError');
}

import { useEffect, useRef, useState } from 'react';
import type { QualityIssue } from '../measurement/contracts';
import type { ReviewMedia } from '../media/contracts';
import { loadRecording } from '../media/recording';
import type { RecordingImport } from '../media/recording';
import type { YouTubeLink } from '../media/video-link';

export function useRecordingImport() {
  const activeMedia = useRef<ReviewMedia | null>(null);
  const importRequest = useRef<AbortController | null>(null);
  const [media, setMedia] = useState<ReviewMedia | null>(null);
  const [loading, setLoading] = useState<RecordingImport['kind'] | null>(null);
  const [importIssue, setImportIssue] = useState<QualityIssue | null>(null);
  const [linkIssue, setLinkIssue] = useState<QualityIssue | null>(null);
  const [clipReference, setClipReference] = useState<YouTubeLink | null>(null);

  useEffect(() => () => {
    importRequest.current?.abort();
    activeMedia.current?.dispose();
  }, []);

  async function openRecording(input: RecordingImport, onOpen: (loaded: ReviewMedia) => void) {
    if (importRequest.current) return;
    const request = new AbortController();
    const fromLinkDialog = input.kind === 'link' || input.kind === 'reference-file';
    const reportIssue = fromLinkDialog ? setLinkIssue : setImportIssue;
    importRequest.current = request;
    setLoading(input.kind);
    reportIssue(null);
    try {
      const result = await loadRecording(input, request.signal);
      if (request.signal.aborted) {
        if (result.ok) result.value.dispose();
        return;
      }
      if (!result.ok) {
        reportIssue(result.issue);
        return;
      }
      activeMedia.current?.dispose();
      activeMedia.current = result.value;
      setMedia(result.value);
      setClipReference(input.kind === 'reference-file' ? input.source : null);
      setImportIssue(null);
      onOpen(result.value);
    } catch {
      if (!request.signal.aborted) {
        reportIssue({
          stage: 'decoder', code: 'review-import-failed', severity: 'blocking',
          message: input.kind === 'link'
            ? 'Try opening a direct HTTPS MP4 link again.'
            : 'Try opening the local H.264 MP4 again.',
        });
        request.abort();
      }
    } finally {
      if (importRequest.current === request) {
        importRequest.current = null;
        setLoading(null);
      }
    }
  }

  function cancelImport() {
    importRequest.current?.abort();
    importRequest.current = null;
    setLoading(null);
  }

  function clearRecording() {
    cancelImport();
    activeMedia.current?.dispose();
    activeMedia.current = null;
    setMedia(null);
    setClipReference(null);
    setImportIssue(null);
    setLinkIssue(null);
  }

  return {
    media, loading, importIssue, linkIssue, clipReference, openRecording, cancelImport, clearRecording,
    clearImportIssue: () => setImportIssue(null), clearLinkIssue: () => setLinkIssue(null),
  };
}

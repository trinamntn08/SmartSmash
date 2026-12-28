import { useEffect, useRef, useState } from 'react';
import type { Highlight } from '../analysis/sessions';
import type { PresentationReviewMedia } from '../media/contracts';
import { saveFlowJson } from './save-json';

/** Render from a private decoder. This leaves the original playhead, audio and clock untouched. */
async function encode(media: PresentationReviewMedia, clips: readonly Highlight[], signal: AbortSignal) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const canvas = document.createElement('canvas');
  canvas.width = media.geometry.width;
  canvas.height = media.geometry.height;
  const context = canvas.getContext('2d')!;
  const source = URL.createObjectURL(media.recording);
  const stream = canvas.captureStream(30);
  let callback = 0;
  let timer = 0;
  let recorder: MediaRecorder | undefined;
  try {
    const writer = new MediaRecorder(stream, { mimeType: 'video/webm' });
    recorder = writer;
    return await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
      let index = 0;
      const resetTimer = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => reject(new Error('Export stopped responding.')), 20_000);
      };
      function next() {
        if (index >= clips.length) {
          if (writer.state === 'inactive') reject(new Error('No frames to export.'));
          else writer.stop();
          return;
        }
        video.currentTime = Math.max(0, (clips[index].startUs + media.playbackOffsetUs) / 1e6);
      }
      function advance() {
        video.pause();
        video.cancelVideoFrameCallback(callback);
        index++;
        next();
      }
      function draw(_now: number, { mediaTime }: VideoFrameCallbackMetadata) {
        if (signal.aborted || video.seeking || index >= clips.length) return;
        resetTimer();
        const timeUs = Math.round(mediaTime * 1e6) - media.playbackOffsetUs;
        if (timeUs >= clips[index].endUs) { advance(); return; }
        if (timeUs >= clips[index].startUs - 1) {
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          if (writer.state === 'inactive') writer.start(1_000);
        }
        callback = video.requestVideoFrameCallback(draw);
      }
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      writer.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      writer.onstop = () => chunks.length ? resolve(new Blob(chunks, { type: 'video/webm' })) : reject(new Error('Empty export.'));
      writer.onerror = () => reject(new Error('Encoding failed.'));
      video.onerror = () => reject(new Error('Unable to decode video.'));
      video.onloadedmetadata = next;
      video.onseeked = () => {
        callback = video.requestVideoFrameCallback(draw);
        void video.play().catch(reject);
      };
      video.onended = () => { if (video.ended && index < clips.length) advance(); };
      resetTimer();
      video.src = source;
    });
  } finally {
    window.clearTimeout(timer);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    video.onseeked = video.onloadedmetadata = video.onended = video.onerror = null;
    video.cancelVideoFrameCallback(callback);
    video.pause();
    video.removeAttribute('src');
    video.load();
    stream.getTracks().forEach(track => track.stop());
    URL.revokeObjectURL(source);
  }
}

export function HighlightExport({ clips, media }: { clips: readonly Highlight[]; media: PresentationReviewMedia }) {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => () => request.current?.abort(), []);
  const supported = typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/webm')
    && typeof HTMLCanvasElement.prototype.captureStream === 'function'
    && typeof HTMLVideoElement.prototype.requestVideoFrameCallback === 'function';
  async function start() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(false);
    try {
      const file = await encode(media, clips, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'smartsmash-highlights-derivative.webm';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      request.current = null;
      setBusy(false);
    }
  }
  return <>
    <button type="button" onClick={() => saveFlowJson('smartsmash-highlights.json',
      { kind: 'smartsmash-highlights', schemaVersion: 1, source: media.index.clip, timeBasis: 'presentation-us', clips })}>
      Export playlist
    </button>
    {supported && <button type="button" onClick={() => busy ? request.current?.abort() : void start()}>
      {busy ? 'Cancel export' : 'Export silent clips'}
    </button>}
    {busy && <p role="status">Saving a silent highlight reel. Keep this tab open.</p>}
    {error && <p role="alert">Clip export failed. You can still save the timestamp playlist.</p>}
  </>;
}

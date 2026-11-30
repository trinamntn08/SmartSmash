import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Point } from '../geometry/projective';
import type { PresentationReviewMedia } from '../media/contracts';
import { presentationPositionAt } from '../media/presentation-clock';
import type { createCourtFrameAligner } from '../analysis/court/court-alignment';

interface PlaybackRun {
  callback: number;
}

interface PresentedFrame {
  readonly position: number;
  readonly courtOffset?: Point | null;
}

export function useRecordingPlayback(
  media: PresentationReviewMedia,
  onPresent: (position: number) => void,
  alignCourt?: ReturnType<typeof createCourtFrameAligner>,
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const activeRun = useRef<PlaybackRun | null>(null);
  const activeAligner = useRef(alignCourt);
  const [playing, setPlaying] = useState(false);
  const [presentedFrame, setPresentedFrame] = useState<PresentedFrame | null>(null);
  const [failure, setFailure] = useState(false);
  const { recording, playbackOffsetUs, index: { frames } } = media;

  useLayoutEffect(() => {
    activeAligner.current = alignCourt;
  }, [alignCourt]);

  const pause = useCallback(() => {
    const video = videoRef.current;
    const run = activeRun.current;
    activeRun.current = null;
    if (run) video?.cancelVideoFrameCallback(run.callback);
    video?.pause();
    setPlaying(false);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const url = URL.createObjectURL(recording);
    const finish = () => {
      if (!activeRun.current || !video.ended) return;
      pause();
      onPresent(frames.length - 1);
    };
    const fail = () => {
      pause();
      setPresentedFrame(null);
      setFailure(true);
    };
    video.addEventListener('ended', finish);
    video.addEventListener('error', fail);
    video.src = url;
    return () => {
      const run = activeRun.current;
      activeRun.current = null;
      if (run) video.cancelVideoFrameCallback(run.callback);
      video.removeEventListener('ended', finish);
      video.removeEventListener('error', fail);
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    };
  }, [recording, pause, onPresent, frames.length]);

  function play(position: number, seek = false) {
    const video = videoRef.current;
    if (!video || typeof video.requestVideoFrameCallback !== 'function') {
      setFailure(true);
      return;
    }
    setFailure(false);
    const previousRun = activeRun.current;
    if (previousRun) video.cancelVideoFrameCallback(previousRun.callback);
    let waitingForSeek = seek || presentedFrame?.position !== position || video.ended;
    if (waitingForSeek) {
      if (!previousRun) setPresentedFrame(null);
      // Seek just inside the displayed sample to account for timestamp rounding.
      video.currentTime = Math.max(0, (frames[position].presentationUs + playbackOffsetUs + 1) / 1_000_000);
    }
    const run: PlaybackRun = { callback: video.requestVideoFrameCallback(present) };
    activeRun.current = run;
    setPlaying(true);
    void video.play().catch(() => {
      if (activeRun.current !== run) return;
      pause();
      setFailure(true);
    });

    function present(_now: number, { mediaTime }: VideoFrameCallbackMetadata) {
      if (!video || activeRun.current !== run) return;
      run.callback = video.requestVideoFrameCallback(present);
      if (video.seeking) return;
      const next = presentationPositionAt(frames, mediaTime * 1_000_000 - playbackOffsetUs);
      if (next < position) return;
      // A frame already queued for presentation can still describe the old playhead after a backward seek.
      if (waitingForSeek && next > presentationPositionAt(frames, video.currentTime * 1_000_000 - playbackOffsetUs) + 1) return;
      waitingForSeek = false;
      const courtOffset = activeAligner.current?.(video);
      setPresentedFrame((previous) => previous?.position === next && previous.courtOffset === courtOffset
        ? previous : { position: next, courtOffset });
      onPresent(next);
    }
  }

  return { videoRef, playing, presentedFrame, failure, pause, play };
}

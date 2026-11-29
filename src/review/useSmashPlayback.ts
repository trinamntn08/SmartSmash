import { useEffect, useMemo, useState } from 'react';
import type { IndexedFrame, ReplayBounds } from '../measurement/contracts';

const replaySlowdown = 12;

export function useSmashPlayback(frames: readonly IndexedFrame[] | undefined, replay: ReplayBounds | null) {
  const [position, setPosition] = useState(0);
  const [readyFrame, setReadyFrame] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const frame = frames?.[position];
  const positions = useMemo(() => new Map(frames?.map(({ id }, index) => [id, index])), [frames]);
  const replayStart = replay ? positions.get(replay.startFrameId) : undefined;
  const replayEnd = replay ? positions.get(replay.endFrameId) : undefined;

  useEffect(() => {
    if (!playing || !frames || !frame || readyFrame !== frame.id || replayEnd === undefined) return;
    const next = frames.findIndex((candidate, index) => index > position && index <= replayEnd &&
      candidate.captureUs !== null && candidate.segmentId === frame.segmentId && candidate.exposure === 'distinct');
    if (next < 0 || frame.captureUs === null) {
      setPlaying(false);
      return;
    }
    const delay = (frames[next].captureUs! - frame.captureUs) / 1000 * replaySlowdown;
    const timer = window.setTimeout(() => setPosition(next), Math.max(0, delay));
    return () => window.clearTimeout(timer);
  }, [playing, frames, frame, readyFrame, replayEnd, position]);

  function navigate(next: number) {
    if (!frames || next < 0 || next >= frames.length) return;
    setPlaying(false);
    setPosition(next);
  }

  function navigateTo(id: string | null) {
    const next = id ? positions.get(id) : undefined;
    if (next !== undefined) navigate(next);
  }

  function frameLabel(id: string | null) {
    const index = id ? positions.get(id) : undefined;
    return index === undefined ? 'Unset' : `Frame ${index + 1}`;
  }

  function rewindReplay() {
    if (replayStart !== undefined) setPosition(replayStart);
  }

  function toggleReplay() {
    if (playing) setPlaying(false);
    else if (replayStart !== undefined) {
      setPosition(replayStart);
      setPlaying(true);
    }
  }

  function resetPlayback() {
    setPosition(0);
    setReadyFrame(null);
    setPlaying(false);
  }

  return {
    position, frame, positions, readyFrame, playing, setReadyFrame, setPlaying, navigate, navigateTo,
    frameLabel, rewindReplay, toggleReplay, resetPlayback,
  };
}

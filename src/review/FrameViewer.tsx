import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, MouseEvent, ReactNode, RefObject } from 'react';
import type { ReviewMedia } from '../media/contracts';
import type { IndexedFrame, Point } from '../measurement/contracts';
import type { createCourtFrameAligner } from '../analysis/court/court-alignment';
import type { AutomaticCourtResult } from '../analysis/court/detect-court';
import type { RallyPlayerView } from '../analysis/players/player-movement';
import type { RallyFrameView } from '../analysis/rally/analyze-rally';
import { AutomaticReplayMetrics, DetectedCourtOverlay, RallyFrameMetrics, RallyPlayerMarkers } from './RallyOverlays';
import type { AutomaticReplayStats } from './RallyOverlays';
import { RallyMetrics } from './RallyPreview';

export interface OverlayMark {
  readonly point: Point;
  readonly label: string;
  readonly kind: 'target' | 'reference' | 'cork' | 'excluded';
}

interface FrameViewerProps {
  readonly media: ReviewMedia;
  readonly position: number;
  readonly frame: IndexedFrame;
  readonly onNavigate: (position: number) => void;
  readonly placement: string | null;
  readonly marks: readonly OverlayMark[];
  readonly onPlace?: (point: Point) => void;
  readonly onFrameReady?: (id: string | null) => void;
  readonly playback: boolean;
  readonly onPlaybackChange: (playing: boolean) => void;
  readonly showNavigation: boolean;
  readonly reviewedCount: number;
  readonly resultSpeedKmh: number | null;
  readonly rally?: RallyFrameView;
  readonly automatic?: {
    readonly court: Extract<AutomaticCourtResult, { status: 'detected' }> | null;
    readonly replayStatsAt?: (timeUs: number) => AutomaticReplayStats;
    readonly playersAt: (timeUs: number) => readonly RallyPlayerView[] | undefined;
    readonly courtOffsetAt?: (frameId: string) => Point | null | undefined;
    readonly renderFrameOverlay?: (frame: IndexedFrame, placement: {
      readonly aligned: boolean;
      readonly offset: Point | null | undefined;
    }) => ReactNode;
    readonly renderWorkspace: (viewer: ReactNode, displayed: {
      readonly players: readonly RallyPlayerView[] | undefined;
      readonly hasImage: boolean;
      readonly frame: IndexedFrame | null;
      readonly image: HTMLCanvasElement | HTMLVideoElement | null;
      readonly aligned: boolean;
    }) => ReactNode;
    readonly alignCourt?: ReturnType<typeof createCourtFrameAligner>;
    readonly togglePlayback: () => void;
    readonly seekAndPlay: (position: number) => void;
    readonly video: {
      readonly ref: RefObject<HTMLVideoElement | null>;
      readonly position: number | null;
      readonly courtOffset?: Point | null;
    };
  };
}

interface LoadedFrame {
  readonly position: number;
  readonly afterNativePosition: number | null;
}

interface StagedFrame {
  readonly frame: LoadedFrame;
  readonly bitmap: ImageBitmap;
}

interface PositionDraft {
  readonly text: string;
  readonly edited: boolean;
}

export function FrameViewer({
  media, position, frame, onNavigate, placement, marks, onPlace, onFrameReady,
  playback, onPlaybackChange, showNavigation, reviewedCount, resultSpeedKmh, rally, automatic,
}: FrameViewerProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const requestFrame = useRef<((frame: LoadedFrame) => void) | null>(null);
  const stagedFrame = useRef<StagedFrame | null>(null);
  const [decodedVersion, setDecodedVersion] = useState(0);
  const [loadedFrame, setLoadedFrame] = useState<LoadedFrame | null>(null);
  const [pausedAlignment, setPausedAlignment] = useState<{ frame: LoadedFrame; offset: Point | null } | null>(null);
  const [failure, setFailure] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [zoom, setZoom] = useState('100');
  const [positionDraft, setPositionDraft] = useState<PositionDraft | null>(null);
  const [coords, setCoords] = useState({ x: '', y: '' });
  const count = media.index.frames.length;
  const width = Math.ceil(media.geometry.width);
  const height = Math.ceil(media.geometry.height);
  const isZoomed = zoom !== '100';
  const nativePosition = automatic?.video.position ?? null;
  const canvasReady = loadedFrame?.position === position && !failure;
  const hasNativePlayback = Boolean(automatic);
  const nativePlaying = hasNativePlayback && playback;
  const afterNativePosition = nativePlaying ? null : nativePosition;
  // Keep the native image until a paused read replaces it, then hold those canvas pixels on later seeks.
  const nativeVisible = nativePosition !== null && (nativePlaying || loadedFrame?.afterNativePosition !== nativePosition);
  const ready = nativeVisible ? nativePosition === position : canvasReady;
  const displayedPosition = nativeVisible ? nativePosition : loadedFrame?.position ?? null;
  const hasImage = displayedPosition !== null;
  const displayedFrame = displayedPosition === null ? null : media.index.frames[displayedPosition];
  const replayStats = automatic?.replayStatsAt && displayedFrame && (ready || (nativePlaying && nativeVisible))
    ? automatic.replayStatsAt(displayedFrame.presentationUs)
    : null;
  const alignCourt = automatic?.alignCourt;
  const sampledOffset = displayedFrame ? automatic?.courtOffsetAt?.(displayedFrame.id) : undefined;
  const playbackOffset = nativeVisible ? automatic?.video.courtOffset
    : pausedAlignment?.frame === loadedFrame ? pausedAlignment.offset : null;
  const courtOffset = sampledOffset === undefined ? playbackOffset : sampledOffset;
  const showOverlays = (hasNativePlayback ? hasImage : ready) &&
    ((!alignCourt && sampledOffset === undefined) || courtOffset != null);
  const players = displayedFrame ? automatic?.playersAt(displayedFrame.presentationUs) : undefined;
  const playerMarkers = players ?? rally?.players;
  const alignedMarkers = courtOffset && playerMarkers ? playerMarkers.map((player) => {
    const alignPoint = (point: Point | null | undefined) => point && ({
      x: point.x + courtOffset.x, y: point.y + courtOffset.y,
    });
    return { ...player, pointPx: alignPoint(player.pointPx) ?? null, headPx: alignPoint(player.headPx) };
  }) : playerMarkers;
  const videoTimeUs = media.timeline === 'presentation' ? frame.presentationUs : undefined;
  const canPlace = ready && placement !== null && !playback && Boolean(onPlace);
  const captureMetric = frame.captureUs === null
    ? { label: 'Capture time', value: 'Unverified' }
    : { label: 'Capture time', value: (frame.captureUs / 1000).toFixed(2), unit: 'ms' };

  // Paused frame selection keeps one read in flight and replaces the pending target.
  const manualFrameId = hasNativePlayback ? null : frame.id;
  useLayoutEffect(() => {
    if (nativePlaying) return;
    const request = new AbortController();
    let pending: LoadedFrame | null = null;
    let reading = false;

    function discardStagedFrame() {
      stagedFrame.current?.bitmap.close();
      stagedFrame.current = null;
    }

    const decode = async () => {
      reading = true;
      while (pending && !request.signal.aborted) {
        const next = pending;
        const nextFrame = media.index.frames[next.position];
        pending = null;
        try {
          const bitmap = await media.readFrame(nextFrame.id, request.signal);
          if (request.signal.aborted || pending) {
            bitmap.close();
            continue;
          }
          discardStagedFrame();
          stagedFrame.current = { frame: next, bitmap };
          setDecodedVersion((version) => version + 1);
        } catch {
          if (!request.signal.aborted && !pending) {
            setFailure(true);
            onPlaybackChange(false);
          }
        }
      }
      reading = false;
    };

    requestFrame.current = (next) => {
      discardStagedFrame();
      if (!hasNativePlayback) {
        onFrameReady?.(null);
        setLoadedFrame(null);
      }
      setFailure(false);
      pending = next;
      if (!reading) void decode();
    };
    return () => {
      requestFrame.current = null;
      request.abort();
      discardStagedFrame();
    };
  }, [media, onFrameReady, onPlaybackChange, readAttempt, nativePlaying, hasNativePlayback, manualFrameId]);

  useLayoutEffect(() => {
    requestFrame.current?.({ position, afterNativePosition });
  }, [media, position, frame.id, afterNativePosition, readAttempt, nativePlaying, onFrameReady, onPlaybackChange]);

  // Draw the decoded image and publish its frame ID before the browser paints the matching overlays.
  useLayoutEffect(() => {
    const staged = stagedFrame.current;
    if (!staged) return;
    stagedFrame.current = null;
    try {
      const context = canvas.current?.getContext('2d');
      if (!context) return;
      context.clearRect(0, 0, width, height);
      context.drawImage(staged.bitmap, 0, 0, width, height);
      setLoadedFrame(staged.frame);
      onFrameReady?.(media.index.frames[staged.frame.position].id);
    } catch {
      setFailure(true);
      onPlaybackChange(false);
    } finally {
      staged.bitmap.close();
    }
  }, [decodedVersion, height, media, onFrameReady, onPlaybackChange, width]);

  useLayoutEffect(() => {
    if (alignCourt && !nativeVisible && loadedFrame && canvas.current) {
      setPausedAlignment({ frame: loadedFrame, offset: alignCourt(canvas.current) });
    }
  }, [alignCourt, nativeVisible, loadedFrame]);

  function navigateDraft(keepFocus: boolean) {
    const next = positionDraft?.edited ? Number(positionDraft.text) : NaN;
    const valid = Number.isInteger(next) && next >= 1 && next <= count;
    setPositionDraft(keepFocus ? { text: String(valid ? next : position + 1), edited: false } : null);
    if (valid) onNavigate(next - 1);
  }

  function place(point: Point) {
    if (!canPlace || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        point.x < 0 || point.x >= media.geometry.width ||
        point.y < 0 || point.y >= media.geometry.height) return;
    const precise = {
      x: Math.min(Number(point.x.toFixed(2)), media.geometry.width - 0.01),
      y: Math.min(Number(point.y.toFixed(2)), media.geometry.height - 0.01),
    };
    onPlace?.(precise);
    setCoords({ x: String(precise.x), y: String(precise.y) });
  }

  function clickFrame(event: MouseEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    place({
      x: (event.clientX - bounds.left) * media.geometry.width / bounds.width,
      y: (event.clientY - bounds.top) * media.geometry.height / bounds.height,
    });
  }

  function submitPoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (coords.x.trim() && coords.y.trim()) place({ x: Number(coords.x), y: Number(coords.y) });
  }

  const viewer = (
    <section aria-label="Frame workspace" className="frame-workspace" id={automatic ? 'automatic-replay' : undefined}
      tabIndex={automatic ? -1 : undefined}>
      <div className="frame-toolbar">
        {automatic ? <RallyMetrics metrics={[
          { label: 'Frame', value: `${(displayedPosition ?? position) + 1} / ${count}` },
        ]} /> : showNavigation && !rally ? <RallyMetrics metrics={[
          { label: 'Frame', value: `${position + 1} / ${count}` },
          captureMetric,
          { label: 'Shots reviewed', value: reviewedCount },
        ]} /> : <span className="frame-indicator">Frame {position + 1} / {count}</span>}
        <label className="inline-field">
          <span>Zoom</span>
          <select aria-label="Zoom" value={zoom} onChange={(event) => setZoom(event.target.value)}>
            <option value="100">Fit</option>
            <option value="150">150%</option>
            <option value="200">200%</option>
            <option value="300">300%</option>
          </select>
        </label>
      </div>
      {rally && placement && !failure && <div className="rally-mark-metrics"><RallyFrameMetrics view={rally} videoTimeUs={videoTimeUs} /></div>}
      <div className="frame-stage">
        <div className={isZoomed ? 'frame-viewport is-zoomed' : 'frame-viewport'}
          role={isZoomed ? 'region' : undefined} aria-label={isZoomed ? 'Pan zoomed video' : undefined}
          tabIndex={isZoomed ? 0 : undefined}
          style={{ '--frame-aspect': width / height, '--frame-zoom': Number(zoom) / 100 } as CSSProperties}>
          <div className="frame-image">
            <canvas
              ref={canvas} width={width} height={height}
              aria-label="Decoded source frame" aria-hidden={nativeVisible || undefined}
              data-testid="review-frame" data-frame-id={!nativeVisible && (hasNativePlayback || ready) ? displayedFrame?.id : undefined}
              className={canPlace ? 'can-mark' : undefined} onClick={canPlace ? clickFrame : undefined}
            />
            {automatic && <video ref={automatic.video.ref} playsInline muted preload="auto" aria-label="Recording playback"
              aria-hidden={!nativeVisible} className={nativeVisible ? 'frame-native-video is-presenting' : 'frame-native-video'}
              data-testid="recording-video" data-frame-id={nativeVisible ? displayedFrame?.id : undefined} />}
            {showOverlays && automatic?.court && <DetectedCourtOverlay court={automatic.court}
              offset={courtOffset ?? undefined} width={media.geometry.width} height={media.geometry.height} />}
            {displayedFrame && automatic?.renderFrameOverlay?.(displayedFrame, { aligned: showOverlays, offset: courtOffset })}
            <div className="marker-layer" aria-hidden="true">
              {ready && marks.map(({ point, label, kind }) => (
                <span className={`marker marker-${kind}`} key={label}
                  style={{ left: `${point.x / media.geometry.width * 100}%`, top: `${point.y / media.geometry.height * 100}%` }}>
                  <span>{label}</span>
                </span>
              ))}
            </div>
            {showOverlays && alignedMarkers && <RallyPlayerMarkers players={alignedMarkers} scope={automatic ? 'recording' : 'rally'}
              width={media.geometry.width} height={media.geometry.height} />}
          </div>
        </div>
        {automatic?.replayStatsAt && displayedFrame && <AutomaticReplayMetrics view={replayStats} frameFailed={failure} />}
        {!ready && (!hasNativePlayback || !hasImage) && <div className="frame-wait" role="status">
          {failure ? <>
            <p>This frame could not be decoded.</p>
            <button type="button" onClick={() => setReadAttempt((previous) => previous + 1)}>Retry frame</button>
          </> : 'Decoding frame…'}
        </div>}
        {hasNativePlayback && hasImage && failure && <div className="alert" role="status">
          <p>This frame could not be decoded.</p>
          <button type="button" onClick={() => setReadAttempt((previous) => previous + 1)}>Retry frame</button>
        </div>}
        {rally && !placement && !failure && <RallyFrameMetrics view={rally} videoTimeUs={videoTimeUs} />}
        {!showNavigation && !failure && <RallyMetrics metrics={[
          captureMetric,
          { label: 'Shots reviewed', value: reviewedCount },
          resultSpeedKmh === null ? { label: 'Average smash speed', value: 'Unavailable' }
            : { label: 'Average smash speed', value: Math.round(resultSpeedKmh), unit: 'km/h' },
        ]} />}
      </div>
      {showNavigation && <div className="frame-navigation" role={automatic ? 'group' : undefined}
        aria-label={automatic ? 'Recording playback' : undefined}>
        {automatic ? <button className="primary frame-playback" type="button" onClick={automatic.togglePlayback}
          disabled={count < 2 || (!playback && !ready)}>
          {playback ? 'Pause' : 'Play'}
        </button> : <div className="frame-step">
          <button type="button" onClick={() => onNavigate(position - 1)}
            disabled={position === 0} aria-label="Previous frame">←</button>
          <button type="button" onClick={() => onNavigate(position + 1)}
            disabled={position === count - 1} aria-label="Next frame">→</button>
        </div>}
        <label className="frame-slider">
          <span className="sr-only">Scrub recording</span>
          <input type="range" min={1} max={count} value={position + 1}
            onChange={(event) => (automatic?.seekAndPlay ?? onNavigate)(event.currentTarget.valueAsNumber - 1)} />
        </label>
        <label className="inline-field frame-lookup">
          <span>Frame number</span>
          <input type="number" aria-label="Frame number" min={1} max={count}
            value={positionDraft?.text ?? position + 1}
            onFocus={(event) => setPositionDraft({ text: event.currentTarget.value, edited: false })}
            onChange={(event) => setPositionDraft({ text: event.currentTarget.value, edited: true })}
            onBlur={() => navigateDraft(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                navigateDraft(true);
              }
            }} />
        </label>
      </div>}
      {placement && <form className="point-form" onSubmit={submitPoint}>
        <span className="point-intent">{placement === 'Mark cork' ? 'Place the cork centre' : placement}</span>
        <label className="inline-field"><span>Source X</span>
          <input type="number" min={0} step="any" value={coords.x}
            onChange={(event) => setCoords({ ...coords, x: event.target.value })} /></label>
        <label className="inline-field"><span>Source Y</span>
          <input type="number" min={0} step="any" value={coords.y}
            onChange={(event) => setCoords({ ...coords, y: event.target.value })} /></label>
        <button type="submit" disabled={!canPlace || !coords.x.trim() || !coords.y.trim()}>Place mark</button>
      </form>}
    </section>
  );
  return automatic ? automatic.renderWorkspace(viewer, { players, hasImage, frame: displayedFrame, aligned: showOverlays,
    image: nativeVisible ? automatic.video.ref.current : canvas.current }) : viewer;
}

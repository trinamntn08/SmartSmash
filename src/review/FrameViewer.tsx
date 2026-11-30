import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, MouseEvent, RefObject } from 'react';
import type { ReviewMedia } from '../media/contracts';
import type { IndexedFrame, Point } from '../measurement/contracts';
import type { RallyFrameView, RallyPlayerView } from '../rally/analysis';
import type { AutomaticCourtResult } from '../rally/automatic-court';
import type { createCourtFrameAligner } from '../rally/court-alignment';
import { formatReferenceTime } from '../rally/reference';
import { RallyFrameMetrics, RallyPlayerMarkers } from './RallyOverlays';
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
  readonly onFrameReady: (id: string | null) => void;
  readonly playback: boolean;
  readonly onPlaybackChange: (playing: boolean) => void;
  readonly showNavigation: boolean;
  readonly reviewedCount: number;
  readonly resultSpeedKmh: number | null;
  readonly rally?: RallyFrameView;
  readonly automatic?: {
    readonly court: Extract<AutomaticCourtResult, { status: 'detected' }> | null;
    readonly players?: readonly RallyPlayerView[];
    readonly alignCourt?: ReturnType<typeof createCourtFrameAligner>;
    readonly video: {
      readonly ref: RefObject<HTMLVideoElement | null>;
      readonly frameId: string | null;
      readonly courtOffset?: Point | null;
    };
  };
}

interface LoadedFrame {
  readonly id: string;
  readonly afterNativeId: string | null;
}

export function FrameViewer({
  media, position, frame, onNavigate, placement, marks, onPlace, onFrameReady,
  playback, onPlaybackChange, showNavigation, reviewedCount, resultSpeedKmh, rally, automatic,
}: FrameViewerProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [loadedFrame, setLoadedFrame] = useState<LoadedFrame | null>(null);
  const [pausedAlignment, setPausedAlignment] = useState<{ frame: LoadedFrame; offset: Point | null } | null>(null);
  const [failure, setFailure] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [zoom, setZoom] = useState('100');
  const [positionDraft, setPositionDraft] = useState<{ from: number; text: string } | null>(null);
  const [coords, setCoords] = useState({ x: '', y: '' });
  const count = media.index.frames.length;
  const width = Math.ceil(media.geometry.width);
  const height = Math.ceil(media.geometry.height);
  const isZoomed = zoom !== '100';
  const nativeFrameId = automatic?.video.frameId ?? null;
  const canvasReady = loadedFrame?.id === frame.id && !failure;
  const hasNativePlayback = Boolean(automatic);
  const nativePlaying = hasNativePlayback && playback;
  const afterNativeId = nativePlaying ? null : nativeFrameId;
  // Keep the native image until a paused read replaces it, then hold those canvas pixels on later seeks.
  const nativeVisible = nativeFrameId !== null && (nativePlaying || loadedFrame?.afterNativeId !== nativeFrameId);
  const ready = nativeVisible ? nativeFrameId === frame.id : canvasReady;
  const hasImage = nativeVisible || loadedFrame !== null;
  const alignCourt = automatic?.alignCourt;
  const courtOffset = nativeVisible ? automatic?.video.courtOffset
    : pausedAlignment?.frame === loadedFrame ? pausedAlignment.offset : null;
  const showOverlays = ready && (!alignCourt || courtOffset != null);
  const playerMarkers = automatic?.players ?? rally?.players;
  const alignedMarkers = courtOffset && playerMarkers ? playerMarkers.map((player) => player.pointPx ? {
    ...player, pointPx: { x: player.pointPx.x + courtOffset.x, y: player.pointPx.y + courtOffset.y },
  } : player) : playerMarkers;
  const videoTimeUs = media.timeline === 'presentation' ? frame.presentationUs : undefined;
  const canPlace = ready && placement !== null && !playback && Boolean(onPlace);
  const captureMetric = frame.captureUs === null
    ? { label: 'Capture time', value: 'Unverified' }
    : { label: 'Capture time', value: (frame.captureUs / 1000).toFixed(2), unit: 'ms' };

  useEffect(() => {
    if (nativePlaying) return;
    const request = new AbortController();
    const context = canvas.current?.getContext('2d');
    onFrameReady(null);
    if (!hasNativePlayback) setLoadedFrame(null);
    setFailure(false);
    void media.readFrame(frame.id, request.signal).then((bitmap) => {
      if (!request.signal.aborted && context) {
        context.clearRect(0, 0, width, height);
        context.drawImage(bitmap, 0, 0, width, height);
        setLoadedFrame({ id: frame.id, afterNativeId });
        onFrameReady(frame.id);
      }
      bitmap.close();
    }).catch(() => {
      if (!request.signal.aborted) {
        setFailure(true);
        onPlaybackChange(false);
      }
    });
    return () => request.abort();
  }, [media, frame.id, width, height, onFrameReady, onPlaybackChange, readAttempt, nativePlaying, hasNativePlayback, afterNativeId]);

  useLayoutEffect(() => {
    if (alignCourt && canvasReady && !nativeVisible && loadedFrame && canvas.current) {
      setPausedAlignment({ frame: loadedFrame, offset: alignCourt(canvas.current) });
    }
  }, [alignCourt, canvasReady, nativeVisible, loadedFrame]);

  function navigateDraft() {
    if (!positionDraft || positionDraft.from !== position) return;
    const next = Number(positionDraft.text);
    setPositionDraft(null);
    if (Number.isInteger(next) && next >= 1 && next <= count) onNavigate(next - 1);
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

  return (
    <section aria-label="Frame workspace" className="frame-workspace">
      <div className="frame-toolbar">
        {automatic ? <RallyMetrics metrics={[
          { label: 'Frame', value: `${position + 1} / ${count}` },
          { label: 'Video time', value: formatReferenceTime(Math.round(frame.presentationUs / 1000)) },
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
              data-testid="review-frame" data-frame-id={canvasReady && !nativeVisible ? frame.id : undefined}
              className={canPlace ? 'can-mark' : undefined} onClick={canPlace ? clickFrame : undefined}
            />
            {automatic && <video ref={automatic.video.ref} playsInline muted preload="auto" aria-label="Recording playback"
              aria-hidden={!nativeVisible} className={nativeVisible ? 'frame-native-video is-presenting' : 'frame-native-video'}
              data-testid="recording-video" data-frame-id={nativeVisible && ready ? frame.id : undefined} />}
            <div className="marker-layer" aria-hidden="true">
              {ready && marks.map(({ point, label, kind }) => (
                <span className={`marker marker-${kind}`} key={label}
                  style={{ left: `${point.x / media.geometry.width * 100}%`, top: `${point.y / media.geometry.height * 100}%` }}>
                  <span>{label}</span>
                </span>
              ))}
            </div>
            {showOverlays && automatic?.court && <CourtOutline court={automatic.court}
              offset={courtOffset ?? undefined} width={media.geometry.width} height={media.geometry.height} />}
            {showOverlays && alignedMarkers && <RallyPlayerMarkers players={alignedMarkers}
              width={media.geometry.width} height={media.geometry.height} />}
            {!ready && (!hasNativePlayback || !hasImage) && <div className="frame-wait" role="status">
              {failure ? <>
                <p>This frame could not be decoded.</p>
                <button type="button" onClick={() => setReadAttempt((previous) => previous + 1)}>Retry frame</button>
              </> : 'Decoding frame…'}
            </div>}
          </div>
        </div>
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
      {showNavigation && <div className="frame-navigation">
        <div className="frame-step">
          <button type="button" onClick={() => onNavigate(position - 1)}
            disabled={position === 0} aria-label="Previous frame">←</button>
          <button type="button" onClick={() => onNavigate(position + 1)}
            disabled={position === count - 1} aria-label="Next frame">→</button>
        </div>
        <label className="frame-slider">
          <span className="sr-only">Scrub recording</span>
          <input type="range" min={1} max={count} value={position + 1}
            onChange={(event) => onNavigate(Number(event.target.value) - 1)} />
        </label>
        <label className="inline-field frame-lookup">
          <span>Frame number</span>
          <input type="number" aria-label="Frame number" min={1} max={count}
            value={positionDraft?.from === position ? positionDraft.text : position + 1}
            onChange={(event) => setPositionDraft({ from: position, text: event.target.value })}
            onBlur={navigateDraft}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                navigateDraft();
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
}

function CourtOutline({ court, offset, width, height }: {
  readonly court: Extract<AutomaticCourtResult, { status: 'detected' }>;
  readonly offset?: Point;
  readonly width: number;
  readonly height: number;
}) {
  const outline = court.corners.map(({ x, y }) => `${x},${y}`).join(' ');
  const lines = court.lines.map(([start, end]) => `M ${start.x} ${start.y} L ${end.x} ${end.y}`).join(' ');
  return <svg className="automatic-court-overlay" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"
    role="img" aria-label="Detected badminton court">
    <g transform={offset && `translate(${offset.x} ${offset.y})`}>
      <path className="court-line-shadow" d={lines} vectorEffect="non-scaling-stroke" />
      <polygon className="court-line-shadow" points={outline} vectorEffect="non-scaling-stroke" />
      <path className="court-interior-lines" d={lines} vectorEffect="non-scaling-stroke" />
      <polygon className="court-boundary" points={outline} vectorEffect="non-scaling-stroke" />
    </g>
  </svg>;
}

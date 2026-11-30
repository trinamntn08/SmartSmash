import { useEffect, useState } from 'react';
import { formatReferenceTime } from '../analysis/rally/reference-rally';

const modes = {
  'yolo-pose': 'YOLO Pose',
  'yolo-shuttle': 'YOLO shuttle',
  'yolo-pose-shuttle': 'YOLO Pose + shuttle',
} as const;

type YoloMode = keyof typeof modes;
const modeKeys = Object.keys(modes) as YoloMode[];

interface YoloResult {
  readonly analyzedFrames: number;
  readonly analyzedThroughUs: number;
  readonly poseFrames: number;
  readonly shuttleFrames: number;
  readonly variants: Partial<Record<YoloMode, readonly number[]>>;
}

type PreviewState = { readonly status: 'scanning' }
  | { readonly status: 'complete'; readonly result: YoloResult }
  | { readonly status: 'failed'; readonly message: string };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function readResult(value: unknown): YoloResult | null {
  if (!object(value)) return null;
  const { analyzedFrames, analyzedThroughUs, poseFrames, shuttleFrames, variants: data } = value;
  if (!nonnegativeInteger(analyzedFrames) || analyzedFrames === 0 || !nonnegativeInteger(analyzedThroughUs)
    || !nonnegativeInteger(poseFrames) || poseFrames > analyzedFrames || !nonnegativeInteger(shuttleFrames)
    || shuttleFrames > analyzedFrames || !object(data)) return null;
  const variants: YoloResult['variants'] = {};
  for (const mode of modeKeys) {
    if (!(mode in data)) continue;
    const times: unknown = data[mode];
    if (!Array.isArray(times) || !times.every((time, index) =>
      nonnegativeInteger(time) && time <= analyzedThroughUs && (index === 0 || time > times[index - 1]))) return null;
    variants[mode] = times;
  }
  if (!Object.keys(variants).length) return null;
  return { analyzedFrames, analyzedThroughUs, poseFrames, shuttleFrames, variants };
}

export function YoloPreview({ recording }: { readonly recording: File }) {
  const [state, setState] = useState<PreviewState>({ status: 'scanning' });

  useEffect(() => {
    const request = new AbortController();
    const fallback = 'Try reopening the local MP4 while the YOLO preview is running.';
    async function analyze() {
      try {
        const response = await fetch('/__smartsmash/yolo', {
          method: 'POST', body: recording, headers: { 'Content-Type': 'application/octet-stream' },
          mode: 'same-origin', credentials: 'omit', signal: request.signal,
        });
        const payload: unknown = await response.json().catch(() => null);
        if (request.signal.aborted) return;
        const result = response.ok ? readResult(payload) : null;
        if (result) {
          setState({ status: 'complete', result });
        } else {
          const message = !response.ok && object(payload) && typeof payload.error === 'string' ? payload.error : fallback;
          setState({ status: 'failed', message });
        }
      } catch {
        if (!request.signal.aborted) setState({ status: 'failed', message: fallback });
      }
    }
    void analyze();
    return () => request.abort();
  }, [recording]);

  return <section aria-labelledby="yolo-preview-title">
    <h3 id="yolo-preview-title">YOLO analysis preview</h3>
    <div role="status">
      {state.status === 'scanning' && <p className="notice">YOLO is scanning the start of the recording…</p>}
      {state.status === 'complete' && <p className="success">YOLO scanned {state.result.analyzedFrames} frames through {
        formatReferenceTime(Math.floor(state.result.analyzedThroughUs / 1000))}.</p>}
      {state.status === 'failed' && <div className="alert">
        <strong>YOLO analysis could not finish</strong>
        <p>{state.message}</p>
      </div>}
    </div>
    {state.status === 'complete' && <>
      <p>Experimental contact candidates</p>
      {modeKeys.flatMap((mode) => {
        const events = state.result.variants[mode];
        return events ? [<p key={mode}><strong>{modes[mode]}</strong> · {events.length}</p>] : [];
      })}
      <p>{state.result.variants['yolo-pose'] && <>Pose evidence in {state.result.poseFrames} frames. </>}
        {state.result.variants['yolo-shuttle'] && <>Shuttle evidence in {state.result.shuttleFrames} frames.</>}</p>
    </>}
  </section>;
}

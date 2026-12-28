import type { PresentationReviewMedia } from '../../../media/contracts';
import type { DetectedCourt, FlowProgress, IndexedFrame, PlayerFrameEvidence, ShuttleCandidateSample } from '../../badminton';
import { createShuttleFrameAlignment } from '../../rally/shuttle-alignment';
import { cropRegion, inputHeight, inputWidth, toSourcePoint, windows, type TemporalModel } from './temporal-model';

interface Settings { threshold:number; crop:boolean; cpu:boolean; overlap:number }
interface Row extends PlayerFrameEvidence { pixels:Uint8ClampedArray }
interface Heatmaps {
  error?:string;
  backend:string;
  modelSha256:string;
  peaks:{confidence:number; index:number}[];
}

// Two parallel detector branches must not each reserve a large inference heap at the same time.
let pending = Promise.resolve();
export async function detectTemporalShuttle(media:PresentationReviewMedia,court:DetectedCourt,frames:readonly IndexedFrame[],
    model:TemporalModel,settings:Settings,signal:AbortSignal,progress:FlowProgress) {
  const operation = pending.then(()=>run(media,court,frames,model,settings,signal,progress));
  pending = operation.then(()=>{},()=>{});
  return operation;
}

async function run(media:PresentationReviewMedia,court:DetectedCourt,frames:readonly IndexedFrame[],
    model:TemporalModel,settings:Settings,signal:AbortSignal,progress:FlowProgress) {
  signal.throwIfAborted();
  const {width,height} = media.geometry;
  const region = cropRegion(width,height,court.corners,settings.crop,model==='wasb');
  const align = createShuttleFrameAlignment(court.alignment,width,height);
  const canvas = new OffscreenCanvas(inputWidth,inputHeight);
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  if (!ctx) throw new Error('Temporal model input canvas is unavailable.');
  const size = model==='wasb' ? 3 : 8;
  const {overlap,threshold,cpu} = settings;
  const output: ShuttleCandidateSample[] = [];
  const buffer: Row[] = [];
  let skip = 0;
  const worker = new Worker(new URL('./temporal.worker.ts',import.meta.url),{type:'module'});
  function infer(images: Uint8ClampedArray[]) {
    signal.throwIfAborted();
    return new Promise<Heatmaps>((resolve,reject)=>{
      const abort = ()=>reject(signal.reason);
      const timer = setTimeout(()=>{
        cleanup();
        reject(new Error('Temporal model timed out. Try CPU mode.'));
      },120000);
      const cleanup = ()=>{ clearTimeout(timer); signal.removeEventListener('abort',cancel); };
      function cancel() {cleanup(); abort();}
      signal.addEventListener('abort',cancel,{once:true});
      worker.onmessage = ({data}:MessageEvent<Heatmaps>)=>{
        cleanup();
        if (data.error || data.peaks?.length!==size) reject(new Error(data.error ?? 'Incomplete model output.'));
        else resolve(data);
      };
      worker.onerror = event=>{cleanup();reject(new Error(event.message || 'Temporal model worker stopped.'));};
      worker.postMessage({model,cpu,frames:images});
    });
  }
  async function flush(final:boolean) {
    if (!buffer.length) return;
    const batch = buffer.slice(0,size);
    const images = Array.from({length:size},(_,i)=>batch[Math.min(i,batch.length-1)].pixels);
    const {peaks,backend,modelSha256} = await infer(images);
    const keep = windows(buffer.length,size,overlap)[0].keep;
    for (const i of keep) {
      if (i<skip) continue;
      const {frameId,timeUs,offset,cutBefore} = batch[i];
      const {index,confidence} = peaks[i];
      const point = toSourcePoint(region,index%inputWidth+.5,Math.floor(index/inputWidth)+.5);
      const candidates = point && confidence>=threshold ? [{point,confidence,strength:255*confidence}] : [];
      output.push({frameId,timeUs,offset,cutBefore,candidates,inference:{backend,modelSha256}});
    }
    buffer.splice(0,final ? buffer.length : size-overlap);
    skip = final ? 0 : Math.floor(overlap/2);
    progress(output.length,frames.length);
  }

  try {
    progress(0,frames.length);
    for (const frame of frames) {
      signal.throwIfAborted();
      const image = await media.readFrame(frame.id,signal);
      try {
        const {offset,cutBefore} = align(image);
        const row = {frameId:frame.id,timeUs:frame.presentationUs,offset,cutBefore};
        const delta = row.timeUs-(buffer.at(-1)?.timeUs ?? row.timeUs);
        if (!offset || cutBefore || (buffer.length && (delta<=0 || delta>112_000))) await flush(true);
        if (!offset || cutBefore) {
          output.push({...row,candidates:[]});
          continue;
        }
        ctx.drawImage(image,region.left,region.top,region.w,region.h,region.dx,region.dy,region.dw,region.dh);
        buffer.push({...row,pixels:ctx.getImageData(0,0,inputWidth,inputHeight).data});
        if (buffer.length>size) await flush(false);
      } finally {image.close();}
    }
    await flush(true);
    signal.throwIfAborted();
    progress(output.length,frames.length);
    return output;
  } finally {worker.terminate();}
}

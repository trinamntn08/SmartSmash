import type { ActivePlayAnalysis } from './badminton';
import type { ReplaySpeedWindow } from '../measurement/automatic-speed';
import { METRIC_VERSION } from '../measurement/contracts';

export interface HistorySession {
  id: string;
  savedAt: number;
  rallies: number | null;
  partialRallies?: number;
  durationUs: number;
  shots: number | null;
  speeds?: number[];
  player?: string;
  category?: string;
}

const key = 'smartsmash.sessions.v1';
function clean(row: HistorySession): HistorySession {
  const { id, savedAt, rallies, partialRallies, durationUs, shots, player, category, speeds } = row;
  if (typeof id !== 'string' || !id || ![savedAt, rallies ?? 0, durationUs, shots ?? 0].every(n=>Number.isSafeInteger(n) && n>=0)
      || shots === undefined || rallies === undefined || (partialRallies !== undefined &&
        (!Number.isSafeInteger(partialRallies) || partialRallies<0 || partialRallies>(rallies??0)))) throw new Error('Invalid session.');
  const comparable = typeof player === 'string' && player.trim() && typeof category === 'string' && category.trim()
    && Array.isArray(speeds) && speeds.every(n=>Number.isFinite(n) && n>0);
  return {id,savedAt,rallies,partialRallies,durationUs,shots,...(comparable ? {player,category,speeds} : {})};
}

function load(): {enabled:boolean; sessions:HistorySession[]} {
  const raw=localStorage.getItem(key);
  if (raw===null) return {enabled:false,sessions:[]};
  const parsed=JSON.parse(raw);
  if (parsed?.version !== 1 || typeof parsed.enabled!=='boolean' || !Array.isArray(parsed.sessions))
    throw new Error('Cannot update history in this format.');
  return {enabled:parsed.enabled,sessions:parsed.sessions.map(clean)};
}

export function readHistory() {
  try {return load();}
  catch {return {enabled:false,sessions:[] as HistorySession[]};}
}

function store(enabled:boolean,sessions:HistorySession[]) {
  localStorage.setItem(key, JSON.stringify({version:1, enabled, sessions}));
}
export function setHistoryEnabled(enabled:boolean) { store(enabled,load().sessions); }
export function saveSession(session: HistorySession) {
  const {enabled,sessions}=load();
  if (!enabled) return;
  const previous=sessions.findIndex(s=>s.id===session.id);
  if (previous<0) sessions.unshift(clean(session));
  else sessions[previous]=clean({...session,savedAt:sessions[previous].savedAt});
  store(true,sessions);
}
export function removeSession(id:string) {
  const {enabled,sessions}=load();
  store(enabled,sessions.filter(s=>s.id!==id));
}
export function summaryStats(speeds:readonly number[]) {
  if (!speeds.length || speeds.some(v=>!Number.isFinite(v) || v<=0)) return null;
  const sorted = [...speeds].sort((a,b)=>a-b);
  const mean = sorted.reduce((sum,v)=>sum+v,0)/sorted.length;
  const median = (sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2;
  const spread = Math.sqrt(sorted.reduce((sum,v)=>sum+(v-mean)**2,0)/sorted.length);
  return { best:sorted.at(-1)!,median,spread };
}

export interface Highlight {startUs:number; endUs:number; label:string}

/** Only compare current windows from the same bounded setup. Unknown coverage stays unknown. */
export function speedHighlights(windows:readonly ReplaySpeedWindow[], clips:readonly Highlight[], sourceSha256:string) {
  const [first, ...others]=[...windows].sort((a,b)=>b.kmh-a.kmh || a.startUs-b.startUs);
  const ref=first?.comparison;
  if (!ref || ref.sourceSha256!==sourceSha256 || !ref.calibrationId?.trim() || !Number.isSafeInteger(ref.calibrationRevision)
    || ref.calibrationRevision<1 || !/^[a-f0-9]{64}$/i.test(ref.sourceSha256)
    || new Set(windows.map(w=>w.startUs)).size!==windows.length) return null;
  for (const {kmh,comparison:c} of windows) {
    if (!c || c.sourceSha256!==ref.sourceSha256 || c.metricVersion!==METRIC_VERSION || c.depth!=='bounded'
      || c.calibrationId!==ref.calibrationId || c.calibrationRevision!==ref.calibrationRevision
      || ![kmh,c.lowerKmh,c.upperKmh].every(Number.isFinite) || !(0<c.lowerKmh && c.lowerKmh<=kmh && kmh<=c.upperKmh)) return null;
  }
  const close=others.filter(w=>w.kmh>=first.kmh*.97 || w.comparison!.upperKmh>=ref.lowerKmh);
  const kind=close.length ? 'unresolved' : others.length ? 'leader' : 'single';
  return {kind,items:[first,...close].map(window=>({window,
    clipIndex:clips.findIndex(clip=>clip.startUs<=window.startUs && window.startUs<clip.endUs)}))} as const;
}

export function highlights(analysis: ActivePlayAnalysis|null, durationUs:number): Highlight[] {
  if (!analysis || !Number.isFinite(durationUs) || durationUs<=0) return [];
  const clips: Highlight[] = [];
  const events = analysis.contacts?.qualification === 'qualified' ? analysis.contacts.events : [];
  for (const [i,rally] of analysis.intervals.entries()) {
    const first = Math.max(0,rally.start.timeUs);
    const last = Math.min(durationUs,rally.end.timeUs);
    const gaps = [...analysis.gaps,...rally.gaps].filter(g=>g.endUs>first && g.startUs<last).sort((a,b)=>a.startUs-b.startUs);
    let cursor = first;
    for (const gap of [...gaps,{startUs:last,endUs:last}]) {
      const end = Math.min(last,gap.startUs);
      if (cursor<end) {
        const contacts = events.filter(e=>e.timeUs>=cursor && e.timeUs<end);
        const label = 'Rally ' + (i+1);
        if (!contacts.length) clips.push({startUs:cursor,endUs:end,label});
        let previous:Highlight|undefined;
        for (const e of contacts) {
          const startUs = Math.max(cursor,e.timeUs-1_000_000);
          const endUs = Math.min(end,e.timeUs+1_500_000);
          if (previous && startUs<=previous.endUs) previous.endUs=Math.max(previous.endUs,endUs);
          else { previous={startUs,endUs,label}; clips.push(previous); }
        }
      }
      cursor=Math.max(cursor,gap.endUs);
    }
  }
  return clips;
}

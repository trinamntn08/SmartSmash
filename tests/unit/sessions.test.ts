import { expect, it, vi } from 'vitest';
import { highlights, readHistory, removeSession, saveSession, setHistoryEnabled, summaryStats, speedHighlights } from '../../src/analysis/sessions';
import { METRIC_VERSION } from '../../src/measurement/contracts';
import type { ActivePlayAnalysis } from '../../src/analysis/badminton';

it('requires opt in and deduplicates replay without retaining recording names or secrets', () => {
  const memory = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(k:string)=>memory.get(k)??null,setItem:(k:string,v:string)=>memory.set(k,v)});
  try {
    const session = {id:'a',savedAt:1,rallies:4, durationUs:900,shots:null, filename:'private.mp4'};
    saveSession(session);
    expect(memory.size).toBe(0);
    setHistoryEnabled(true);
    saveSession(session);
    saveSession({...session, rallies:2});
    expect(readHistory().sessions.map(s=>s.rallies)).toEqual([2]);
    expect([...memory.values()].join('')).not.toContain('private');
    setHistoryEnabled(false);
    saveSession({...session,id:'b'});
    expect(readHistory().sessions).toHaveLength(1);
    removeSession('a');
    expect(readHistory().sessions).toHaveLength(0);
    memory.set([...memory.keys()][0],'{');
    expect(readHistory().enabled).toBe(false);
  } finally {vi.unstubAllGlobals();}
});
it('cannot erase the previous history on a failed read or an unsupported version',()=>{
  const setItem=vi.fn();
  vi.stubGlobal('localStorage',{getItem:()=>{throw new Error('Unreadable');},setItem});
  try {
    expect(()=>removeSession('missing')).toThrow();
    vi.stubGlobal('localStorage',{getItem:()=>'{"version":2,"sessions":[]}',setItem});
    expect(()=>setHistoryEnabled(true)).toThrow();
    expect(setItem).not.toHaveBeenCalled();
  } finally {vi.unstubAllGlobals();}
});
it('keeps missing values distinct and computes population statistics',()=>{
  expect(summaryStats([])).toBeNull();
  expect(summaryStats([190,210])).toEqual({median:200,best:210,spread:10});
});

it('offers only comparable measured highlights and preserves unresolved results',()=>{
  const clip={startUs:0,endUs:100,label:'Rally 1'};
  const make=(kmh:number,startUs=10)=>({startUs,endUs:startUs+5,kmh,comparison:{
    metricVersion:METRIC_VERSION,sourceSha256:'a'.repeat(64),calibrationId:'lane',calibrationRevision:1,
    lowerKmh:kmh-1,upperKmh:kmh+1,depth:'bounded',
  } as const});
  const top=make(200), close=make(194,130), slower=make(190,230);
  const active=top.comparison.sourceSha256;
  expect(speedHighlights([top],[clip],'b'.repeat(64))).toBeNull();
  expect(speedHighlights([],[],active)).toBeNull();
  expect(speedHighlights([top],[clip],active)).toEqual({kind:'single',items:[{window:top,clipIndex:0}]});
  expect(speedHighlights([top,slower],[clip],active)?.kind).toBe('leader');
  expect(speedHighlights([close,top,slower],[clip],active)).toEqual({kind:'unresolved',
    items:[{window:top,clipIndex:0},{window:close,clipIndex:-1}]});
  expect(speedHighlights([top,{...slower,comparison:{...slower.comparison,upperKmh:200}}],[],active)?.kind).toBe('unresolved');
  expect(speedHighlights([top,{...slower,comparison:{...slower.comparison,calibrationRevision:2}}],[],active)).toBeNull();
  expect(speedHighlights([top,{...slower,comparison:undefined}],[],active)).toBeNull();
});
it('retains the first save order on reanalysis with partial or uncertain counts',()=>{
  let value:string|null=null;
  vi.stubGlobal('localStorage',{getItem:()=>value,setItem:(_:string,v:string)=>{value=v;}});
  try {
    const first = {id:'a',savedAt:1,rallies:4,durationUs:900,shots:null};
    setHistoryEnabled(true);
    saveSession(first);
    saveSession({...first,id:'b',savedAt:2,partialRallies:1});
    saveSession({...first,savedAt:3,rallies:null});
    expect(readHistory().sessions).toEqual([{...first,id:'b',savedAt:2,partialRallies:1},{...first,rallies:null}]);
    expect(()=>saveSession({...first,partialRallies:5})).toThrow();
    expect(readHistory().sessions).toHaveLength(2);
  } finally {vi.unstubAllGlobals();}
});
it('excludes gaps and never turns a provisional contact into a smash highlight',()=>{
  const analysis:ActivePlayAnalysis={schemaVersion:1,complete:true,reviewedThroughUs:9e6,timeBasis:'presentation-only',
    contacts:{qualification:'development',reviewedThroughUs:9e6,complete:true,partialFromUs:null,events:[]},
    gaps:[],intervals:[{completeness:'partial',durationSeconds:6,realDurationSeconds:null,
      start:{timeUs:0,confidence:'high',frameId:'a',evidence:[]},end:{timeUs:8e6,confidence:'high',frameId:'b',evidence:[]},
      gaps:[{startUs:2e6,endUs:4e6,reason:'cut'}]}]};
  expect(highlights(analysis,7e6).map(h=>[h.startUs,h.endUs])).toEqual([[0,2e6],[4e6,7e6]]);
  expect(highlights(null,7e6)).toEqual([]);
});

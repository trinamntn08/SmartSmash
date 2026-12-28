import { expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type UserConfigFnObject } from 'vite';
import viteConfig from '../../vite.config';
import { temporalServer } from '../../scripts/rd/temporal-server';
import { leaderboardServer } from '../../scripts/rd/leaderboard-server';

it('allows a model retry without restarting and keeps the optional board private', async()=>{
  const root=mkdtempSync(join(tmpdir(),'smartsmash-server-'));
  vi.stubEnv('SMARTSMASH_LOCAL_BOARD','1');
  const {server:options}=(viteConfig as UserConfigFnObject)({command:'serve',mode:'development'});
  const server=await createServer({root,configFile:false,plugins:[temporalServer(),leaderboardServer()],
    appType:'custom',server:{...options,watch:null,host:'127.0.0.1',port:0},optimizeDeps:{noDiscovery:true},logLevel:'error'});
  try {
    await server.listen();
    const url=server.resolvedUrls!.local[0];
    const headers={'Sec-Fetch-Site':'same-origin'};
    const path=url+'__smartsmash/temporal/tracknet-v3';
    expect((await fetch(path,{headers})).status).toBe(404);
    const dir=join(root,'.tmp/flight-lab');
    mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,'tracknet3_fp32.onnx'),'test');
    expect(await (await fetch(path,{headers})).text()).toBe('test');
    expect((await fetch(path)).status).toBe(404);
    const board=url+'__smartsmash/leaders';
    const submit=(origin:string)=>fetch(board,{method:'POST',headers:{...headers,'Content-Type':'application/json',origin},
      body:JSON.stringify({action:'submit',kmh:190,alias:'ABC',country:'FR',status:'approved'})});
    expect((await submit('http://other.invalid')).status).toBe(403);
    const score=await (await submit(new URL(url).origin)).json();
    expect(score.receipt).toBeTruthy();
    expect(await (await fetch(board,{headers})).json()).toEqual([]);
    for (const dir of ['.tmp','.worktrees','dataset']) {
      mkdirSync(join(root,dir),{recursive:true});
      writeFileSync(join(root,dir,'private.json'),'{"test":"private"}');
      expect((await fetch(url+dir+'/private.json')).ok).toBe(false);
    }
  } finally { await server.close(); vi.unstubAllEnvs(); rmSync(root,{recursive:true}); }
},30000);

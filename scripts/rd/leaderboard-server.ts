import type { Plugin, PreviewServer, ViteDevServer } from 'vite';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import type { openBoard } from './leaderboard-store';

export function leaderboardServer():Plugin {
  function install(server:PreviewServer|ViteDevServer) {
    if (process.env.SMARTSMASH_LOCAL_BOARD!=='1' || server.config.mode==='rd-pipeline') return;
    const directory=join(server.config.root,'.tmp','local-board');
    mkdirSync(directory,{recursive:true});
    let board: ReturnType<typeof openBoard> | undefined;
    server.httpServer?.once('close',()=>board?.close());
    server.middlewares.use('/__smartsmash/leaders',async(req,res)=>{
      res.setHeader('Content-Type','application/json');
      res.setHeader('Cache-Control','no-store');
      const host=req.headers.host;
      if (!host || !/^(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host)
        || !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??'')
        || req.headers['sec-fetch-site']!=='same-origin'
        || (req.method!=='GET' && (req.method!=='POST' || req.headers.origin!=='http://'+host || req.headers['content-type']!=='application/json'))) {
        res.writeHead(403).end('{"error":"Use the local replay window."}');
        return;
      }
      try {
        const {openBoard}=await import('./leaderboard-store.ts');
        board ??= openBoard(join(directory,'scores.sqlite'));
        if (req.method==='GET') {
          const country=new URL(req.url??'/','http://'+host).searchParams.get('country');
          res.end(JSON.stringify(board.list(country??undefined)));
          return;
        }
        let body='';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          body+=chunk;
          if (body.length>1024) throw new Error('Request too large.');
        }
        const data=JSON.parse(body);
        if (data.action==='submit') res.end(JSON.stringify(board.submit(data)));
        else if (data.action==='status') res.end(JSON.stringify(board.status(data.id,data.receipt)));
        else if (data.action==='remove') {board.remove(data.id,data.receipt); res.end('{}');}
        else if (data.action==='report') {board.report(data.id); res.end('{}');}
        else throw new Error('Unknown action.');
      } catch {
        res.writeHead(422).end('{"error":"Invalid or duplicate leaderboard request."}');
      }
    });
  }
  return {name:'smartsmash-local-board',configureServer:install,configurePreviewServer:install};
}

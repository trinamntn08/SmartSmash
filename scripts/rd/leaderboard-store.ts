import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Score, Leader } from '../../src/analysis/leaderboard.ts';
import { METRIC_VERSION } from '../../src/measurement/contracts.ts';

interface Review {
  profile:string; kmh:number; lower:number; upper:number;
  metric:string; category:string; evidence:string;
}

const digest = (value:string)=>createHash('sha256').update(value).digest('hex');
function countryCode(value:string) {
  if (typeof value !== 'string' || !/^[A-Z]{2}$/.test(value)) throw new Error('Use two uppercase country letters.');
  return value;
}

/** One compatible cohort per board. Only a local operator can accept or revoke a submission. */
export function openBoard(file:string) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS scores (
    id TEXT PRIMARY KEY, alias TEXT NOT NULL, country TEXT NOT NULL, kmh REAL NOT NULL,
    receiptHash TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending',
    profile TEXT, evidence TEXT UNIQUE, low REAL, high REAL, reason TEXT, reported INTEGER DEFAULT 0
  );
  CREATE UNIQUE INDEX IF NOT EXISTS unique_live_score ON scores(alias,country,kmh) WHERE status!='rejected';`);
  return {
    close:()=>db.close(),
    submit({alias,country,kmh}:Score) {
      if (typeof alias!=='string' || alias!==alias.trim() || !/^[\p{L}\p{N}][\p{L}\p{N} _-]{1,31}$/u.test(alias)
        || !Number.isFinite(kmh) || kmh<=0) throw new Error('Invalid alias or speed.');
      const id = randomUUID(), receipt = randomBytes(32).toString('hex');
      const result = db.prepare('INSERT OR IGNORE INTO scores(id,alias,country,kmh,receiptHash) VALUES (?,?,?,?,?)')
        .run(id,alias,countryCode(country),kmh,digest(receipt));
      if (!result.changes) throw new Error('Score already submitted.');
      return {id,receipt};
    },
    remove(id:string,receipt:string) {
      if (!db.prepare('DELETE FROM scores WHERE id=? AND receiptHash=?').run(id,digest(receipt)).changes)
        throw new Error('Invalid withdrawal receipt.');
    },
    status(id:string,receipt:string) {
      const row=db.prepare('SELECT status,reason FROM scores WHERE id=? AND receiptHash=?').get(id,digest(receipt));
      if (!row) throw new Error('Invalid receipt.');
      return row.status==='rejected' ? {status:row.status,reason:row.reason} : {status:row.status};
    },
    report(id:string) {
      if (!db.prepare("UPDATE scores SET reported=1 WHERE id=? AND status='approved'").run(id).changes)
        throw new Error('Entry unavailable.');
    },
    queue() {
      return db.prepare("SELECT id,alias,country,kmh,status,reported FROM scores WHERE status='pending' OR reported=1").all();
    },
    approve(id:string,review:Review) {
      const {profile,kmh,lower,upper,metric,category,evidence} = review;
      if (metric!==METRIC_VERSION || category!=='side-on' || ![profile,evidence].every(v=>typeof v==='string' && v.trim())
        || ![lower,kmh,upper].every(Number.isFinite) || lower>kmh || upper<kmh || lower<kmh*.85 || upper>kmh*1.15)
        throw new Error('Incompatible measurement or uncertainty.');
      if (!db.prepare(`UPDATE scores SET profile=?,evidence=?,low=?,high=?,status='approved',reported=0
        WHERE id=? AND kmh=? AND (status='pending' OR (reported=1 AND profile=?))`)
        .run(profile,evidence,lower,upper,id,kmh,profile).changes) throw new Error('No matching pending score.');
    },
    reject(id:string,reason:string) {
      if (!reason.trim() || !db.prepare("UPDATE scores SET status='rejected',reason=?,reported=0 WHERE id=?").run(reason,id).changes)
        throw new Error('Provide a score and rejection reason.');
    },
    list(country?:string):Leader[] {
      const rows = db.prepare(`SELECT id,alias,country,profile,kmh,low,high FROM scores WHERE status='approved' AND reported=0
        AND (? IS NULL OR country=?) ORDER BY kmh DESC,id`).all(country ? countryCode(country) : null,country||null);
      const best = new Set<string>();
      const leaders:Leader[] = [];
      const groups:{start:number;floor:number;slowest:number}[]=[];
      for (const row of rows) {
        const {id,alias,country,profile,kmh,low,high} = row as unknown as Score & {id:string; profile:string; low:number; high:number};
        if (best.has(profile)) continue;
        best.add(profile);
        // A later broad interval can connect multiple previously disjoint groups.
        // Keep their earliest position and assign ranks only after all merges.
        const group={start:leaders.length,floor:low,slowest:kmh};
        while (groups.length) {
          const previous=groups.at(-1)!;
          if (high<previous.floor && kmh<previous.slowest*.97) break;
          groups.pop();
          group.start=previous.start;
          group.floor=Math.min(group.floor,previous.floor);
        }
        groups.push(group);
        leaders.push({id,alias,country,kmh,rank:0});
      }
      for (const [i,{start}] of groups.entries()) {
        const end=groups[i+1]?.start ?? leaders.length;
        for (let j=start;j<end;j++) leaders[j].rank=start+1;
      }
      return leaders;
    },
  };
}

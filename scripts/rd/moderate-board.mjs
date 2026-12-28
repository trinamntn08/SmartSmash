import { openBoard } from './leaderboard-store.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [action,id,value] = process.argv.slice(2);
const board = openBoard(fileURLToPath(new URL('../../.tmp/local-board/scores.sqlite',import.meta.url)));
try {
  if (action === 'queue') console.table(board.queue());
  else if (action === 'approve' && value) board.approve(id,JSON.parse(readFileSync(value,'utf8')));
  else if (action === 'reject' && value) board.reject(id,value);
  else throw new Error('Use queue, approve ID private-review.json, or reject ID "reason".');
} finally {board.close();}

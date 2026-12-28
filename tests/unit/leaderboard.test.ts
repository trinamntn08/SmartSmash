import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBoard } from '../../scripts/rd/leaderboard-store';
import { METRIC_VERSION } from '../../src/measurement/contracts';

it('merges previously separate ranks when a later uncertainty band spans both',()=>{
  const board=openBoard(':memory:');
  try {
    for (const [kmh,lower,upper] of [[200,198,202],[190,189,191],[180,160,205],[140,135,145]]) {
      const alias='Player'+kmh;
      const {id}=board.submit({alias,country:'GB',kmh});
      board.approve(id,{profile:alias,kmh,lower,upper,metric:METRIC_VERSION,category:'side-on',evidence:alias});
    }
    expect(board.list().map(row=>row.rank)).toEqual([1,1,1,4]);
  } finally {board.close();}
});

it('requires independent review, rejects wrong owners and invalid scores, handles revocation, reports and ties',()=>{
  const board=openBoard(':memory:');
  try {
    const input={alias:'Casey', country:'GB', kmh:200};
    expect(()=>board.submit({...input, kmh:NaN})).toThrow();
    expect(()=>board.submit({...input, alias:'a@example.org'})).toThrow();
    expect(()=>board.submit({...input, country:'GB1'})).toThrow();
    const first=board.submit(input);
    expect(board.list()).toEqual([]);
    expect(()=>board.submit(input)).toThrow();
    expect(()=>board.remove(first.id,'wrong')).toThrow();
    const review={profile:'one', kmh:200, lower:198, upper:202, metric:METRIC_VERSION, category:'side-on', evidence:'review-1'};
    expect(()=>board.approve(first.id,{...review,metric:'peak'})).toThrow();
    expect(()=>board.approve(first.id,{...review,kmh:205})).toThrow();
    expect(()=>board.approve(first.id,{...review,category:'unverified'})).toThrow();
    board.approve(first.id,review);
    const second=board.submit({...input, country:'DE', alias:'Blair', kmh:204});
    board.approve(second.id,{...review,profile:'two',kmh:204,lower:201,upper:206,evidence:'review-2'});
    expect(board.list().map(row=>row.rank)).toEqual([1,1]);
    expect(board.list('DE')).toEqual([{id:second.id,alias:'Blair',country:'DE',kmh:204,rank:1}]);
    board.report(second.id);
    expect(board.queue().some(row=>row.id===second.id)).toBe(true);
    expect(board.list().map(row=>[row.id,row.rank])).toEqual([[first.id,1]]);
    expect(board.list('DE')).toEqual([]);
    board.approve(second.id,{...review,profile:'two',kmh:204,lower:201,upper:206,evidence:'review-2'});
    expect(board.list()).toHaveLength(2);
    board.reject(second.id,'mismatched source');
    expect(board.list().map(row=>row.id)).toEqual([first.id]);
    board.remove(first.id,first.receipt);
    expect(board.list()).toEqual([]);
  } finally { board.close(); }
});

it('preserves review outcomes across restarts and only discloses a reason to the receipt holder',()=>{
  const dir=mkdtempSync(join(tmpdir(),'smartsmash-board-'));
  const file=join(dir,'scores.sqlite');
  let board=openBoard(file);
  try {
    const {id,receipt}=board.submit({alias:'Casey', country:'GB', kmh:200});
    expect(board.status(id,receipt)).toEqual({status:'pending'});
    board.reject(id,'Missing independent timing');
    board.close();
    board=openBoard(file);
    expect(board.list()).toEqual([]);
    expect(()=>board.status(id,'wrong')).toThrow();
    expect(board.status(id,receipt)).toEqual({status:'rejected',reason:'Missing independent timing'});
    board.remove(id,receipt);
    expect(()=>board.status(id,receipt)).toThrow();
  } finally {board.close(); rmSync(dir,{recursive:true});}
});

import { useState } from 'react';
import { getScoreStatus, listLeaders, removeScore, reportScore, submitScore, type Leader, type Score } from '../analysis/leaderboard';
import type { ReplaySpeedWindow } from '../measurement/automatic-speed';
import { saveFlowJson } from './save-json';

type Receipt = Awaited<ReturnType<typeof submitScore>>;
const code = /^[A-Z]{2}$/;
const pseudonym = /^[\p{L}\p{N}][\p{L}\p{N} _-]{1,31}$/u;

export function Leaderboard({ windows }: { windows?: readonly ReplaySpeedWindow[] }) {
  const [board, setBoard] = useState<{ country: string; rows: Leader[] | null }>();
  const [filter, setFilter] = useState('');
  const [alias, setAlias] = useState('');
  const [country, setCountry] = useState('');
  const [shot, setShot] = useState('');
  const [preview, setPreview] = useState<Score>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const measured = !!shot && windows?.[Number(shot)];

  async function perform(task: () => Promise<void>, failure: string) {
    if (busy) return;
    setBusy(true);
    setStatus('');
    setError('');
    try { await task(); } catch { setError(failure); } finally { setBusy(false); }
  }

  async function refreshRanks(view: string, confirmation: string) {
    // Removing a result can change ties or reveal the same player's previous best.
    setStatus(confirmation);
    setBoard({ country: view, rows: null });
    try {
      setBoard({ country: view, rows: await listLeaders(view) });
    } catch {
      setError('Couldn’t refresh rankings. Load the leaderboard again to see updated scores.');
    }
  }

  return <details>
    <summary>Leaderboard</summary>
    <div className="review-options">
      <p>Load scores from the local leaderboard service. Your video and session history stay on this device.</p>
      <form className="review-options" onSubmit={event => {
        event.preventDefault();
        void perform(async () => setBoard({ country: filter, rows: await listLeaders(filter) }),
          'Leaderboard unavailable. Check that the local leaderboard service is enabled and try again.');
      }}>
        <label>Country filter (two letters, blank for global)
          <input value={filter} maxLength={2} pattern="[A-Z]{2}" onChange={event => setFilter(event.target.value.toUpperCase())} />
        </label>
        <button type="submit" disabled={busy || (!!filter && !code.test(filter))}>Load leaderboard</button>
      </form>
      {board && <>
        <h4>{board.country || 'Global'} · 15–45 ms averages</h4>
        <p>One reviewed best per player. Tied or close results share a rank.</p>
        {board.rows === null ? <p>{busy ? 'Refreshing rankings…' : 'Rankings unavailable.'}</p>
        : board.rows.length ? <ol className="session-list">{board.rows.map(row => <li key={row.id}>
          <strong>#{row.rank} · {row.alias} ({row.country}) · {row.kmh.toFixed(1)} km/h</strong>
          <button type="button" disabled={busy} aria-label={'Report score by ' + row.alias}
            onClick={() => void perform(async () => {
              await reportScore(row.id);
              await refreshRanks(board.country, 'Report sent for review.');
            }, 'Couldn’t report this score. Reload the leaderboard and try again.')}>Report</button>
        </li>)}</ol> : <p>No reviewed results in this view.</p>}
        {!receipt && (!!windows?.length ? <form className="review-options" onSubmit={event => {
          event.preventDefault();
          if (measured) setPreview({ alias: alias.trim(), country, kmh: measured.kmh });
        }} onChange={() => setPreview(undefined)}>
          <p>Choose only your own measured smash. Start your alias with a letter or digit. Use 2–32 letters, digits, spaces, dashes or underscores.</p>
          <label>Player alias<input required value={alias} maxLength={32} onChange={event => setAlias(event.target.value)} /></label>
          <label>Your country code<input required value={country} maxLength={2} onChange={event => setCountry(event.target.value.toUpperCase())} /></label>
          <label>Your measured smash<select required value={shot} onChange={event => setShot(event.target.value)}>
            <option value="">Select a shot</option>
            {windows.map((row, i) => <option key={i} value={i}>
              {(row.startUs / 1e6).toFixed(2)} s · {row.kmh.toFixed(1)} km/h
            </option>)}
          </select></label>
          <button type="submit" disabled={busy || !measured || !code.test(country) || !pseudonym.test(alias.trim())}>
            Preview submission
          </button>
          {preview && <div className="review-options progress-summary">
            <p>Share these details for independent review and listing if approved?</p>
            <strong>{preview.alias} · {preview.country} · {preview.kmh.toFixed(1)} km/h</strong>
            <button type="button" disabled={busy} onClick={() => void perform(async () => {
              setReceipt(await submitScore(preview));
              setPreview(undefined);
              setShot('');
              setStatus('Pending review. Only independently verified scores can appear on the board.');
            }, 'Couldn’t submit this score. Check for a duplicate and try again.')}>Submit score</button>
          </div>}
        </form> : <p>No eligible measurement to share from this recording.</p>)}
        {receipt ? <>
          <p>Save your private receipt before leaving this recording. Anyone with the receipt can withdraw this score.</p>
          <button type="button" onClick={() => saveFlowJson('smartsmash-private-receipt.json', receipt)}>Save private receipt</button>
          <button type="button" disabled={busy} onClick={() => void perform(async () => {
            const review = await getScoreStatus(receipt.id, receipt.receipt);
            if (review.status === 'rejected') setStatus('Rejected' + (review.reason ? ' · ' + review.reason : ''));
            else if (review.status === 'approved') setStatus('Approved.');
            else if (review.status === 'pending') setStatus('Pending review.');
            else throw new Error();
          }, 'Couldn’t check review status. Check your receipt and try again.')}>Check submission status</button>
          <button type="button" disabled={busy} onClick={() => void perform(async () => {
            await removeScore(receipt.id, receipt.receipt);
            setReceipt(undefined);
            await refreshRanks(board.country, 'Submission withdrawn.');
          }, 'Couldn’t withdraw this score. Check your receipt and try again.')}>Withdraw submission</button>
          <button type="button" disabled={busy} onClick={() => { setReceipt(undefined); setStatus(''); }}>Forget receipt</button>
        </> : <label>Open a private receipt to check or withdraw a score
          <input type="file" accept=".json" disabled={busy} onChange={event => {
            const file = event.target.files?.[0];
            if (!file) return;
            event.target.value = '';
            void perform(async () => {
              if (file.size > 4096) throw new Error();
              const { id, receipt } = JSON.parse(await file.text());
              if (typeof id !== 'string' || typeof receipt !== 'string' || !id || !receipt) throw new Error();
              setReceipt({ id, receipt });
            }, 'Invalid receipt. Choose a saved SmartSmash receipt.');
          }} />
        </label>}
      </>}
      <div role="status">{status || (busy ? 'Working…' : '')}</div>
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}

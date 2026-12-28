import { useEffect, useMemo, useState } from 'react';
import { readHistory, removeSession, saveSession, setHistoryEnabled, summaryStats, type HistorySession } from '../analysis/sessions';
import { METRIC_VERSION } from '../measurement/contracts';
import type { ReplaySpeedWindow } from '../measurement/automatic-speed';
import { saveFlowJson } from './save-json';

function PlayerProgress({ sessions }: { sessions: HistorySession[] }) {
  const groups = new Map<string, HistorySession[]>();
  for (const session of sessions) {
    if (!session.player || !session.category || !session.speeds?.length) continue;
    const key = JSON.stringify([session.player, session.category]);
    const entries = groups.get(key) ?? [];
    entries.push(session);
    groups.set(key, entries);
  }
  return <>{Array.from(groups, ([key, rows]) => {
    const stats = summaryStats(rows.flatMap(row => row.speeds ?? []));
    if (!stats) return null;
    return <article key={key} className="progress-summary">
      <strong>{rows[0].player} · Best {stats.best.toFixed(1)} km/h</strong>
      <small>{rows[0].category} · {rows.length} saved {rows.length === 1 ? 'session' : 'sessions'}</small>
      <p>Median {stats.median.toFixed(1)} km/h · Standard deviation {stats.spread.toFixed(1)} km/h</p>
      {rows.length > 1 && <p>Session medians, oldest first (km/h) · {rows.toSorted((a, b) => a.savedAt - b.savedAt)
        .map(row => summaryStats(row.speeds!)!.median.toFixed(1)).join(' → ')}</p>}
    </article>;
  })}</>;
}

export function SessionHistory({ session, windows, home }: {
  session?: HistorySession;
  windows?: readonly ReplaySpeedWindow[];
  home?: boolean;
}) {
  const [{ enabled, sessions }, setHistory] = useState(readHistory);
  const [failed, setFailed] = useState(false);
  const [player, setPlayer] = useState('');
  const [setup, setSetup] = useState('');
  const [assigned, setAssigned] = useState<number[]>([]);
  const current = useMemo(() => sessions.find(row => row.id === session?.id), [sessions, session]);

  function write(operation: () => void) {
    try {
      operation();
      setHistory(readHistory());
      setFailed(false);
    } catch { setFailed(true); }
  }

  useEffect(() => {
    if (!session || !enabled) return;
    const existing = readHistory().sessions.find(row => row.id === session.id);
    // Reopening a source must not silently overwrite an explicitly organized session.
    if (!existing?.player) write(() => saveSession({ ...session, savedAt: existing?.savedAt ?? session.savedAt }));
  }, [session, enabled]);

  if (home && !enabled && !sessions.length) return null;
  return <details className="session-history">
    <summary>Session history</summary>
    <div className="review-options">
      <label className="replay-check"><input type="checkbox" checked={enabled}
        onChange={event => write(() => setHistoryEnabled(event.target.checked))} />Save sessions on this device</label>
      <p>Only summaries are saved. Reopen the original video for replay. Turning this off keeps past sessions.</p>
      {failed && <p role="alert">Couldn’t update history. Check browser storage and try again.</p>}
      {enabled && current && !!windows?.length && <form className="review-options" onSubmit={event => {
        event.preventDefault();
        if (!player.trim() || !setup.trim() || !assigned.length) return;
        write(() => saveSession({ ...session!, savedAt: current.savedAt, player: player.trim(), category: METRIC_VERSION + ' · ' + setup.trim(),
          speeds: windows.filter((_, index) => assigned.includes(index)).map(row => row.kmh) }));
      }}>
        <p>Choose just one player’s measured shots for personal progress. Keep the setup label consistent across sessions.</p>
        <label>Local player name<input required value={player} maxLength={40} onChange={event => setPlayer(event.target.value)} /></label>
        <label>Camera setup<input required value={setup} maxLength={50} onChange={event => setSetup(event.target.value)} /></label>
        {windows.map((row, i) => <label key={i} className="replay-check">
          <input type="checkbox" checked={assigned.includes(i)} onChange={event =>
            setAssigned(event.target.checked ? [...assigned, i] : assigned.filter(item => item !== i))} />
          {(row.startUs / 1e6).toFixed(2)} s · {row.kmh.toFixed(1)} km/h
        </label>)}
        <button type="submit" disabled={!player.trim() || !setup.trim() || !assigned.length}>Save selected shots</button>
      </form>}
      <PlayerProgress sessions={sessions} />
      {sessions.length ? <>
        <ul className="session-list">{sessions.map(row => {
          const stats = row.speeds && summaryStats(row.speeds);
          return <li key={row.id}>
            <div>
              <strong>{row.id === current?.id && 'This session · '}{new Date(row.savedAt).toLocaleString()}</strong>
              <p>{(row.durationUs / 1e6).toFixed(1)} s · {row.rallies === null ? 'Rally count uncertain'
                : row.rallies + (row.rallies === 1 ? ' rally' : ' rallies')}
                {!!row.partialRallies && ' (' + row.partialRallies + ' partial)'}
                {row.shots !== null && ` · ${row.shots} shots`}</p>
              {stats && <small>{row.player} · Median {stats.median.toFixed(1)} km/h</small>}
            </div>
            <button type="button" onClick={() => write(() => removeSession(row.id))}>Delete session</button>
          </li>;
        })}</ul>
        <button type="button" onClick={() => saveFlowJson('smartsmash-history.json', { version: 1, sessions })}>Export history</button>
      </> : <p>No saved sessions.</p>}
    </div>
  </details>;
}

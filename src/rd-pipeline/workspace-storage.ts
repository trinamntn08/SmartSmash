import { debouncedSaver } from './debounced-saver';
import { defaultDocument, readWorkspace, type WorkspaceDocument } from './workspace-document';

const storageKey = 'smartsmash.smartflow.workspace';
const prefix = storageKey + '.';

// A window that has to flush before it gets the shared write lock uses its own immutable record.
function separateKeys(storage: Storage) {
  return Object.keys(storage).filter((key) => key.startsWith(prefix)).sort();
}

function latestSave(storage: Storage): { json: string | null; revision: string } {
  for (;;) {
    const json = storage.getItem(storageKey);
    let revision = '';
    if (json !== null) {
      // An older workspace has no revision. An unreadable one can still be replaced after the next edit.
      try { revision = JSON.parse(json)?.autosaveRevision ?? ''; } catch { /* restoreWorkspace reports bad JSON. */ }
    }
    const newest = separateKeys(storage).at(-1);
    if (!newest || newest.slice(prefix.length) <= revision) return { json, revision };
    const separate = storage.getItem(newest);
    if (separate !== null) return { json: separate, revision: newest.slice(prefix.length) };
    // A window consolidated this record between reads; look again at the shared record.
  }
}

export function restoreWorkspace() {
  let lastEdit = 0;
  try {
    const { json, revision } = latestSave(window.localStorage);
    lastEdit = Number.parseInt(revision, 10) || 0;
    return { workspace: json === null ? defaultDocument() : readWorkspace(JSON.parse(json), 'autosave'), lastEdit, issue: '' };
  } catch {
    return { workspace: defaultDocument(), lastEdit, issue: 'SmartFlow could not restore the last workspace. The near-side preset is open.' };
  }
}

export function workspaceSaver(lastEdit: number, reportIssue: (issue: string) => void) {
  const writer = crypto.randomUUID();
  let requestingLock = false;
  let release: (() => void) | undefined;
  let retry = false;
  const saver = debouncedSaver(({ revision, workspace }: { revision: string; workspace: WorkspaceDocument }) => {
    try {
      const storage = window.localStorage;
      if (latestSave(storage).revision < revision) {
        const key = release ? storageKey : prefix + revision;
        storage.setItem(key, JSON.stringify({ ...workspace, autosaveRevision: revision }));
        // Only the lock holder overwrites the shared slot, so replacing it costs just the size difference.
        // Separate records are immutable. Removing an older one can never delete a newer edit.
        for (const old of separateKeys(storage)) if (old < prefix + revision) storage.removeItem(old);
      }
      retry = false;
      reportIssue('');
      return true;
    } catch {
      retry = true;
      reportIssue('SmartFlow could not remember your changes. Use Save workspace to keep a copy.');
      return false;
    } finally {
      release?.();
      release = undefined;
    }
  }, 300);

  function reserveSharedSlot() {
    if (release || requestingLock || !navigator.locks) return;
    requestingLock = true;
    void navigator.locks.request(storageKey, () => {
      requestingLock = false;
      if (!saver.pending) return;
      return new Promise<void>((unlock) => {
        release = unlock;
        if (retry) saver.flush();
      });
    }).catch(() => { requestingLock = false; });
  }

  return {
    schedule(workspace: WorkspaceDocument) {
      lastEdit = Math.max(lastEdit + 1, Math.round((performance.timeOrigin + performance.now()) * 1000));
      const revision = String(lastEdit).padStart(16, '0') + '.' + writer;
      retry = false;
      saver.schedule({ revision, workspace });
      // Reserve while the debounce is running so even pagehide can replace the existing record synchronously.
      reserveSharedSlot();
    },
    flush: saver.flush,
  };
}

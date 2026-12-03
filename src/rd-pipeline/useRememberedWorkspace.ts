import { useEffect, useLayoutEffect, useReducer, useState } from 'react';
import { changeWorkspace, openHistory } from './workspace-history';
import { restoreWorkspace, workspaceSaver } from './workspace-storage';

export function useRememberedWorkspace() {
  const [initial] = useState(restoreWorkspace);
  const [history, change] = useReducer(changeWorkspace, initial.workspace, openHistory);
  const [storageIssue, setStorageIssue] = useState(initial.issue);
  const [saver] = useState(() => workspaceSaver(initial.lastEdit, setStorageIssue));
  const { workspace } = history;

  // Schedule during commit so every workspace on screen is either saved or pending when the page goes away.
  useLayoutEffect(() => {
    if (workspace !== initial.workspace) saver.schedule(workspace);
  }, [workspace, initial, saver]);

  useEffect(() => {
    const flushWhenHidden = () => { if (document.visibilityState === 'hidden') saver.flush(); };
    window.addEventListener('pagehide', saver.flush);
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => {
      window.removeEventListener('pagehide', saver.flush);
      document.removeEventListener('visibilitychange', flushWhenHidden);
      saver.flush();
    };
  }, [saver]);

  return { history, change, storageIssue };
}

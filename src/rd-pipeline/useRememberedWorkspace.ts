import { useLayoutEffect, useState } from 'react';
import { defaultDocument, readWorkspace } from './workspace-document';

const storageKey = 'smartsmash.smartflow.workspace';

function restoreWorkspace() {
  try {
    const saved = window.localStorage.getItem(storageKey);
    return { workspace: saved === null ? defaultDocument() : readWorkspace(JSON.parse(saved), 'autosave'), issue: '' };
  } catch {
    return { workspace: defaultDocument(), issue: 'SmartFlow could not restore the last workspace. The near-side preset is open.' };
  }
}

export function useRememberedWorkspace() {
  const [initial] = useState(restoreWorkspace);
  const [workspace, setWorkspace] = useState(initial.workspace);
  const [storageIssue, setStorageIssue] = useState(initial.issue);

  useLayoutEffect(() => {
    if (workspace === initial.workspace) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(workspace));
      setStorageIssue('');
    } catch {
      setStorageIssue('SmartFlow could not remember your changes. Use Save workspace to keep a copy.');
    }
  }, [workspace, initial]);

  return { workspace, setWorkspace, storageIssue };
}

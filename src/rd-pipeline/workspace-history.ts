import type { GraphLayout, WorkspaceDocument } from './workspace-document';

export const historyLimit = 100;

export interface WorkspaceHistory {
  readonly workspace: WorkspaceDocument;
  readonly past: readonly GraphLayout[];
  readonly future: readonly GraphLayout[];
}

export type WorkspaceChange =
  // View, panel and selection changes. They stay out of undo history.
  | { readonly type: 'update'; readonly update: (workspace: WorkspaceDocument) => WorkspaceDocument }
  | { readonly type: 'edit'; readonly layout: GraphLayout; readonly selection?: string | null }
  // `keepPanels` loads a graph into the panel arrangement that is on screen.
  | { readonly type: 'load'; readonly workspace: WorkspaceDocument; readonly keepPanels?: boolean }
  | { readonly type: 'undo' | 'redo' };

export function openHistory(workspace: WorkspaceDocument): WorkspaceHistory {
  return { workspace, past: [], future: [] };
}

function remember(entries: readonly GraphLayout[], { graph, positions }: GraphLayout) {
  return [...entries, { graph, positions }].slice(-historyLimit);
}

function withLayout(workspace: WorkspaceDocument, { graph, positions }: GraphLayout, selected = workspace.selection): WorkspaceDocument {
  return { ...workspace, graph, positions,
    selection: graph.nodes.some(({ id }) => id === selected) ? selected : graph.nodes[0]?.id ?? null };
}

export function changeWorkspace(history: WorkspaceHistory, change: WorkspaceChange): WorkspaceHistory {
  const { workspace, past, future } = history;
  switch (change.type) {
    case 'update': {
      const next = change.update(workspace);
      return next === workspace ? history : { ...history, workspace: next };
    }
    case 'edit':
      return { workspace: withLayout(workspace, change.layout, change.selection), past: remember(past, workspace), future: [] };
    case 'load': {
      const { panels, column, row } = workspace;
      return {
        workspace: change.keepPanels ? { ...change.workspace, panels, column, row } : change.workspace,
        past: remember(past, workspace), future: [],
      };
    }
    case 'undo': {
      const snapshot = past.at(-1);
      return snapshot ? { workspace: withLayout(workspace, snapshot), past: past.slice(0, -1), future: remember(future, workspace) } : history;
    }
    case 'redo': {
      const snapshot = future.at(-1);
      return snapshot ? { workspace: withLayout(workspace, snapshot), past: remember(past, workspace), future: future.slice(0, -1) } : history;
    }
  }
}

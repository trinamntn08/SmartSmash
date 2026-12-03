import { expect, it } from 'vitest';
import { fullBadmintonFlow, nearSideFlow } from '../../src/analysis/badminton';
import { defaultDocument, type WorkspaceDocument } from '../../src/rd-pipeline/workspace-document';
import { changeWorkspace, historyLimit, openHistory, type WorkspaceChange } from '../../src/rd-pipeline/workspace-history';

const apply = (workspace: WorkspaceDocument, ...changes: WorkspaceChange[]) => changes.reduce(changeWorkspace, openHistory(workspace));
const layoutOf = ({ graph, positions }: WorkspaceDocument) => ({ graph, positions });

function customWorkspace(): WorkspaceDocument {
  const start = defaultDocument();
  const graph = { ...nearSideFlow, id: 'custom', edges: nearSideFlow.edges.slice(1) };
  return { ...start, graph, positions: { ...start.positions, recording: { x: 300, y: 200 } }, selection: 'tracks' };
}

it('loads a workflow into the panels on screen when asked to keep them', () => {
  const custom = { ...customWorkspace(), panels: ['graph', 'results'] as const, column: 40, row: 70 };
  const workflow = defaultDocument(fullBadmintonFlow);
  const kept = apply(custom, { type: 'load', workspace: workflow, keepPanels: true });
  expect(kept.workspace).toEqual({ ...workflow, panels: ['graph', 'results'], column: 40, row: 70 });
  expect(kept.past).toEqual([layoutOf(custom)]);
  expect(apply(custom, { type: 'load', workspace: workflow }).workspace).toBe(workflow);
});

it('restores a custom graph and its node positions after a workflow or an opened workspace replaced it', () => {
  const custom = customWorkspace();
  const preset = { ...defaultDocument(fullBadmintonFlow), viewport: { x: 40, y: 50, scale: 1.5 } };
  const loaded = apply(custom, { type: 'load', workspace: preset });
  expect(loaded.workspace).toBe(preset);
  expect(loaded.past).toEqual([layoutOf(custom)]);

  const undone = changeWorkspace(loaded, { type: 'undo' });
  expect(undone.workspace.graph).toBe(custom.graph);
  expect(undone.workspace.positions).toBe(custom.positions);
  // The view and panels stay as loaded, and the selection always names a node of the restored graph.
  expect(undone.workspace.viewport).toEqual(preset.viewport);
  expect(custom.graph.nodes.map(({ id }) => id)).toContain(undone.workspace.selection);
  expect(undone.past).toEqual([]);
  expect(undone.future).toEqual([layoutOf(preset)]);

  const redone = changeWorkspace(undone, { type: 'redo' });
  expect(layoutOf(redone.workspace)).toEqual(layoutOf(preset));
  expect(redone.past).toEqual([layoutOf(custom)]);
  expect(redone.future).toEqual([]);
});

it('undoes and redoes edits in order and drops redo after a new edit', () => {
  const start = defaultDocument();
  const moved = { graph: start.graph, positions: { ...start.positions, recording: { x: 90, y: 90 } } };
  const trimmed = { graph: { ...start.graph, nodes: start.graph.nodes.filter(({ id }) => id !== 'replay') }, positions: moved.positions };
  const edited = apply(start, { type: 'edit', layout: moved, selection: 'recording' }, { type: 'edit', layout: trimmed });
  expect(edited.workspace.selection).toBe('recording');
  expect(edited.past).toEqual([layoutOf(start), moved]);

  const once = changeWorkspace(edited, { type: 'undo' });
  expect(layoutOf(once.workspace)).toEqual(moved);
  const twice = changeWorkspace(once, { type: 'undo' });
  expect(layoutOf(twice.workspace)).toEqual(layoutOf(start));
  expect(changeWorkspace(twice, { type: 'undo' })).toBe(twice);
  expect(twice.future).toEqual([trimmed, moved]);

  const redone = changeWorkspace(twice, { type: 'redo' });
  expect(layoutOf(redone.workspace)).toEqual(moved);
  const branched = changeWorkspace(redone, { type: 'edit', layout: layoutOf(start) });
  expect(branched.future).toEqual([]);
  expect(changeWorkspace(branched, { type: 'redo' })).toBe(branched);
});

it('selects the first node when an edit or undo removes the selected one', () => {
  const start = { ...defaultDocument(), selection: 'replay' };
  const withoutReplay = { graph: { ...start.graph, nodes: start.graph.nodes.filter(({ id }) => id !== 'replay') }, positions: start.positions };
  const edited = apply(start, { type: 'edit', layout: withoutReplay });
  expect(edited.workspace.selection).toBe(start.graph.nodes[0].id);
  expect(changeWorkspace(edited, { type: 'undo' }).workspace.selection).toBe(start.graph.nodes[0].id);
});

it('keeps view, panel and selection changes out of undo history', () => {
  const start = openHistory(defaultDocument());
  const panned = changeWorkspace(start, { type: 'update', update: (workspace) => ({ ...workspace, viewport: { x: 1, y: 2, scale: 1 } }) });
  expect(panned.workspace.viewport).toEqual({ x: 1, y: 2, scale: 1 });
  expect(panned.past).toEqual([]);
  expect(changeWorkspace(panned, { type: 'update', update: (workspace) => workspace })).toBe(panned);
  expect(changeWorkspace(panned, { type: 'undo' })).toBe(panned);
});

it(`keeps the latest ${historyLimit} undo steps`, () => {
  const start = defaultDocument();
  const layouts = Array.from({ length: historyLimit + 5 }, (_, step) => ({
    graph: start.graph, positions: { ...start.positions, recording: { x: step + 1, y: 0 } },
  }));
  let history = openHistory(start);
  for (const layout of layouts) history = changeWorkspace(history, { type: 'edit', layout });
  expect(history.past).toHaveLength(historyLimit);
  expect(history.past[0]).toEqual(layouts[4]);
  expect(history.past.at(-1)).toEqual(layouts.at(-2));
  expect(history.workspace.positions).toBe(layouts.at(-1)!.positions);
});

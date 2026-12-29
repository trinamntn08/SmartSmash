import { normalizeWorkspace, type Position, type Workspace } from '@smartflow/sdk/workspace';
export { dividerBounds, initialViewport, placeNode, type Position, type Viewport } from '@smartflow/sdk/workspace';
import type { Endpoint, FlowGraph } from '../flow';
import { nearSideFlow, type FlowNodeOption } from '../analysis/badminton';
import { readWorkflowFile } from './sandbox-exchange';

export const displays = { graph: 'Workflow editor', viewer: 'Frame viewer', gantt: 'Execution Gantt', inspector: 'Step inspector', results: 'Results' } as const;
export type Display = keyof typeof displays;
export type GraphLayout = Pick<WorkspaceDocument, 'graph' | 'positions'>;
export type WorkspaceDocument = Workspace<FlowGraph, 'results'>;

const nearSidePositions: Readonly<Record<string, Position>> = {
  recording: { x: 16, y: 20 }, samples: { x: 243, y: 20 }, court: { x: 469, y: 20 },
  alignment: { x: 243, y: 139 }, people: { x: 469, y: 139 }, tracks: { x: 695, y: 139 },
  replay: { x: 695, y: 304 },
};

export const sameEndpoint = (left: Endpoint, right: Endpoint) => left.node === right.node && left.port === right.port;

function defaultSelection(graph: FlowGraph) {
  return graph.nodes.find(({ contract }) => contract.id === 'replay.output')?.id ?? graph.nodes[0]?.id ?? null;
}

export function defaultDocument(graph: FlowGraph = nearSideFlow): WorkspaceDocument {
  const workspace = normalizeWorkspace(graph, { readGraph: () => graph, defaultSelection });
  return graph === nearSideFlow ? { ...workspace, positions: nearSidePositions } : workspace;
}

export function readWorkspace(input: unknown, source: 'file' | 'autosave' = 'file'): WorkspaceDocument {
  // The revision includes the local writer ID. It belongs only to storage, even when opening a saved copy.
  if (input && typeof input === 'object' && 'workspaceVersion' in input && 'autosaveRevision' in input) {
    const { autosaveRevision, ...document } = input;
    input = document;
  }
  const workspace = normalizeWorkspace(input, {
    readGraph: readWorkflowFile, source, defaultSelection, extraPanels: ['results'] as const,
  });
  // Consume the old marker once so closing Results survives the next autosave.
  if ('layout' in workspace && workspace.layout === 'results') {
    const { layout, ...document } = workspace;
    return document.panels.includes('results') ? document : { ...document, panels: [...document.panels, 'results'] };
  }
  return workspace;
}

export function definitionOf(catalog: readonly FlowNodeOption[], graph: FlowGraph, nodeId: string) {
  const node = graph.nodes.find(({ id }) => id === nodeId);
  return catalog.find(({ contract }) => contract.id === node?.contract.id && contract.version === node.contract.version);
}

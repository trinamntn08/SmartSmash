import { readFlowGraph, type Endpoint, type FlowGraph } from '../flow';
import { nearSideFlow, type FlowNodeOption } from '../analysis/badminton';

export const displays = { graph: 'Pipeline graph', viewer: 'Frame viewer', gantt: 'Execution Gantt', inspector: 'Step inspector', results: 'Results' } as const;
export type Display = keyof typeof displays;
export type Position = { readonly x: number; readonly y: number };
export type Viewport = Position & { readonly scale: number };
export type GraphLayout = { readonly graph: FlowGraph; readonly positions: Readonly<Record<string, Position>> };

export interface WorkspaceDocument extends GraphLayout {
  readonly workspaceVersion: 1;
  readonly viewport: Viewport;
  readonly panels: readonly Display[];
  readonly column: number;
  readonly row: number;
  readonly selection: string | null;
}

export const initialViewport: Viewport = { x: 8, y: 12, scale: .75 };
const defaultPanels: readonly Display[] = ['graph', 'viewer', 'gantt', 'inspector'];
const nearSidePositions: Readonly<Record<string, Position>> = {
  recording: { x: 16, y: 20 }, samples: { x: 243, y: 20 }, court: { x: 469, y: 20 },
  alignment: { x: 243, y: 139 }, people: { x: 469, y: 139 }, tracks: { x: 695, y: 139 },
  replay: { x: 695, y: 304 },
};

export const sameEndpoint = (left: Endpoint, right: Endpoint) => left.node === right.node && left.port === right.port;

export function placeNode(index: number): Position {
  return { x: 16 + (index % 4) * 226, y: 20 + Math.floor(index / 4) * 250 };
}

export function defaultDocument(graph: FlowGraph = nearSideFlow): WorkspaceDocument {
  const positions = Object.fromEntries(graph.nodes.map(({ id }, index) => [id, graph === nearSideFlow ? nearSidePositions[id] : placeNode(index)]));
  return { workspaceVersion: 1, graph, positions, viewport: initialViewport, panels: defaultPanels, column: 56, row: 63,
    selection: graph.nodes.find(({ contract }) => contract.id === 'replay.output')?.id ?? graph.nodes[0]?.id ?? null };
}

const bounded = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function readWorkspace(input: unknown, source: 'file' | 'autosave' = 'file'): WorkspaceDocument {
  if (!input || typeof input !== 'object' || !('workspaceVersion' in input)) return defaultDocument(readFlowGraph(input));
  const value = input as Partial<WorkspaceDocument>;
  if (value.workspaceVersion !== 1) throw new Error('Unsupported SmartFlow workspace version.');
  const graph = readFlowGraph(value.graph);
  const defaults = defaultDocument(graph);
  const coordinate = (value: number, importLimit: number) =>
    source === 'file' ? bounded(value, -importLimit, importLimit) : value;
  const positions = Object.fromEntries(graph.nodes.map(({ id }, index) => {
    const position = value.positions && Object.hasOwn(value.positions, id) ? value.positions[id] : undefined;
    return [id, position && Number.isFinite(position.x) && Number.isFinite(position.y)
      ? { x: coordinate(position.x, 10000), y: coordinate(position.y, 10000) } : placeNode(index)];
  }));
  const view = value.viewport;
  const viewport = view && Number.isFinite(view.x) && Number.isFinite(view.y) && Number.isFinite(view.scale)
    ? { x: coordinate(view.x, 20000), y: coordinate(view.y, 20000), scale: bounded(view.scale, .25, 2) }
    : defaults.viewport;
  const panels = Array.isArray(value.panels) && value.panels.length > 0 && new Set(value.panels).size === value.panels.length
    && value.panels.every((panel) => typeof panel === 'string' && Object.hasOwn(displays, panel)) ? value.panels : defaults.panels;
  return {
    ...defaults, positions, viewport,
    panels: 'layout' in value && value.layout === 'results' && !panels.includes('results') ? [...panels, 'results'] : panels,
    column: typeof value.column === 'number' && Number.isFinite(value.column) ? bounded(value.column, 27, 73) : defaults.column,
    row: typeof value.row === 'number' && Number.isFinite(value.row) ? bounded(value.row, 30, 75) : defaults.row,
    selection: value.selection === null || graph.nodes.some(({ id }) => id === value.selection) ? value.selection ?? null : defaults.selection,
  };
}

export function definitionOf(catalog: readonly FlowNodeOption[], graph: FlowGraph, nodeId: string) {
  const node = graph.nodes.find(({ id }) => id === nodeId);
  return catalog.find(({ contract }) => contract.id === node?.contract.id && contract.version === node.contract.version);
}

export function connectionIssue(graph: FlowGraph, catalog: readonly FlowNodeOption[], from: Endpoint, to: Endpoint) {
  const source = definitionOf(catalog, graph, from.node);
  const target = definitionOf(catalog, graph, to.node);
  const input = target && Object.hasOwn(target.inputs, to.port) ? target.inputs[to.port] : undefined;
  if (!input || source?.output.port !== from.port || input.schema !== source.output.schema) {
    return `${from.node}.${from.port} is incompatible with ${to.node}.${to.port}.`;
  }
  const pending = [to.node];
  const visited = new Set<string>();
  for (const id of pending) {
    if (id === from.node) return `Connecting ${from.node}.${from.port} to ${to.node}.${to.port} forms a cycle.`;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const edge of graph.edges) if (edge.from.node === id && !sameEndpoint(edge.to, to)) pending.push(edge.to.node);
  }
  return null;
}

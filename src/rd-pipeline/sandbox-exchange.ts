import { validateAnalysisFlow } from '../analysis/badminton/stages/index.js';
import { readFlowGraph, type FlowGraph } from '../flow/index.js';
import type { WorkspaceDocument } from './workspace-document';

/** The two graph formats use identical IDs, version references, parameters and endpoints. */
export function toSandboxGraph(graph: FlowGraph) {
  return {
    schemaVersion: 2 as const, id: graph.id, edges: graph.edges,
    nodes: graph.nodes.map(({ contract, ...node }) => ({ ...node, stepType: contract })),
  };
}

export function toSandboxWorkspace(workspace: WorkspaceDocument) {
  const panels = workspace.panels.filter((panel) => panel !== 'results');
  return { ...workspace, graph: toSandboxGraph(workspace.graph), panels: panels.length ? panels : ['graph'] };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isSandboxWorkspace(input: unknown) {
  return record(input) && 'workspaceVersion' in input && record(input.graph) && input.graph.schemaVersion === 2;
}

/** Keep v1 drafts editable. Check a native file against the available steps before changing the local library. */
export function readWorkflowFile(input: unknown): FlowGraph {
  if (record(input) && 'projectVersion' in input) {
    throw new Error('Export a single graph or workspace from the Sandbox project, then open that file.');
  }
  if (!record(input) || input.schemaVersion !== 2) return readFlowGraph(input);
  if (input.components !== undefined && (!Array.isArray(input.components) || input.components.length)) {
    throw new Error('Expand Sandbox components into individual steps before exporting the graph.');
  }
  if (!Array.isArray(input.nodes)) throw new Error('The Sandbox graph needs a list of steps.');
  const nodes = input.nodes.map((node) => {
    if (!record(node) || !record(node.stepType)) throw new Error('Each Sandbox step needs a stepType reference.');
    if (node.stepType.id === 'smartflow.component' || 'component' in node) {
      throw new Error('Expand Sandbox components into individual steps before exporting the graph.');
    }
    return { ...node, contract: node.stepType };
  });
  const graph = readFlowGraph({ ...input, schemaVersion: 1, nodes });
  const issues = validateAnalysisFlow(graph);
  if (issues.length) throw new Error(issues.join(' '));
  return graph;
}

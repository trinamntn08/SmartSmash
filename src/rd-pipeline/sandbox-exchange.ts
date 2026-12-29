import { fromSandboxGraph, toSandboxGraph } from '@smartflow/sdk/workspace';
export { isSandboxWorkspace, toSandboxGraph } from '@smartflow/sdk/workspace';
import { validateAnalysisFlow } from '../analysis/badminton/stages/index.js';
import { readFlowGraph, type FlowGraph } from '../flow/index.js';
import type { WorkspaceDocument } from './workspace-document';

export function toSandboxWorkspace(workspace: WorkspaceDocument) {
  const panels = workspace.panels.filter((panel) => panel !== 'results');
  return { ...workspace, graph: toSandboxGraph(workspace.graph), panels: panels.length ? panels : ['graph'] };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Keep v1 drafts editable. Check a native file against the available steps before changing the local library. */
export function readWorkflowFile(input: unknown): FlowGraph {
  if (record(input) && 'projectVersion' in input) {
    throw new Error('Export a single graph or workspace from the Sandbox project, then open that file.');
  }
  if (!record(input) || input.schemaVersion !== 2) return readFlowGraph(input);
  const graph = fromSandboxGraph(input);
  const issues = validateAnalysisFlow(graph);
  if (issues.length) throw new Error(issues.join(' '));
  return graph;
}

import type { FlowGraph } from '../../flow/contracts.js';
import { canonical } from '../../flow/digest.js';
import { readFlowGraph } from '../../flow/validate-flow.js';
import { flightLaboratory, fullBadmintonFlow, nearSideFlow, shuttleComparison } from '../badminton/preset.js';

export interface WorkflowEntry {
  readonly key: string;
  readonly label: string;
  readonly graph: FlowGraph;
}

export const builtinWorkflows: readonly WorkflowEntry[] = [
  { key: 'near', label: 'Near-side players', graph: nearSideFlow },
  { key: 'full', label: 'Full badminton', graph: fullBadmintonFlow },
  { key: 'shuttles', label: 'Shuttle comparison', graph: shuttleComparison },
  { key: 'flight', label: 'Flight laboratory', graph: flightLaboratory },
];

const storagePrefix = 'smartsmash.smartflow.workflow.v1.';

export function matchWorkflow(graph: FlowGraph, saved: readonly WorkflowEntry[]): WorkflowEntry | undefined {
  const content = canonical(graph);
  return [...builtinWorkflows, ...saved].find((entry) => entry.graph === graph || canonical(entry.graph) === content);
}

export function readSavedWorkflows(storage: Storage): WorkflowEntry[] {
  const saved: WorkflowEntry[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(storagePrefix)) continue;
    const json = storage.getItem(key);
    if (!json) continue;
    try {
      const record = JSON.parse(json);
      if (typeof record?.label === 'string' && record.label.trim()) {
        saved.push({ key, label: record.label, graph: readFlowGraph(record.graph) });
      }
    } catch {
      // One damaged local entry should not hide the rest of the library.
    }
  }
  return saved.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

export function rememberWorkflow(storage: Storage, graph: FlowGraph, label: string): WorkflowEntry[] {
  const saved = readSavedWorkflows(storage);
  if (matchWorkflow(graph, saved)) return saved;

  const names = new Set([...builtinWorkflows, ...saved].map((entry) => entry.label.toLowerCase()));
  names.add('custom workflow');
  const base = label.trim() || graph.id;
  let name = base;
  for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = `${base} (${suffix})`;

  // Independent records let two windows add workflows without rewriting each other's entries.
  const key = storagePrefix + crypto.randomUUID();
  storage.setItem(key, JSON.stringify({ label: name, graph }));
  return readSavedWorkflows(storage);
}

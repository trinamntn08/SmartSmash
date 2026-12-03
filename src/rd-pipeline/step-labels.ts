import type { FlowNode } from '../flow';
import { analysisFlowCatalog } from '../analysis/badminton';

const tasks = new Map(analysisFlowCatalog.map(({ contract, title }) => [contract.id, title]));
// Algorithm IDs are unique across the catalog, so one table serves every step.
const algorithms = new Map(analysisFlowCatalog.flatMap(({ algorithms }) => algorithms.map(({ ref, title }) => [ref.id, title] as const)));

/** Names an ID the catalog does not list, such as a step of a graph made for another version. */
function identifierLabel(id: string) {
  const words = id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[.-]/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function taskLabel(id: string) {
  return tasks.get(id) ?? identifierLabel(id);
}

export function algorithmLabel(id: string) {
  return algorithms.get(id) ?? identifierLabel(id);
}

export function stepLabel({ contract, algorithm }: Pick<FlowNode, 'contract' | 'algorithm'>) {
  return `${taskLabel(contract.id)} – ${algorithmLabel(algorithm.id)}`;
}

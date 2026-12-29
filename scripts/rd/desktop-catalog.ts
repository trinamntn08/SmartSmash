import { analysisFlowCatalog } from '../../src/analysis/badminton/stages/index.js';
import { nearSideFlow, fullBadmintonFlow, shuttleComparison, flightLaboratory } from '../../src/analysis/badminton/preset.js';
import { toSandboxGraph } from '../../src/rd-pipeline/sandbox-exchange.js';

/** The native sampler has its own method ID. Never silently change what a saved browser step runs. */
export function desktopCatalog() {
  const pilot = toSandboxGraph(nearSideFlow);
  const initial = 'Court (FFmpeg)' as const;
  const nodes = pilot.nodes.filter(({ id }) => ['recording', 'samples', 'court'].includes(id));
  const edges = pilot.edges.filter(({ to }) => nodes.some(({ id }) => id === to.node));
  const ffmpeg = { id: 'ffmpeg-court-lines', version: 1 };
  return {
    initial,
    catalog: analysisFlowCatalog.map(step => step.contract.id !== 'court.fit' ? step : {
      ...step, algorithms: [...step.algorithms, {
        ref: ffmpeg, title: 'FFmpeg court-line fitting', defaults: {}, parameters: {},
      }],
    }),
    presets: {
      [initial]: {
        ...pilot, id: 'native-court', edges,
        nodes: nodes.map(n => n.id === 'court' ? { ...n, algorithm: ffmpeg } : n),
      },
      'Near side': toSandboxGraph(nearSideFlow),
      'Full badminton': toSandboxGraph(fullBadmintonFlow),
      'Shuttle comparison': toSandboxGraph(shuttleComparison),
      'Flight laboratory': toSandboxGraph(flightLaboratory),
    },
  };
}

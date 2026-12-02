import { createFlowRunner, createNodeFactory, numberSettings, type FlowGraph } from '../../src/flow/index.js';
import {
  automaticReplay, automaticReplayStages, createFlowRunner as runBadminton,
  fullBadmintonFlow, nearSideFlow, validateAnalysisFlow, type AutomaticReplayHost,
} from '../../src/flow/badminton/index.js';

// Run as a standalone ESM consumer after copying only src/flow into a fresh project.
const define = createNodeFactory<{ 'number@1': number }, { source: string; initial: number }>();
const settings = numberSettings();
const read = define({
  id: 'read', version: 1, inputs: {}, output: { port: 'value', schema: 'number@1' },
  algorithms: { default: { version: 1, settings, run: (_inputs, _params, context) => ({ status: 'ok', value: context.initial }) } },
});
const double = define({
  id: 'double', version: 1, inputs: { input: { schema: 'number@1' } }, output: { port: 'value', schema: 'number@1' },
  algorithms: { default: { version: 1, settings, run: ({ input }) => ({ status: 'ok', value: input * 2 }) } },
});
const graph: FlowGraph = {
  id: 'arithmetic', schemaVersion: 1,
  nodes: [read, double].map(({ id, version }) => ({ id, contract: { id, version }, algorithm: { id: 'default', version: 1 }, params: {} })),
  edges: [{ from: { node: 'read', port: 'value' }, to: { node: 'double', port: 'input' } }],
};
const runner = createFlowRunner(new Map([[read.id, read], [double.id, double]]), { source: 'example-21', initial: 21 }, {}, { inspection: true });
const result = await runner.run(graph, () => {});
const output = result.artifacts?.find(({ nodeId }) => nodeId === 'double')?.outcome;
if (result.phase !== 'complete' || output?.status !== 'ok' || output.value !== 42) throw new Error('Custom graph failed.');
runner.dispose();

for (const preset of [nearSideFlow, fullBadmintonFlow]) {
  const errors = validateAnalysisFlow(preset);
  if (errors.length) throw new Error(errors.join('\n'));
}

let fits = 0;
const host: AutomaticReplayHost = {
  source: { sourceSha256: 'a'.repeat(64), trackId: 1, byteLength: 1, framingId: 'test', width: 10, height: 10,
    codec: 'fixture', playbackOffsetUs: 0, timeBase: { numerator: 1, denominator: 1 } },
  frames: [],
  async detectCourt() { fits++; return { status: 'unavailable', reason: 'ambiguous-court' }; },
  async trackPlayers() { throw new Error('Requires a court.'); },
  async analyzeActivePlay() { throw new Error('Requires a court.'); },
};
const stages = automaticReplayStages(host, () => {});
const replay = runBadminton(new Map(stages.map(node => [node.id, node])), host, {});
const analysis = await replay.run(automaticReplay, () => {});
if (fits !== 1 || analysis.phase !== 'complete' || analysis.court?.status !== 'unavailable'
  || analysis.court.reason !== 'ambiguous-court' || analysis.replay?.hasCourt !== false) throw new Error('Badminton replay failed.');
replay.dispose();

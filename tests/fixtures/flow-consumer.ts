import { createFlowRunner, createNodeFactory, numberSettings, type FlowGraph } from '../../src/flow/index.js';

// Run as a standalone ESM consumer with the installed SDK and the app’s public entry point.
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

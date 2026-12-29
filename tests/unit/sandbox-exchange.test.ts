import { expect, test } from 'vitest';
import { builtinWorkflows } from '../../src/analysis/workflows/library';
import { defaultDocument, readWorkspace } from '../../src/rd-pipeline/workspace-document';
import { toSandboxWorkspace } from '../../src/rd-pipeline/sandbox-exchange';

const graph = {
  schemaVersion: 2, id: 'alternate-sampling',
  nodes: [
    { id: 'source', stepType: { id: 'recording.input', version: 1 }, algorithm: { id: 'local-avc', version: 1 }, params: {} },
    { id: 'samples', stepType: { id: 'frames.plan', version: 1 }, algorithm: { id: 'court-and-player-samples', version: 1 },
      params: { periodUs: 300_000 } },
  ],
  edges: [{ from: { node: 'source', port: 'source' }, to: { node: 'samples', port: 'source' } }],
};

test('opens native graphs and workspaces without changing the source or losing supported layout', () => {
  const native = { workspaceVersion: 1, graph, positions: { source: { x: -40, y: 112 }, samples: { x: 512, y: 12 } },
    viewport: { x: 45, y: -7, scale: .8 }, panels: ['viewer', 'graph'], row: 61, column: 47, selection: 'samples' };
  const original = structuredClone(native);
  const workspace = readWorkspace(native);
  expect(workspace.graph).toEqual({ ...graph, schemaVersion: 1,
    nodes: graph.nodes.map(({ stepType, ...step }) => ({ ...step, contract: stepType })) });
  expect(readWorkspace(graph).graph).toEqual(workspace.graph);
  expect(toSandboxWorkspace(workspace)).toEqual(original);
  expect(native).toEqual(original);
});

test.each(builtinWorkflows)('keeps the original $label file and exports a separate version 2 copy', ({ graph }) => {
  const legacy = defaultDocument(graph);
  const original = structuredClone(legacy);
  const native = toSandboxWorkspace(readWorkspace(legacy));
  expect(native.graph.schemaVersion).toBe(2);
  expect(native.graph.nodes[0]).not.toHaveProperty('contract');
  expect(readWorkspace(native)).toEqual(original);
  expect(legacy).toEqual(original);
});

test('explains unavailable operations, connections, components and project files before replacing the workspace', () => {
  expect(() => readWorkspace({ ...graph, nodes: [{ ...graph.nodes[0], algorithm: { id: 'desktop-only', version: 4 } }] }))
    .toThrow('unsupported algorithm desktop-only@4');
  expect(() => readWorkspace({ ...graph, edges: [{ ...graph.edges[0], to: { node: 'samples', port: 'bad' } }] }))
    .toThrow('Incompatible ports source.source → samples.bad');
  expect(() => readWorkspace({ ...graph, components: [{}] })).toThrow(/components/i);
  expect(() => readWorkspace({ projectVersion: 2, graphs: [graph] })).toThrow(/project/i);
});

test('omits only the browser-specific Results panel when exporting the shared layout', () => {
  const legacy = defaultDocument();
  expect(toSandboxWorkspace({ ...legacy, panels: ['results', 'viewer', 'graph'] }).panels).toEqual(['viewer', 'graph']);
  expect(toSandboxWorkspace({ ...legacy, panels: ['results'] }).panels).toEqual(['graph']);
});

test('consumes the legacy Results layout once, preserving workspace metadata across edits', () => {
  const saved = { workspaceVersion: 1, graph, layout: 'results', panels: ['viewer'], hostMetadata: { label: 'Local' } };
  const migrated = readWorkspace(saved);
  expect(migrated.panels).toEqual(['viewer', 'results']);
  const exported = toSandboxWorkspace(migrated);
  expect(exported).not.toHaveProperty('layout');
  expect(exported).toMatchObject({ panels: ['viewer'], hostMetadata: saved.hostMetadata });
  expect(readWorkspace({ ...migrated, panels: ['viewer'] }, 'autosave').panels).toEqual(['viewer']);
  expect(saved.layout).toBe('results');
});

test.each(['autosave', 'file'] as const)('leaves the local revision out of workspaces restored from %s', (source) => {
  const document = { ...defaultDocument(), hostMetadata: { label: 'Local' } };
  const saved = { ...document, autosaveRevision: '0000000000000001.writer' };
  const restored = readWorkspace(saved, source);
  expect(restored).toEqual(document);
  expect(toSandboxWorkspace(restored)).toEqual(toSandboxWorkspace(document));
  expect(saved.autosaveRevision).toBe('0000000000000001.writer');
});

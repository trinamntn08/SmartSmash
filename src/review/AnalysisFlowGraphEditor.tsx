import { memo, useEffect, useRef, useState } from 'react';
import type { FlowGraph, FlowNode, FlowNodeOption, Json, VersionRef } from '../analysis/flow/contracts';
import { fullBadmintonFlow, nearSideFlow } from '../analysis/flow/preset';
import { readFlowGraph } from '../analysis/flow/validate-flow';

const contractLabels: Readonly<Record<string, string>> = {
  'recording.input': 'Recording', 'frames.plan': 'Frame sampling', 'court.fit': 'Court fit',
  'frames.prepare': 'Alignment and cuts', 'player.detect': 'Player detection', 'player.track': 'Player tracking',
  'net.detect': 'Net detection', 'shuttle.detect': 'Shuttle detection', 'shuttle.track': 'Shuttle tracking',
  'audio.transients': 'Audio transients', 'contact.detect': 'Contact detection', 'rally.segment': 'Rally segmentation',
  'replay.output': 'Replay overlays',
};

const fieldLabels: Readonly<Record<string, string>> = {
  cutPeriodUs: 'Cut sample period (µs)', periodUs: 'Frame sample period (µs)',
  shuttlePeriodUs: 'Shuttle sample period (µs)', scoreThreshold: 'Person score threshold', maxResults: 'Maximum person boxes',
};

const algorithmLabels: Readonly<Record<string, string>> = {
  'efficientdet-near-crop': 'Near-side crop', 'efficientdet-full-frame': 'Full frame',
};

const versionKey = ({ id, version }: VersionRef) => `${id}@${version}`;

const identifierLabel = (id: string) => {
  const words = id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[.-]/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const flowNodeLabel = (id: string) => Object.hasOwn(contractLabels, id) ? contractLabels[id] : identifierLabel(id);
export const flowAlgorithmLabel = (id: string) => Object.hasOwn(algorithmLabels, id) ? algorithmLabels[id] : identifierLabel(id);

export function saveFlowJson(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function ParameterInput({ name, value, defaultValue, onChange }: {
  readonly name: string;
  readonly value: Json | undefined;
  readonly defaultValue: Json;
  readonly onChange: (value: Json | undefined) => void;
}) {
  const label = fieldLabels[name] ?? identifierLabel(name);
  if (typeof defaultValue === 'boolean') {
    return <label className="flow-check">
      <input type="checkbox" checked={typeof value === 'boolean' ? value : defaultValue}
        onChange={(event) => onChange(event.target.checked)} />{label}
    </label>;
  }
  if (typeof defaultValue === 'number' || typeof defaultValue === 'string') {
    return <label className="flow-selector">{label}
      <input type={typeof defaultValue === 'number' ? 'number' : 'text'} step="any"
        value={typeof value === 'number' || typeof value === 'string' ? value : ''}
        placeholder={String(defaultValue)} onChange={(event) => {
          const field = event.currentTarget;
          if (typeof defaultValue === 'string') onChange(field.value);
          else if (!field.validity.badInput) onChange(field.value === '' ? undefined : field.valueAsNumber);
        }} />
    </label>;
  }
  return <JsonParameterInput label={label} value={value === undefined ? defaultValue : value} onChange={onChange} />;
}

function JsonParameterInput({ label, value, onChange }: {
  readonly label: string;
  readonly value: Json;
  readonly onChange: (value: Json) => void;
}) {
  const [error, setError] = useState(false);
  return <label className="flow-selector">{label}
    <input key={JSON.stringify(value)} defaultValue={JSON.stringify(value)} aria-invalid={error || undefined}
      onBlur={(event) => {
        try {
          const next = JSON.parse(event.currentTarget.value) as Json;
          setError(false);
          if (JSON.stringify(value) !== JSON.stringify(next)) onChange(next);
        } catch { setError(true); }
      }} />
    {error && <small role="alert">Enter a JSON value.</small>}
  </label>;
}

export const AnalysisFlowGraphEditor = memo(function AnalysisFlowGraphEditor({ graph, catalog, diagnostics, onChange }: {
  readonly graph: FlowGraph;
  readonly catalog: readonly FlowNodeOption[];
  readonly diagnostics: readonly string[];
  readonly onChange: (graph: FlowGraph) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const loadRequest = useRef(0);
  const [addType, setAddType] = useState('');
  const [loadError, setLoadError] = useState('');
  useEffect(() => () => { loadRequest.current++; }, []);
  const options = new Map(catalog.map((option) => [versionKey(option.contract), option]));
  const preset = graph === nearSideFlow ? 'near' : graph === fullBadmintonFlow ? 'full' : 'custom';

  function changeGraph(next: FlowGraph) {
    loadRequest.current++;
    setLoadError('');
    onChange(next);
  }

  async function loadGraph(file: File) {
    const request = ++loadRequest.current;
    setLoadError('');
    try {
      if (file.size > 2_000_000) throw new Error('Choose a graph JSON file under 2 MB.');
      const loaded = readFlowGraph(JSON.parse(await file.text()));
      if (loadRequest.current === request) changeGraph(loaded);
    } catch (error) {
      if (loadRequest.current !== request) return;
      setLoadError(error instanceof SyntaxError ? 'The file does not contain valid JSON.'
        : error instanceof Error ? error.message : 'The graph could not be opened.');
    }
  }

  function addNode() {
    const definition = options.get(addType);
    const algorithm = definition?.algorithms[0];
    if (!definition || !algorithm || graph.nodes.length >= 64) return;
    const baseId = definition.contract.id.replaceAll('.', '-');
    let id = baseId;
    let counter = 2;
    while (graph.nodes.some((node) => node.id === id)) id = `${baseId}-${counter++}`;
    const node: FlowNode = { id, contract: definition.contract, algorithm: algorithm.ref, params: algorithm.defaults };
    changeGraph({ ...graph, nodes: [...graph.nodes, node] });
    setAddType('');
  }

  function replaceNode(index: number, node: FlowNode) {
    changeGraph({ ...graph, nodes: graph.nodes.map((current, position) => position === index ? node : current) });
  }

  function removeNode(index: number, id: string) {
    const nodes = graph.nodes.filter((_node, position) => position !== index);
    const edges = nodes.some((node) => node.id === id) ? graph.edges
      : graph.edges.filter(({ from, to }) => from.node !== id && to.node !== id);
    changeGraph({ ...graph, nodes, edges });
  }

  return <section className="panel flow-controls flow-graph-editor" aria-labelledby="flow-graph-editor-title">
    <div className="flow-graph-toolbar">
      <div>
        <h3 id="flow-graph-editor-title">Flow graph</h3>
        <p>{graph.nodes.length} {graph.nodes.length === 1 ? 'step' : 'steps'} · {graph.edges.length} connections</p>
      </div>
      <label className="flow-selector">Flow preset
        <select value={preset} onChange={(event) => {
          if (event.target.value === 'near') changeGraph(nearSideFlow);
          if (event.target.value === 'full') changeGraph(fullBadmintonFlow);
        }}>
          {preset === 'custom' && <option value="custom">Custom graph</option>}
          <option value="near">Near-side players</option>
          <option value="full">Full badminton</option>
        </select>
      </label>
      <div className="actions">
        <button type="button" onClick={() => saveFlowJson(`${graph.id}.json`, graph)}>Save graph JSON</button>
        <button type="button" onClick={() => fileInput.current?.click()}>Open graph JSON</button>
        <input ref={fileInput} type="file" accept=".json,application/json" aria-label="Graph JSON file" hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void loadGraph(file);
          }} />
      </div>
    </div>
    {loadError && <p className="alert" role="alert">{loadError}</p>}
    {diagnostics.length > 0 && <div role="status" className="alert flow-graph-issues">
      <h4>Graph needs attention</h4>
      <ul>{diagnostics.map((message, index) => <li key={index}>{message}</li>)}</ul>
    </div>}
    <details className="flow-graph-definition">
      <summary>Edit steps and connections</summary>
      <div className="flow-graph-add">
        <label className="flow-selector">Step type
          <select value={addType} onChange={(event) => setAddType(event.target.value)}>
            <option value="">Choose a step</option>
            {catalog.map(({ contract }) => <option key={versionKey(contract)} value={versionKey(contract)}>
              {flowNodeLabel(contract.id)}
            </option>)}
          </select>
        </label>
        <button type="button" onClick={addNode} disabled={!addType || graph.nodes.length >= 64}>Add step</button>
      </div>
      <div className="flow-graph-steps">
        {graph.nodes.map((node, index) => {
          const definition = options.get(versionKey(node.contract));
          const selectedAlgorithm = definition?.algorithms.find(({ ref }) => versionKey(ref) === versionKey(node.algorithm));
          const fields = Object.entries(selectedAlgorithm?.defaults ?? {});
          return <details key={`${node.id}-${index}`} className="flow-graph-node" data-node-id={node.id}>
            <summary>{flowNodeLabel(node.contract.id)} <span>{node.id}</span></summary>
            <div className="flow-graph-node-fields">
              {definition ? <>
                <label className="flow-selector">Algorithm
                  <select value={versionKey(node.algorithm)} onChange={(event) => {
                    const next = definition.algorithms.find(({ ref }) => versionKey(ref) === event.target.value);
                    if (!next) return;
                    const params = Object.fromEntries(Object.entries(next.defaults).map(([key, value]) =>
                      [key, Object.hasOwn(node.params, key) ? node.params[key] : value]));
                    replaceNode(index, { ...node, algorithm: next.ref, params });
                  }}>
                    {!selectedAlgorithm && <option value={versionKey(node.algorithm)}>{versionKey(node.algorithm)} unavailable</option>}
                    {definition.algorithms.map(({ ref }) => <option key={versionKey(ref)} value={versionKey(ref)}>
                      {flowAlgorithmLabel(ref.id)}
                    </option>)}
                  </select>
                </label>
                {fields.map(([name, defaultValue]) => <ParameterInput key={`${versionKey(node.algorithm)}-${name}`} name={name}
                  value={node.params[name]} defaultValue={defaultValue} onChange={(value) => {
                    const params = { ...node.params };
                    if (value === undefined) delete params[name];
                    else params[name] = value;
                    replaceNode(index, { ...node, params });
                  }} />)}
                {Object.entries(definition.inputs).map(([port, specification]) => {
                  const sources = graph.nodes.flatMap((source) => {
                    const output = options.get(versionKey(source.contract))?.output;
                    return source.id !== node.id && output?.schema === specification.schema ? [{ source, output }] : [];
                  });
                  const connected = graph.edges.find(({ to }) => to.node === node.id && to.port === port);
                  const valid = connected && sources.some(({ source, output }) =>
                    source.id === connected.from.node && output.port === connected.from.port);
                  return <label key={port} className="flow-selector">
                    {identifierLabel(port)} input <small>{specification.schema}{specification.optional ? ' · Optional' : ''}</small>
                    <select aria-label={`${identifierLabel(port)} input`} value={valid ? connected.from.node : connected ? '__invalid__' : ''}
                      onChange={(event) => {
                        const selected = sources.find(({ source }) => source.id === event.target.value);
                        const edges = graph.edges.filter(({ to }) => to.node !== node.id || to.port !== port);
                        if (selected) edges.push({ from: { node: selected.source.id, port: selected.output.port },
                          to: { node: node.id, port } });
                        changeGraph({ ...graph, edges });
                      }}>
                      <option value="">Disconnected</option>
                      {connected && !valid && <option value="__invalid__">Unavailable connection</option>}
                      {sources.map(({ source, output }, index) => <option key={`${source.id}-${index}`} value={source.id}>
                        {source.id}.{output.port}
                      </option>)}
                    </select>
                  </label>;
                })}
                <small>Output {definition.output.port} · {definition.output.schema}</small>
              </> : <p>{versionKey(node.contract)} is unavailable.</p>}
              <button type="button" disabled={graph.nodes.length === 1}
                onClick={() => removeNode(index, node.id)}>Remove {node.id}</button>
            </div>
          </details>;
        })}
      </div>
    </details>
  </section>;
});

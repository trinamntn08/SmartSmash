import { useId, useState } from 'react';
import { sameEndpoint, type Endpoint, type FlowGraph, type FlowNode, type Json } from '../flow';
import type { FlowNodeArtifact, FlowNodeOption, FlowParameterOption, FlowRun } from '../analysis/badminton';
import { reportLabels } from './run-labels';
import { algorithmLabel, stepLabel } from './step-labels';
import { definitionOf } from './workspace-document';

function ParameterField({ name, option, value, fallback, onChange }: {
  readonly name: string;
  /** The algorithm's rule for this parameter, when it declares one. */
  readonly option: FlowParameterOption | undefined;
  readonly value: Json;
  readonly fallback: Json;
  readonly onChange: (value: Json) => void;
}) {
  const label = option?.label ?? name;
  const numeric = typeof fallback === 'number';
  const messageId = useId();
  const [invalid, setInvalid] = useState(false);
  function commit(entry: string) {
    if (typeof fallback === 'string') { onChange(entry); return; }
    let next: Json;
    if (numeric) {
      // A number field reports text it cannot read as an empty value.
      next = entry.trim() === '' ? Number.NaN : Number(entry);
      if (!Number.isFinite(next)) { setInvalid(true); return; }
    } else {
      try { next = JSON.parse(entry) as Json; }
      catch { setInvalid(true); return; }
    }
    setInvalid(false);
    onChange(next);
  }
  return <div className="pipeline-field">
    <label className="pipeline-field">{label}
      {typeof fallback === 'boolean' ? <input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
        : <input defaultValue={typeof value === 'string' || typeof value === 'number' ? value : JSON.stringify(value)}
          type={numeric ? 'number' : 'text'} step="any" min={numeric ? option?.min : undefined} max={numeric ? option?.max : undefined}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? messageId : undefined}
          onBlur={(event) => commit(event.currentTarget.value)} onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
          }} />}
    </label>
    {invalid && <small id={messageId} role="alert">{numeric ? 'Enter a number.' : 'Enter a JSON value.'}</small>}
  </div>;
}

function preview(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    if (depth >= 2) return `${value.length} entries`;
    return [...value.slice(0, 3).map((item) => preview(item, depth + 1)), ...(value.length > 3 ? [`${value.length - 3} more`] : [])];
  }
  if (depth >= 3) return '…';
  return Object.fromEntries(Object.entries(value).slice(0, 14).map(([key, item]) => [key, preview(item, depth + 1)]));
}

function ArtifactDetails({ artifact, awaiting }: { readonly artifact?: FlowNodeArtifact; readonly awaiting: boolean }) {
  if (!artifact) return <span className="pipeline-evidence-note">{awaiting ? 'Pending' : 'Run to inspect evidence'}</span>;
  const { outcome } = artifact;
  if (outcome.status !== 'ok') return <span className="pipeline-evidence-note">{outcome.reason}</span>;
  const summary = Array.isArray(outcome.value)
    ? `${outcome.value.length} ${outcome.value.length === 1 ? 'entry' : 'entries'}` : 'Inspect value';
  return <details className="pipeline-artifact"><summary>{summary}</summary>
    <pre>{JSON.stringify(preview(outcome.value), null, 2)}</pre></details>;
}

export function StepInspector({ graph, catalog, selected, run, fieldRevision, onEdit, onRemove, onConnect, onDisconnect }: {
  readonly graph: FlowGraph;
  readonly catalog: readonly FlowNodeOption[];
  readonly selected: string | null;
  readonly run: FlowRun | null;
  /** Resets field drafts when another document or history entry opens, preserving focus in the rest of the inspector. */
  readonly fieldRevision: number;
  readonly onEdit: (node: FlowNode) => void;
  readonly onRemove: (id: string) => void;
  readonly onConnect: (from: Endpoint, to: Endpoint) => void;
  readonly onDisconnect: (target: Endpoint) => void;
}) {
  const node = graph.nodes.find(({ id }) => id === selected);
  if (!node) return <p className="pipeline-empty">Select a step on the canvas or in the timeline to inspect it.</p>;
  const definition = definitionOf(catalog, graph, node.id);
  const versionKey = (ref: { readonly id: string; readonly version: number }) => `${ref.id}@${ref.version}`;
  const algorithm = definition?.algorithms.find(({ ref }) => versionKey(ref) === versionKey(node.algorithm));
  const report = run?.nodes.find(({ id }) => id === node.id);
  const artifact = (endpoint: Endpoint) => run?.artifacts?.find(({ nodeId, port }) => endpoint.node === nodeId && endpoint.port === port);
  const awaiting = run?.phase === 'running';
  return <div className="pipeline-inspector">
    <div className="pipeline-step-heading">
      <div><h3>{stepLabel(node)}</h3><span className="pipeline-node-id">{node.id}</span></div>
      {report && <span className="pipeline-state" data-status={report.status}>
        {reportLabels[report.status]}{report.done !== undefined && ` · ${report.done}${report.total ? `/${report.total}` : ''}`}
      </span>}
    </div>
    {report?.reason && <p className="pipeline-evidence-note">{report.reason}</p>}
    {definition ? <>
      <label className="pipeline-field">Algorithm<select value={versionKey(node.algorithm)} onChange={(event) => {
        const next = definition.algorithms.find(({ ref }) => versionKey(ref) === event.target.value);
        if (!next) return;
        const params = Object.fromEntries(Object.entries(next.defaults).map(([key, value]) => [key, Object.hasOwn(node.params, key) ? node.params[key] : value]));
        onEdit({ ...node, algorithm: next.ref, params });
      }}>
        {!algorithm && <option value={versionKey(node.algorithm)}>{versionKey(node.algorithm)} unavailable</option>}
        {definition.algorithms.map(({ ref }) => <option key={versionKey(ref)} value={versionKey(ref)}>{algorithmLabel(ref.id)}</option>)}
      </select></label>
      {Object.entries(algorithm?.defaults ?? {}).map(([name, fallback]) => {
        const value = Object.hasOwn(node.params, name) ? node.params[name] : fallback;
        const current = JSON.stringify(value);
        return <ParameterField key={`${fieldRevision}:${node.id}:${node.algorithm.id}:${name}:${current}`}
          name={name} option={algorithm?.parameters[name]} fallback={fallback} value={value}
          onChange={(next) => {
            if (JSON.stringify(next) !== current) onEdit({ ...node, params: { ...node.params, [name]: next } });
          }} />;
      })}
      {Object.keys(definition.inputs).length > 0 && <div className="pipeline-port-list">
        <h4>Inputs</h4>
        {Object.entries(definition.inputs).map(([port, specification]) => {
          const target = { node: node.id, port };
          const connected = graph.edges.find((edge) => sameEndpoint(edge.to, target))?.from;
          const sources = graph.nodes.flatMap((source) => {
            const output = definitionOf(catalog, graph, source.id)?.output;
            return output?.schema === specification.schema && source.id !== node.id
              ? [{ endpoint: { node: source.id, port: output.port }, label: stepLabel(source) }] : [];
          });
          const valid = connected && sources.some(({ endpoint }) => sameEndpoint(connected, endpoint));
          return <div className="pipeline-inspector-port" key={port}>
            <label className="pipeline-field"><span>{port} <small>{specification.schema}{specification.optional ? ' · optional' : ''}</small></span>
              <select aria-label={`${port} input`} value={valid ? connected.node : connected ? '__invalid__' : ''} onChange={(event) => {
                if (!event.target.value) onDisconnect(target);
                const source = sources.find(({ endpoint }) => endpoint.node === event.target.value);
                if (source) onConnect(source.endpoint, target);
              }}>
                <option value="">Disconnected</option>
                {connected && !valid && <option value="__invalid__">Unavailable connection</option>}
                {sources.map(({ endpoint, label }, index) => <option key={`${endpoint.node}-${index}`} value={endpoint.node}>
                  {label} ({endpoint.node}.{endpoint.port})
                </option>)}
              </select>
            </label>
            {connected && <ArtifactDetails artifact={artifact(connected)} awaiting={awaiting} />}
          </div>;
        })}
      </div>}
      <div className="pipeline-port-list">
        <h4>Output</h4><p>{definition.output.port} <small>{definition.output.schema}</small></p>
        <ArtifactDetails artifact={artifact({ node: node.id, port: definition.output.port })} awaiting={awaiting} />
      </div>
    </> : <p className="pipeline-evidence-note">This step version is unavailable.</p>}
    <button className="pipeline-remove" type="button" disabled={graph.nodes.length <= 1} onClick={() => onRemove(node.id)}>Remove step</button>
  </div>;
}

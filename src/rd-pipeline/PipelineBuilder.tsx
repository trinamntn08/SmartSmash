import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { createAnalysisFlow } from '../analysis/flow/browser';
import { readFlowGraph, type Endpoint, type FlowGraph, type FlowNode } from '../flow';
import { analysisFlowCatalog as catalog, validateAnalysisFlow, type FlowRun } from '../analysis/badminton';
import { builtinWorkflows, matchWorkflow, readSavedWorkflows, rememberWorkflow, type WorkflowEntry } from '../analysis/workflows/library';
import type { PresentationReviewMedia } from '../media/contracts';
import { saveFlowJson } from '../review/AnalysisFlowGraphEditor';
import { useRecordingImport } from '../review/useRecordingImport';
import { ToolbarMenu } from './ToolbarMenu';
import { WorkflowMenu } from './WorkflowMenu';
import { ExecutionGantt } from './ExecutionGantt';
import { PipelineCanvas } from './PipelineCanvas';
import { PipelineViewer } from './PipelineViewer';
import { StepInspector } from './StepInspector';
import { stepLabel } from './step-labels';
import { useRememberedWorkspace } from './useRememberedWorkspace';
import { connectionIssue, defaultDocument, displays, readWorkspace, sameEndpoint } from './workspace-document';
import type { Display, GraphLayout, Position, WorkspaceDocument } from './workspace-document';

type Session = { readonly media: PresentationReviewMedia; readonly flow: ReturnType<typeof createAnalysisFlow> };
type History = { past: GraphLayout[]; future: GraphLayout[] };
const panelSlots = ['graph-slot', 'viewer-slot', 'gantt-slot', 'inspector-slot', 'side-slot'];
const panelTypes = Object.keys(displays) as Display[];
function restoreWorkflows(): { saved: WorkflowEntry[]; issue: string } {
  try { return { saved: readSavedWorkflows(window.localStorage), issue: '' }; }
  catch { return { saved: [], issue: 'SmartFlow could not read your saved workflows.' }; }
}
const stepChoices = catalog.flatMap(({ contract, algorithms }) => algorithms.map(({ ref, defaults }) => ({
  key: `${contract.id}@${contract.version}/${ref.id}@${ref.version}`,
  label: stepLabel({ contract, algorithm: ref }), contract, algorithm: ref, params: defaults,
})));

export function PipelineBuilder() {
  const { workspace, setWorkspace, storageIssue } = useRememberedWorkspace();
  const [library, setLibrary] = useState(restoreWorkflows);
  const history = useRef<History>({ past: [], future: [] });
  const [session, setSession] = useState<Session | null>(null);
  const [viewerKey, setViewerKey] = useState(0);
  const [resultsHost, setResultsHost] = useState<HTMLDivElement | null>(null);
  const [run, setRun] = useState<FlowRun | null>(null);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [message, setMessage] = useState('');
  const [fileError, setFileError] = useState('');
  const [runError, setRunError] = useState('');
  const [addType, setAddType] = useState('');
  const request = useRef<object | null>(null);
  const workspaceRequest = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const workspaceInput = useRef<HTMLInputElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const recording = useRecordingImport();
  const media = recording.media?.timeline === 'presentation' ? recording.media : null;

  useLayoutEffect(() => {
    if (!media) { setSession(null); return; }
    const flow = createAnalysisFlow(media, { inspection: true });
    setSession({ media, flow });
    return () => { request.current = null; flow.dispose(); };
  }, [media]);

  const active = session?.media === media ? session.flow : null;
  const { graph, positions, selection } = workspace;
  const closedPanels = panelTypes.filter((id) => !workspace.panels.includes(id));
  const replay = graph.nodes.find(({ contract, id }) => contract.id === 'replay.output' && id === selection)
    ?? graph.nodes.find(({ contract }) => contract.id === 'replay.output');
  const activeWorkflow = useMemo(() => matchWorkflow(graph, library.saved), [graph, library.saved]);
  const diagnostics = useMemo(() => validateAnalysisFlow(graph), [graph]);

  function invalidateRun() {
    request.current = null;
    active?.cancel();
    setRun(null);
    setRunError('');
    setRunning(false);
    setCancelling(false);
  }

  function select(selection: string | null) { setWorkspace((previous) => ({ ...previous, selection })); }

  function applyLayout(layout: GraphLayout, selected = selection) {
    if (layout.graph !== graph) invalidateRun();
    setMessage('');
    setWorkspace((previous) => ({ ...previous, ...layout,
      selection: layout.graph.nodes.some(({ id }) => id === selected) ? selected : layout.graph.nodes[0]?.id ?? null }));
  }

  function edit(layout: GraphLayout, selected = selection) {
    history.current.past.push({ graph, positions });
    if (history.current.past.length > 100) history.current.past.shift();
    history.current.future = [];
    applyLayout(layout, selected);
  }

  function undo(redo = false) {
    const { past, future } = history.current;
    const snapshot = (redo ? future : past).pop();
    if (!snapshot) return;
    (redo ? past : future).push({ graph, positions });
    applyLayout(snapshot);
  }

  function keyboard(event: KeyboardEvent) {
    if (!event.ctrlKey || event.altKey || !(event.target instanceof HTMLElement)
      || event.target.closest('input, textarea, select, [contenteditable=true]')) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    undo(key === 'y' || event.shiftKey);
  }

  function loadWorkspace(next: WorkspaceDocument, keepPanels = false) {
    workspaceRequest.current++;
    history.current = { past: [], future: [] };
    invalidateRun();
    setFileError('');
    setMessage('');
    setWorkspace((previous) => keepPanels
      ? { ...next, panels: previous.panels, column: previous.column, row: previous.row } : next);
  }

  function saveWorkflow(next: FlowGraph, label: string) {
    try {
      const saved = rememberWorkflow(window.localStorage, next, label);
      setLibrary({ saved, issue: '' });
      return matchWorkflow(next, saved)?.label ?? label;
    } catch {
      setLibrary((previous) => ({ ...previous, issue: 'SmartFlow could not save this workflow in the local library.' }));
      return label;
    }
  }

  function exportWorkflow(label: string) {
    const name = saveWorkflow(graph, label);
    const filename = builtinWorkflows.some(({ key }) => key === activeWorkflow?.key) ? graph.id : name;
    saveFlowJson(`${filename}.json`, graph);
  }

  function selectWorkflow(selected: WorkflowEntry) {
    if (selected.key !== activeWorkflow?.key) loadWorkspace(defaultDocument(selected.graph), true);
    else workspaceRequest.current++;
  }

  async function openDocument(file: File, kind: 'workspace' | 'graph') {
    const token = ++workspaceRequest.current;
    setFileError('');
    try {
      if (file.size > 2_000_000) throw new Error('Choose a JSON file under 2 MB.');
      const input: unknown = JSON.parse(await file.text());
      if (token !== workspaceRequest.current) return;
      if (kind === 'workspace') {
        loadWorkspace(readWorkspace(input));
      } else {
        const imported = readFlowGraph(input);
        const known = matchWorkflow(imported, library.saved);
        saveWorkflow(imported, file.name.replace(/\.json$/i, '') || imported.id);
        loadWorkspace(defaultDocument(known?.graph ?? imported), true);
      }
    } catch (error) {
      if (token === workspaceRequest.current) setFileError(error instanceof SyntaxError ? 'The file does not contain valid JSON.'
        : error instanceof Error ? error.message : 'The file could not be opened.');
    }
  }

  function changeGraph(next: FlowGraph) { edit({ graph: next, positions }); }

  function addNode(type: string, position?: Position) {
    const choice = stepChoices.find(({ key }) => key === type);
    if (!choice || graph.nodes.length >= 64) return;
    const baseId = choice.contract.id.replaceAll('.', '-');
    let id = baseId;
    let counter = 2;
    while (graph.nodes.some((node) => node.id === id)) id = `${baseId}-${counter++}`;
    const node: FlowNode = { id, contract: choice.contract, algorithm: choice.algorithm, params: choice.params };
    if (!position) {
      const origin = selection && Object.hasOwn(positions, selection) ? positions[selection] : { x: 16, y: 20 };
      let y = origin.y + 156;
      while (Object.values(positions).some((other) => Math.abs(other.x - origin.x) < 198 && Math.abs(other.y - y) < 140)) y += 156;
      position = { x: origin.x, y };
    }
    edit({ graph: { ...graph, nodes: [...graph.nodes, node] }, positions: { ...positions, [id]: position } }, id);
  }

  function removeNode(id: string) {
    const nodes = graph.nodes.filter((node) => node.id !== id);
    if (!nodes.length) return;
    const nextPositions = { ...positions };
    delete nextPositions[id];
    edit({ graph: { ...graph, nodes, edges: graph.edges.filter(({ from, to }) => from.node !== id && to.node !== id) }, positions: nextPositions });
  }

  function connect(from: Endpoint, to: Endpoint, previous?: Endpoint) {
    const existing = graph.edges.find((edge) => sameEndpoint(edge.to, to));
    if (existing && sameEndpoint(existing.from, from) && (!previous || sameEndpoint(previous, to))) { setMessage(''); return; }
    const issue = connectionIssue(graph, catalog, from, to);
    if (issue) { setMessage(issue); return; }
    const edges = graph.edges.filter((edge) => !sameEndpoint(edge.to, to) && !(previous && sameEndpoint(edge.to, previous)));
    if (edges.length >= 256) { setMessage('A graph supports up to 256 connections.'); return; }
    edit({ graph: { ...graph, edges: [...edges, { from, to }] }, positions }, to.node);
  }

  async function runAnalysis() {
    if (!active || diagnostics.length || request.current) return;
    const token = {};
    request.current = token;
    setRunning(true);
    setRun(null);
    setRunError('');
    setMessage('');
    const publish = (next: FlowRun) => { if (request.current === token) setRun(next); };
    try { publish(await active.run(graph, publish)); }
    catch (error) {
      if (request.current === token) setRunError(error instanceof Error ? error.message : 'Analysis could not finish.');
    } finally {
      if (request.current === token) { request.current = null; setRunning(false); setCancelling(false); }
    }
  }

  function changePanel(slot: number, choice: string) {
    const added = closedPanels.find((id) => choice === `add:${id}`);
    if (added) {
      setWorkspace((previous) => previous.panels.includes(added) ? previous : { ...previous, panels: [...previous.panels, added] });
      return;
    }
    const panel = panelTypes.find((id) => id === choice);
    if (!panel) return;
    setWorkspace((previous) => {
      const panels = [...previous.panels];
      const other = panels.indexOf(panel);
      if (other !== -1) panels[other] = panels[slot];
      panels[slot] = panel;
      return { ...previous, panels };
    });
  }

  function resize(split: 'column' | 'row', size: number) {
    const [min, max] = split === 'column' ? [27, 73] : [30, 75];
    setWorkspace((previous) => ({ ...previous, [split]: Math.max(min, Math.min(max, size)) }));
  }

  function separator(split: 'column' | 'row') {
    const vertical = split === 'column';
    return <div role="separator" tabIndex={0} className={`pipeline-divider pipeline-divider-${split}`}
      aria-orientation={vertical ? 'vertical' : 'horizontal'} aria-label={vertical ? 'Resize columns' : 'Resize rows'}
      aria-valuenow={Math.round(workspace[split])} aria-valuemin={vertical ? 27 : 30} aria-valuemax={vertical ? 73 : 75}
      onPointerDown={(event) => { if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const bounds = dock.current!.getBoundingClientRect();
        const side = dock.current!.querySelector('[data-slot="4"]')?.getBoundingClientRect();
        const adjustableWidth = side ? side.left - bounds.left : bounds.width;
        resize(split, vertical ? 100 * (event.clientX - bounds.left) / adjustableWidth : 100 * (event.clientY - bounds.top) / bounds.height);
      }} onKeyDown={(event) => {
        const change = event.key === (vertical ? 'ArrowLeft' : 'ArrowUp') ? -3 : event.key === (vertical ? 'ArrowRight' : 'ArrowDown') ? 3 : 0;
        if (change) { event.preventDefault(); resize(split, workspace[split] + change); }
      }} />;
  }

  const panels: Record<Display, ReactNode> = {
    graph: <>
      <div className="pipeline-graph-toolbar">
        <label className="sr-only" htmlFor="pipeline-step-type">Step type</label>
        <select id="pipeline-step-type" value={addType} onChange={(event) => setAddType(event.target.value)}>
          <option value="">Choose a step</option>
          {stepChoices.map((choice) => <option key={choice.key} value={choice.key}>{choice.label}</option>)}
        </select>
        <button type="button" disabled={!addType || graph.nodes.length >= 64} onClick={() => addNode(addType)}>Add node</button>
        <div className="pipeline-edit-history">
          <button type="button" disabled={!history.current.past.length} onClick={() => undo()} title="Ctrl+Z">Undo</button>
          <button type="button" disabled={!history.current.future.length} onClick={() => undo(true)} title="Ctrl+Y">Redo</button>
        </div>
      </div>
      <PipelineCanvas graph={graph} catalog={catalog} positions={positions} viewport={workspace.viewport} selected={selection} reports={run?.nodes ?? []}
        stepChoices={stepChoices} onAdd={addNode} onRemove={removeNode}
        onSelect={select} onViewport={(viewport) => setWorkspace((previous) => ({ ...previous, viewport }))}
        onConnect={connect} onMessage={setMessage} onMove={(id, position) => edit({ graph, positions: { ...positions, [id]: position } }, id)} />
      {message && <p className="pipeline-canvas-message" role="status">{message}</p>}
    </>,
    viewer: media ? <PipelineViewer key={viewerKey} media={media} run={run} selected={selection}
      visible={workspace.panels.includes('viewer')} resultsHost={resultsHost} resultNode={replay?.id ?? selection} /> : <div className="pipeline-media-empty">
      <span className="brand-mark" aria-hidden="true" />
      <h3>Open a badminton recording</h3>
      <p>Choose an H.264 MP4 to inspect the source frames and run your pipeline.</p>
      <button type="button" className="primary" disabled={Boolean(recording.loading)} onClick={() => fileInput.current?.click()}>Choose recording</button>
    </div>,
    gantt: <ExecutionGantt key={run?.id} run={run} selected={selection} onSelect={select} />,
    results: <div ref={setResultsHost} className="pipeline-player-results">{!media && <p>Open a recording to see player results.</p>}</div>,
    inspector: <StepInspector graph={graph} catalog={catalog} selected={selection} run={run} onRemove={removeNode}
      onEdit={(node) => changeGraph({ ...graph, nodes: graph.nodes.map((current) => current.id === node.id ? node : current) })}
      onConnect={connect} onDisconnect={(to) => changeGraph({ ...graph, edges: graph.edges.filter((edge) => !sameEndpoint(edge.to, to)) })} />,
  };
  const status = cancelling ? 'Cancelling analysis…' : running ? 'Analysis running…'
    : run?.phase === 'complete' ? 'Analysis complete.' : run?.phase === 'cancelled' ? 'Analysis cancelled.'
      : run?.phase === 'failed' || runError ? 'Analysis could not finish.'
        : media ? 'Ready to analyze.' : 'No recording open.';

  return <main className="pipeline-app" onKeyDown={keyboard}>
    <header className="pipeline-header">
      <div className="pipeline-identity"><span className="brand-mark" aria-hidden="true" /><div><small>SmartSmash R&amp;D</small><h1>SmartFlow</h1></div></div>
      <ToolbarMenu label="File" groups={[
        { commands: [{ label: 'Open recording…', disabled: Boolean(recording.loading), action: () => fileInput.current?.click() }] },
        { commands: [
          { label: 'Open workspace…', action: () => workspaceInput.current?.click() },
          { label: 'Save workspace', action: () => saveFlowJson(`${graph.id}.workspace.json`, workspace) },
        ] },
        { commands: [{ label: 'Export diagnostics', disabled: !run || running, action: () => run && saveFlowJson(`${graph.id}.run.json`, run) }] },
      ]} />
      <input ref={fileInput} type="file" accept="video/mp4,.mp4" aria-label="Local MP4" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        invalidateRun();
        void recording.openRecording({ kind: 'local', recording: file, manifest: null }, () => setViewerKey((key) => key + 1));
      }} />
      <input ref={workspaceInput} type="file" accept="application/json,.json" aria-label="Workspace JSON" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void openDocument(file, 'workspace');
      }} />
      <WorkflowMenu graph={graph} active={activeWorkflow} saved={library.saved} onSelect={selectWorkflow}
        onImport={(file) => void openDocument(file, 'graph')} onExport={exportWorkflow} />
      <button type="button" className={running ? 'pipeline-run-action' : 'pipeline-run-action primary'}
        disabled={running ? cancelling : !active || diagnostics.length > 0 || Boolean(recording.loading)} onClick={() => {
          if (running) { setCancelling(true); active?.cancel(); }
          else void runAnalysis();
        }}>{cancelling ? 'Cancelling…' : running ? 'Cancel analysis' : 'Run analysis'}</button>
      <div className="pipeline-run-status" role="status">
        <span>{recording.loading ? 'Checking recording…' : status}</span>
        {media && <span className="pipeline-recording-name" title={media.label}>{media.label}</span>}
      </div>
    </header>
    {(recording.importIssue || fileError || runError || storageIssue) && <p className="pipeline-banner" role="alert">{recording.importIssue?.message ?? (fileError || runError || storageIssue)}</p>}
    {library.issue && <p className="pipeline-banner" role="alert">{library.issue}</p>}
    {(diagnostics.length > 0 || Boolean(run?.diagnostics?.length)) && <details className="pipeline-banner" open>
      <summary>Graph needs attention</summary>
      <ul>{[...new Set([...diagnostics, ...(run?.diagnostics ?? [])])].map((issue) => <li key={issue}>{issue}</li>)}</ul>
    </details>}
    <div ref={dock} className="pipeline-dock" data-count={workspace.panels.length} style={{ '--columns': `${workspace.column}fr`, '--other-column': `${100 - workspace.column}fr`,
      '--rows': `${workspace.row}fr`, '--other-row': `${100 - workspace.row}fr` } as CSSProperties}>
      {panelTypes.map((id) => {
        const slot = workspace.panels.indexOf(id);
        // Keep the frame session mounted when its pane is closed. Results still uses its displayed frame.
        if (slot < 0 && id !== 'viewer') return null;
        const title = displays[id];
        return <section key={id} hidden={slot < 0} data-slot={slot} className={`pipeline-panel pipeline-${id}-panel`}
          style={{ gridArea: panelSlots[slot], order: slot }} aria-label={title}>
          <header className="pipeline-panel-header">
            <h2>{title}</h2>
            <select aria-label={`${title} display`} value={id} onChange={(event) => changePanel(slot, event.currentTarget.value)}>
              <optgroup label="Show in this panel">
                {Object.entries(displays).map(([name, label]) => <option key={name} value={name}>{label}</option>)}
              </optgroup>
              {closedPanels.length > 0 && <optgroup label="Open alongside">
                {closedPanels.map((panel) => <option key={panel} value={`add:${panel}`}>Add {displays[panel]} panel</option>)}
              </optgroup>}
            </select>
            <button type="button" className="pipeline-close-panel" title={`Close ${title} panel`} aria-label={`Close ${title} panel`}
              disabled={workspace.panels.length === 1} onClick={() => setWorkspace((previous) => ({
                ...previous, panels: previous.panels.filter((panel) => panel !== id),
              }))}>×</button>
          </header>
          <div className="pipeline-panel-content">{panels[id]}</div>
        </section>;
      })}
      {workspace.panels.length > 1 && separator('column')}{workspace.panels.length > 2 && separator('row')}
    </div>
  </main>;
}

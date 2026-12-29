import { useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { cardHeight, freeSpot, placeNode } from '@smartflow/sdk/workspace';
import { addFlowNode, connectFlowInput, disconnectFlowInput, flowLimits, removeFlowNode, replaceFlowNode,
  type Endpoint, type FlowGraph } from '../flow';
import { analysisConnectionIssue, analysisFlowCatalog as catalog, validateAnalysisFlow } from '../analysis/badminton';
import { builtinWorkflows, matchWorkflow, readSavedWorkflows, rememberWorkflow, type WorkflowEntry } from '../analysis/workflows/library';
import { saveFlowJson } from '../review/save-json';
import { useRecordingImport } from '../review/useRecordingImport';
import { ToolbarMenu } from './ToolbarMenu';
import { WorkflowMenu } from './WorkflowMenu';
import { DockLayout } from './DockLayout';
import { ExecutionGantt } from './ExecutionGantt';
import { PipelineCanvas } from './PipelineCanvas';
import { PipelineViewer } from './PipelineViewer';
import { StepInspector } from './StepInspector';
import { stepLabel } from './step-labels';
import { useFlowRun } from './useFlowRun';
import { useRememberedWorkspace } from './useRememberedWorkspace';
import { defaultDocument, definitionOf, readWorkspace } from './workspace-document';
import { isSandboxWorkspace, readWorkflowFile, toSandboxGraph, toSandboxWorkspace } from './sandbox-exchange';
import type { Display, GraphLayout, Position, WorkspaceDocument } from './workspace-document';

function restoreWorkflows(): { saved: WorkflowEntry[]; issue: string } {
  try { return { saved: readSavedWorkflows(window.localStorage), issue: '' }; }
  catch { return { saved: [], issue: 'SmartFlow could not read your saved workflows.' }; }
}
const stepChoices = catalog.flatMap(({ contract, algorithms, inputs }) => algorithms.map(({ ref, defaults }) => ({
  key: `${contract.id}@${contract.version}/${ref.id}@${ref.version}`,
  label: stepLabel({ contract, algorithm: ref }), contract, algorithm: ref, params: defaults, inputs,
})));

export function SmartFlowEditor() {
  const { history, change, storageIssue } = useRememberedWorkspace();
  const { workspace, past, future } = history;
  const [library, setLibrary] = useState(restoreWorkflows);
  const [fieldRevision, setFieldRevision] = useState(0);
  const [viewerKey, setViewerKey] = useState(0);
  const [resultsHost, setResultsHost] = useState<HTMLDivElement | null>(null);
  const [message, setMessage] = useState('');
  const [fileError, setFileError] = useState('');
  const [addType, setAddType] = useState('');
  const workspaceRequest = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const workspaceInput = useRef<HTMLInputElement>(null);
  const recording = useRecordingImport();
  const media = recording.media?.timeline === 'presentation' ? recording.media : null;
  const analysis = useFlowRun(media);
  const { run, running, cancelling, runError } = analysis;

  const { graph, positions, selection } = workspace;
  const replay = graph.nodes.find(({ contract, id }) => contract.id === 'replay.output' && id === selection)
    ?? graph.nodes.find(({ contract }) => contract.id === 'replay.output');
  const activeWorkflow = useMemo(() => matchWorkflow(graph, library.saved), [graph, library.saved]);
  const diagnostics = useMemo(() => validateAnalysisFlow(graph), [graph]);

  function updateWorkspace(update: (workspace: WorkspaceDocument) => WorkspaceDocument) { change({ type: 'update', update }); }

  function select(selection: string | null) {
    updateWorkspace((previous) => previous.selection === selection ? previous : { ...previous, selection });
  }

  function edit(layout: GraphLayout, selected = selection) {
    if (layout.graph !== graph) analysis.invalidate();
    setMessage('');
    change({ type: 'edit', layout, selection: selected });
  }

  function undo(redo = false) {
    const snapshot = (redo ? future : past).at(-1);
    if (!snapshot) return;
    if (snapshot.graph !== graph) {
      analysis.invalidate();
      setFieldRevision((revision) => revision + 1);
    }
    setMessage('');
    change({ type: redo ? 'redo' : 'undo' });
  }

  function keyboard(event: KeyboardEvent) {
    // Text fields keep their own undo. A dropdown has none, so the shortcut also works while one has focus.
    if (!event.ctrlKey || event.altKey || !(event.target instanceof HTMLElement)
      || event.target.closest('input, textarea, [contenteditable=true]')) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    undo(key === 'y' || event.shiftKey);
  }

  function loadWorkspace(next: WorkspaceDocument, keepPanels = false) {
    workspaceRequest.current++;
    analysis.invalidate();
    setFileError('');
    setMessage('');
    setFieldRevision((revision) => revision + 1);
    // The replaced graph stays in undo history, so a workflow or an opened file never discards an edited graph.
    change({ type: 'load', workspace: next, keepPanels });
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
      if (kind === 'workspace' || isSandboxWorkspace(input)) {
        const next = readWorkspace(input);
        if (kind === 'graph') saveWorkflow(next.graph, file.name.replace(/\.json$/i, '') || next.graph.id);
        loadWorkspace(next);
      } else {
        const imported = readWorkflowFile(input);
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
    if (!choice) return;
    const { contract, algorithm, params } = choice;
    const added = addFlowNode(graph, { contract, algorithm, params });
    if (!added) return;
    if (!position) {
      const origin = selection && Object.hasOwn(positions, selection) ? positions[selection] : placeNode(0);
      const cards = graph.nodes.map(({ id }, index) => ({
        ...(Object.hasOwn(positions, id) ? positions[id] : placeNode(index)),
        height: cardHeight(Object.keys(definitionOf(catalog, graph, id)?.inputs ?? {}).length),
      }));
      position = freeSpot(cards, origin, cardHeight(Object.keys(choice.inputs).length));
    }
    const { id } = added.node;
    edit({ graph: added.graph, positions: { ...positions, [id]: position } }, id);
  }

  function removeNode(id: string) {
    const next = removeFlowNode(graph, id);
    if (next === graph) return;
    const nextPositions = { ...positions };
    delete nextPositions[id];
    edit({ graph: next, positions: nextPositions });
  }

  function connect(from: Endpoint, to: Endpoint, previous?: Endpoint) {
    const next = connectFlowInput(graph, from, to, analysisConnectionIssue, previous);
    if (next.graph === graph) setMessage(next.issue ?? '');
    else edit({ graph: next.graph, positions }, to.node);
  }

  function runAnalysis() {
    if (!diagnostics.length && analysis.start(graph)) setMessage('');
  }

  const contents: Record<Display, ReactNode> = {
    graph: <>
      <div className="pipeline-graph-toolbar">
        <label className="sr-only" htmlFor="pipeline-step-type">Step type</label>
        <select id="pipeline-step-type" value={addType} onChange={(event) => setAddType(event.target.value)}>
          <option value="">Choose a step</option>
          {stepChoices.map((choice) => <option key={choice.key} value={choice.key}>{choice.label}</option>)}
        </select>
        <button type="button" disabled={!addType || graph.nodes.length >= flowLimits.nodes} onClick={() => addNode(addType)}>Add step</button>
        <div className="pipeline-edit-history">
          <button type="button" disabled={!past.length} onClick={() => undo()} title="Ctrl+Z">Undo</button>
          <button type="button" disabled={!future.length} onClick={() => undo(true)} title="Ctrl+Y">Redo</button>
        </div>
      </div>
      <PipelineCanvas graph={graph} catalog={catalog} positions={positions} viewport={workspace.viewport} selected={selection} reports={run?.nodes ?? []}
        stepChoices={stepChoices} onAdd={addNode} onRemove={removeNode}
        onSelect={select} onViewport={(view) => updateWorkspace((previous) => ({ ...previous, viewport: { ...previous.viewport, ...view } }))}
        onConnect={connect} onMessage={setMessage}
        onMove={(id, point) => edit({ graph, positions: { ...positions, [id]: { ...positions[id], ...point } } }, id)} />
      {message && <p className="pipeline-canvas-message" role="status">{message}</p>}
    </>,
    viewer: media ? <PipelineViewer key={viewerKey} media={media} run={run} selected={selection}
      openResults={() => updateWorkspace(previous => previous.panels.includes('results')
        ? previous : { ...previous, panels: [...previous.panels, 'results'] })}
      visible={workspace.panels.includes('viewer')} resultsHost={resultsHost} resultNode={replay?.id ?? selection} /> : <div className="pipeline-media-empty">
      <span className="brand-mark" aria-hidden="true" />
      <h3>Open a badminton recording</h3>
      <p>Choose an H.264 MP4 to inspect the source frames and run your workflow.</p>
      <button type="button" className="primary" disabled={Boolean(recording.loading)} onClick={() => fileInput.current?.click()}>Choose recording</button>
    </div>,
    gantt: <ExecutionGantt key={run?.id} run={run} selected={selection} onSelect={select} />,
    results: <div ref={setResultsHost} className="pipeline-player-results">{!media && <p>Open a recording to see player results.</p>}</div>,
    inspector: <StepInspector fieldRevision={fieldRevision} graph={graph} catalog={catalog} selected={selection} run={run} onRemove={removeNode}
      onEdit={(node) => changeGraph(replaceFlowNode(graph, node.id, node))}
      onConnect={connect} onDisconnect={(to) => changeGraph(disconnectFlowInput(graph, to))} />,
  };
  const status = cancelling ? 'Cancelling workflow…' : running ? 'Workflow running…'
    : run?.phase === 'complete' ? 'Workflow complete.' : run?.phase === 'cancelled' ? 'Workflow cancelled.'
      : run?.phase === 'failed' || runError ? 'The workflow could not finish.'
        : media ? 'Ready to run.' : 'No recording open.';

  return <main className="pipeline-app" onKeyDown={keyboard}>
    <header className="pipeline-header">
      <div className="pipeline-identity"><span className="brand-mark" aria-hidden="true" /><div><small>SmartSmash R&amp;D</small><h1>SmartFlow</h1></div></div>
      <ToolbarMenu label="File" groups={[
        { commands: [{ label: 'Open recording…', disabled: Boolean(recording.loading), action: () => fileInput.current?.click() }] },
        { commands: [
          { label: 'Open workspace…', action: () => workspaceInput.current?.click() },
          { label: 'Save workspace', action: () => saveFlowJson(`${graph.id}.workspace.json`, workspace) },
          { label: workspace.panels.includes('results') ? 'Export Sandbox workspace without Results' : 'Export Sandbox workspace',
            disabled: diagnostics.length > 0,
            action: () => saveFlowJson(`${graph.id}.sandbox.workspace.json`, toSandboxWorkspace(workspace)) },
        ] },
        { commands: [{ label: 'Export diagnostics', disabled: !run || running, action: () => run && saveFlowJson(`${graph.id}.run.json`, run) }] },
      ]} />
      <input ref={fileInput} type="file" accept="video/mp4,.mp4" aria-label="Local MP4" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        analysis.invalidate();
        void recording.openRecording({ kind: 'local', recording: file, manifest: null }, () => setViewerKey((key) => key + 1));
      }} />
      <input ref={workspaceInput} type="file" accept="application/json,.json" aria-label="Workspace JSON" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void openDocument(file, 'workspace');
      }} />
      <WorkflowMenu graph={graph} active={activeWorkflow} saved={library.saved} onSelect={selectWorkflow}
        onImport={(file) => void openDocument(file, 'graph')} onExport={exportWorkflow}
        sandboxExportDisabled={diagnostics.length > 0}
        onSandboxExport={() => saveFlowJson(`${graph.id}.sandbox.json`, toSandboxGraph(graph))} />
      <button type="button" className={running ? 'pipeline-run-action' : 'pipeline-run-action primary'}
        disabled={running ? cancelling : !analysis.ready || diagnostics.length > 0 || Boolean(recording.loading)} onClick={() => {
          if (running) analysis.cancel();
          else runAnalysis();
        }}>{cancelling ? 'Cancelling…' : running ? 'Cancel workflow' : 'Run workflow'}</button>
      <div className="pipeline-run-status" role="status">
        <span>{recording.loading ? 'Checking recording…' : status}</span>
        {media && <span className="pipeline-recording-name" title={media.label}>{media.label}</span>}
      </div>
    </header>
    {(recording.importIssue || fileError || runError || storageIssue) && <p className="pipeline-banner" role="alert">{recording.importIssue?.message ?? (fileError || runError || storageIssue)}</p>}
    {library.issue && <p className="pipeline-banner" role="alert">{library.issue}</p>}
    {(diagnostics.length > 0 || Boolean(run?.diagnostics?.length)) && <details className="pipeline-banner" open>
      <summary>Workflow needs attention</summary>
      {diagnostics.length > 0 && <span>Fix these issues before exporting to Sandbox. Use Save workspace to keep a draft.</span>}
      <ul>{[...new Set([...diagnostics, ...(run?.diagnostics ?? [])])].map((issue) => <li key={issue}>{issue}</li>)}</ul>
    </details>}
    <DockLayout panels={workspace.panels} column={workspace.column} row={workspace.row} contents={contents} onChange={updateWorkspace} />
  </main>;
}

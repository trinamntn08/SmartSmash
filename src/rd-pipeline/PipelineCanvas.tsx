import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { flowLimits, type Endpoint, type FlowGraph, type FlowNodeReport } from '../flow';
import { analysisConnectionIssue, type FlowNodeOption } from '../analysis/badminton';
import { algorithmLabel, stepLabel, taskLabel } from './step-labels';
import { navigateMenu } from './menu-keyboard';
import { definitionOf, placeNode, sameEndpoint } from './workspace-document';
import type { Position, Viewport } from './workspace-document';

const nodeWidth = 188;
const headerHeight = 48;
const rowHeight = 21;

function wire(from: Position, to: Position) {
  const bend = Math.max(34, Math.abs(to.x - from.x) * .44);
  return `M${from.x} ${from.y} C${from.x + bend} ${from.y} ${to.x - bend} ${to.y} ${to.x} ${to.y}`;
}

type Gesture =
  | { kind: 'move'; id: string; origin: Position; start: Position }
  | { kind: 'pan'; origin: Viewport; start: Position }
  | { kind: 'wire'; from: Endpoint; previous?: Endpoint; start: Position };

interface CanvasProps {
  readonly graph: FlowGraph;
  readonly catalog: readonly FlowNodeOption[];
  readonly positions: Readonly<Record<string, Position>>;
  readonly viewport: Viewport;
  readonly selected: string | null;
  readonly reports: readonly FlowNodeReport[];
  readonly stepChoices: readonly { key: string; label: string }[];
  readonly onAdd: (type: string, position: Position) => void;
  readonly onRemove: (id: string) => void;
  readonly onSelect: (id: string) => void;
  readonly onViewport: (viewport: Viewport) => void;
  readonly onMove: (id: string, position: Position) => void;
  readonly onConnect: (from: Endpoint, to: Endpoint, previous?: Endpoint) => void;
  readonly onMessage: (message: string) => void;
}

export function PipelineCanvas({ graph, catalog, positions, viewport, selected, reports, stepChoices,
  onAdd, onRemove, onSelect, onViewport, onMove, onConnect, onMessage }: CanvasProps) {
  const surface = useRef<HTMLDivElement>(null);
  const stepMenu = useRef<HTMLDivElement>(null);
  const insertionPoint = useRef<Position>({ x: 0, y: 0 });
  const active = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<{ id: string; position: Position } | null>(null);
  // A pan stays local until the pointer is released, like a node move, so the workspace changes once per drag.
  const [panPreview, setPanPreview] = useState<Viewport | null>(null);
  const view = panPreview ?? viewport;
  const [wirePreview, setWirePreview] = useState<{ from: Endpoint; point: Position } | null>(null);
  const [startPort, setStartPort] = useState<Endpoint | null>(null);

  const definition = (id: string) => definitionOf(catalog, graph, id);
  const positionOf = (id: string, index: number) => preview?.id === id ? preview.position
    : Object.hasOwn(positions, id) ? positions[id] : placeNode(index);
  const nodes = graph.nodes.map((node, index) => ({ node, position: positionOf(node.id, index), definition: definition(node.id) }));

  function anchor(endpoint: Endpoint, output: boolean): Position | undefined {
    const node = nodes.find(({ node }) => node.id === endpoint.node);
    if (!node?.definition) return undefined;
    const portIndex = output ? 0 : Object.keys(node.definition.inputs).indexOf(endpoint.port);
    if (portIndex < 0 || (output && node.definition.output.port !== endpoint.port)) return undefined;
    return { x: node.position.x + (output ? nodeWidth : 0), y: node.position.y + headerHeight + rowHeight * (portIndex + .5) };
  }

  function zoom(factor: number, x?: number, y?: number, apply = onViewport) {
    const bounds = surface.current?.getBoundingClientRect();
    if (!bounds) return;
    const centerX = x ?? bounds.width / 2;
    const centerY = y ?? bounds.height / 2;
    const scale = Math.min(2, Math.max(.25, view.scale * factor));
    const ratio = scale / view.scale;
    apply({ x: centerX - (centerX - view.x) * ratio, y: centerY - (centerY - view.y) * ratio, scale });
  }

  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const bounds = element!.getBoundingClientRect();
      // Zooming in the middle of a pan restarts the drag from the zoomed view, and both are committed on release.
      zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.clientX - bounds.left, event.clientY - bounds.top,
        active.current?.kind === 'pan' ? (origin) => {
          active.current = { kind: 'pan', origin, start: { x: event.clientX, y: event.clientY } };
          setPanPreview(origin);
        } : onViewport);
    }
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  });

  function fit() {
    const bounds = surface.current?.getBoundingClientRect();
    if (!bounds || !nodes.length) return;
    const left = Math.min(...nodes.map(({ position }) => position.x));
    const top = Math.min(...nodes.map(({ position }) => position.y));
    const width = Math.max(...nodes.map(({ position }) => position.x + nodeWidth)) - left;
    const height = Math.max(...nodes.map(({ position, definition }) => position.y + headerHeight
      + rowHeight * Math.max(1, Object.keys(definition?.inputs ?? {}).length) + 10)) - top;
    const scale = Math.max(.25, Math.min(1.25, (bounds.width - 42) / width, (bounds.height - 42) / height));
    onViewport({ x: (bounds.width - width * scale) / 2 - left * scale, y: (bounds.height - height * scale) / 2 - top * scale, scale });
  }

  function begin(event: PointerEvent, gesture: Gesture) {
    if (event.button !== 0 && (event.button !== 1 || gesture.kind !== 'pan')) return;
    event.stopPropagation();
    active.current = gesture;
    surface.current?.setPointerCapture(event.pointerId);
  }

  function coordinates({ clientX, clientY }: { clientX: number; clientY: number }): Position {
    const canvas = surface.current!;
    const bounds = canvas.getBoundingClientRect();
    return { x: (clientX - bounds.left + canvas.scrollLeft - view.x) / view.scale,
      y: (clientY - bounds.top + canvas.scrollTop - view.y) / view.scale };
  }

  function openStepMenu(clientX: number, clientY: number) {
    if (graph.nodes.length >= flowLimits.nodes) { onMessage(`A workflow supports up to ${flowLimits.nodes} steps.`); return; }
    insertionPoint.current = coordinates({ clientX, clientY });
    surface.current!.focus({ preventScroll: true });
    const menu = stepMenu.current!;
    menu.showPopover();
    menu.style.left = `${Math.max(4, Math.min(clientX, document.documentElement.clientWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(clientY, window.innerHeight - menu.offsetHeight - 4))}px`;
    menu.querySelector('button')?.focus();
  }

  function pannedViewport({ origin, start }: Extract<Gesture, { kind: 'pan' }>, event: PointerEvent): Viewport {
    return { ...origin, x: origin.x + event.clientX - start.x, y: origin.y + event.clientY - start.y };
  }

  function movedPosition(gesture: Extract<Gesture, { kind: 'move' }>, event: PointerEvent) {
    return { x: Math.round(gesture.origin.x + (event.clientX - gesture.start.x) / viewport.scale),
      y: Math.round(gesture.origin.y + (event.clientY - gesture.start.y) / viewport.scale) };
  }

  function updateGesture(event: PointerEvent) {
    const gesture = active.current;
    if (!gesture) return;
    if (gesture.kind === 'move') setPreview({ id: gesture.id, position: movedPosition(gesture, event) });
    else if (gesture.kind === 'pan') setPanPreview(pannedViewport(gesture, event));
    else setWirePreview({ from: gesture.from, point: coordinates(event) });
  }

  function finishGesture(event: PointerEvent) {
    const gesture = active.current;
    if (!gesture) return;
    resetGesture();
    if (gesture.kind === 'move') {
      const position = movedPosition(gesture, event);
      if (position.x !== gesture.origin.x || position.y !== gesture.origin.y) onMove(gesture.id, position);
    } else if (gesture.kind === 'pan') {
      const next = pannedViewport(gesture, event);
      if (next.x !== viewport.x || next.y !== viewport.y || next.scale !== viewport.scale) onViewport(next);
    } else if (gesture.kind === 'wire') {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-input-port]');
      const node = target?.dataset.portNode;
      const port = target?.dataset.inputPort;
      if (node && port) {
        onConnect(gesture.from, { node, port }, gesture.previous);
        setStartPort(null);
      } else if (Math.hypot(event.clientX - gesture.start.x, event.clientY - gesture.start.y) < 5) {
        selectOutput(gesture.from);
      } else {
        setStartPort(null);
        onMessage('Drop the connection on a compatible input port.');
      }
    }
  }

  function resetGesture() {
    active.current = null;
    setPreview(null);
    setPanPreview(null);
    setWirePreview(null);
  }

  function selectOutput(endpoint: Endpoint) {
    setStartPort(endpoint);
    onMessage(`Output ${endpoint.node}.${endpoint.port} selected. Choose a compatible input.`);
  }

  function chooseInput(endpoint: Endpoint) {
    if (startPort) {
      onConnect(startPort, endpoint);
      setStartPort(null);
    } else {
      onSelect(endpoint.node);
      onMessage('Choose an output port, or use the input connection in the inspector.');
    }
  }

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const bounds = (event.target as HTMLElement).getBoundingClientRect();
      openStepMenu(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
      return;
    }
    if (event.key === 'Delete' && selected && !event.repeat && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
      && (event.target === event.currentTarget || (event.target instanceof HTMLElement
        && event.target.matches('.pipeline-node-heading[aria-pressed="true"]'))) && graph.nodes.length > 1) {
      event.preventDefault();
      setStartPort(null);
      resetGesture();
      surface.current?.focus({ preventScroll: true });
      onRemove(selected);
      return;
    }
    if (event.key === 'Escape') { setStartPort(null); resetGesture(); onMessage(''); }
    if (event.target !== event.currentTarget) return;
    const pan: Record<string, Position> = { ArrowLeft: { x: 45, y: 0 }, ArrowRight: { x: -45, y: 0 },
      ArrowUp: { x: 0, y: 45 }, ArrowDown: { x: 0, y: -45 } };
    if (Object.hasOwn(pan, event.key)) {
      event.preventDefault();
      const { x, y } = pan[event.key];
      const shifted = (position: Viewport) => ({ ...position, x: position.x + x, y: position.y + y });
      const gesture = active.current;
      if (gesture?.kind === 'pan') {
        active.current = { ...gesture, origin: shifted(gesture.origin) };
        setPanPreview(shifted(view));
      }
      onViewport(shifted(viewport));
    }
  }

  const wireStart = wirePreview && anchor(wirePreview.from, true);
  const activePort = wirePreview?.from ?? startPort;
  return <div className="pipeline-canvas-wrap">
    <div ref={surface} className="pipeline-canvas" aria-label="Workflow canvas" tabIndex={0} role="group"
      onPointerDown={(event) => begin(event, { kind: 'pan', origin: view, start: { x: event.clientX, y: event.clientY } })}
      onPointerMove={updateGesture} onPointerUp={finishGesture} onPointerCancel={resetGesture} onLostPointerCapture={resetGesture}
      onKeyDown={keyboard} onContextMenu={(event) => {
        event.preventDefault();
        openStepMenu(event.clientX, event.clientY);
      }}
      style={{ backgroundSize: `${20 * view.scale}px ${20 * view.scale}px`, backgroundPosition: `${view.x}px ${view.y}px` }}>
      <div className="pipeline-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
        <svg className="pipeline-wires" aria-hidden="true">
          {graph.edges.map(({ from, to }, index) => {
            const start = anchor(from, true);
            const end = anchor(to, false);
            return start && end && <path key={index} d={wire(start, end)} className={selected === from.node || selected === to.node ? 'is-selected' : undefined} />;
          })}
          {wireStart && wirePreview && <path className="is-dragging" d={wire(wireStart, wirePreview.point)} />}
        </svg>
        {nodes.map(({ node, definition, position }, index) => {
          const inputs = Object.entries(definition?.inputs ?? {});
          const report = reports.find(({ id }) => id === node.id);
          const from = definition && { node: node.id, port: definition.output.port };
          return <div key={`${node.id}-${index}`} data-node-id={node.id}
            className="pipeline-node" data-active={selected === node.id} data-status={report?.status}
            style={{ left: position.x, top: position.y, width: nodeWidth }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.querySelector<HTMLButtonElement>('.pipeline-node-heading')?.focus({ preventScroll: true });
              onSelect(node.id);
              begin(event, { kind: 'move', id: node.id, origin: position, start: { x: event.clientX, y: event.clientY } });
            }}>
            <button type="button" className="pipeline-node-heading" aria-label={`Select ${stepLabel(node)} (${node.id})`}
              title={`${stepLabel(node)} (${node.id})`}
              aria-keyshortcuts="Delete" aria-pressed={selected === node.id} onClick={() => onSelect(node.id)}>
              <span>{taskLabel(node.contract.id)}</span><small>{algorithmLabel(node.algorithm.id)}</small>
            </button>
            {Array.from({ length: Math.max(1, inputs.length) }, (_, row) => {
              const input = inputs[row];
              const target = input && { node: node.id, port: input[0] };
              const existing = target && graph.edges.find((edge) => sameEndpoint(edge.to, target));
              const compatible = target && activePort && !analysisConnectionIssue(graph, activePort, target);
              return <div key={row} className="pipeline-port-row">
                {input && target && <button type="button" className="pipeline-port pipeline-input-port" data-input-port={target.port}
                  data-port-node={node.id} data-connected={Boolean(existing)} data-compatible={Boolean(compatible)}
                  title={`${target.port} · ${input[1].schema}${input[1].optional ? ' · optional' : ''}`}
                  aria-label={`${node.id} ${target.port} input (${input[1].schema})`}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (existing && !startPort) {
                      onSelect(node.id);
                      begin(event, { kind: 'wire', from: existing.from, previous: target, start: { x: event.clientX, y: event.clientY } });
                    }
                  }} onClick={() => chooseInput(target)}><span>{target.port}</span></button>}
                {row === 0 && from && <button type="button" className="pipeline-port pipeline-output-port" data-output-port={from.port}
                  data-port-node={node.id} data-connected={graph.edges.some((edge) => sameEndpoint(edge.from, from))}
                  aria-pressed={Boolean(activePort && sameEndpoint(activePort, from))}
                  title={`${from.port} · ${definition.output.schema}`}
                  aria-label={`${node.id} ${from.port} output (${definition.output.schema})`}
                  onPointerDown={(event) => begin(event, { kind: 'wire', from, start: { x: event.clientX, y: event.clientY } })}
                  onClick={() => selectOutput(from)}><span>{from.port}</span></button>}
              </div>;
            })}
          </div>;
        })}
      </div>
    </div>
    <div ref={stepMenu} className="pipeline-toolbar-menu pipeline-step-menu" role="menu" aria-label="Add step" popover="auto"
      onKeyDown={(event) => navigateMenu(event, surface.current)}>
      {stepChoices.map(({ key, label }) => <button key={key} type="button" role="menuitem" tabIndex={-1} onClick={() => {
        stepMenu.current!.hidePopover();
        surface.current?.focus({ preventScroll: true });
        onAdd(key, insertionPoint.current);
      }}>{label}</button>)}
    </div>
    <div className="pipeline-canvas-tools" aria-label="Workflow view controls">
      <button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.2)}>−</button>
      <output>{Math.round(view.scale * 100)}%</output>
      <button type="button" aria-label="Zoom in" onClick={() => zoom(1.2)}>+</button>
      <button type="button" onClick={fit}>Fit workflow</button>
    </div>
  </div>;
}

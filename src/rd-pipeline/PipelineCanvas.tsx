import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { Endpoint, FlowGraph, FlowNodeReport } from '../flow';
import type { FlowNodeOption } from '../analysis/badminton';
import { algorithmLabel, stepLabel, taskLabel } from './step-labels';
import { connectionIssue, definitionOf, placeNode, sameEndpoint } from './workspace-document';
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
  | { kind: 'pan'; origin: Position; start: Position }
  | { kind: 'wire'; from: Endpoint; previous?: Endpoint; start: Position };

interface CanvasProps {
  readonly graph: FlowGraph;
  readonly catalog: readonly FlowNodeOption[];
  readonly positions: Readonly<Record<string, Position>>;
  readonly viewport: Viewport;
  readonly selected: string | null;
  readonly reports: readonly FlowNodeReport[];
  readonly onSelect: (id: string) => void;
  readonly onViewport: (viewport: Viewport) => void;
  readonly onMove: (id: string, position: Position) => void;
  readonly onConnect: (from: Endpoint, to: Endpoint, previous?: Endpoint) => void;
  readonly onMessage: (message: string) => void;
}

export function PipelineCanvas({ graph, catalog, positions, viewport, selected, reports, onSelect, onViewport, onMove, onConnect, onMessage }: CanvasProps) {
  const surface = useRef<HTMLDivElement>(null);
  const active = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<{ id: string; position: Position } | null>(null);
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

  function zoom(factor: number, x?: number, y?: number) {
    const bounds = surface.current?.getBoundingClientRect();
    if (!bounds) return;
    const centerX = x ?? bounds.width / 2;
    const centerY = y ?? bounds.height / 2;
    const scale = Math.min(2, Math.max(.25, viewport.scale * factor));
    const ratio = scale / viewport.scale;
    onViewport({ x: centerX - (centerX - viewport.x) * ratio, y: centerY - (centerY - viewport.y) * ratio, scale });
  }

  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const bounds = element!.getBoundingClientRect();
      zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.clientX - bounds.left, event.clientY - bounds.top);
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

  function coordinates(event: PointerEvent): Position {
    const bounds = surface.current!.getBoundingClientRect();
    return { x: (event.clientX - bounds.left - viewport.x) / viewport.scale, y: (event.clientY - bounds.top - viewport.y) / viewport.scale };
  }

  function movedPosition(gesture: Extract<Gesture, { kind: 'move' }>, event: PointerEvent) {
    return { x: Math.round(gesture.origin.x + (event.clientX - gesture.start.x) / viewport.scale),
      y: Math.round(gesture.origin.y + (event.clientY - gesture.start.y) / viewport.scale) };
  }

  function updateGesture(event: PointerEvent) {
    const gesture = active.current;
    if (!gesture) return;
    const x = event.clientX - gesture.start.x;
    const y = event.clientY - gesture.start.y;
    if (gesture.kind === 'move') setPreview({ id: gesture.id, position: movedPosition(gesture, event) });
    else if (gesture.kind === 'pan') onViewport({ ...viewport, x: gesture.origin.x + x, y: gesture.origin.y + y });
    else setWirePreview({ from: gesture.from, point: coordinates(event) });
  }

  function finishGesture(event: PointerEvent) {
    const gesture = active.current;
    if (!gesture) return;
    resetGesture();
    if (gesture.kind === 'move') {
      const position = movedPosition(gesture, event);
      if (position.x !== gesture.origin.x || position.y !== gesture.origin.y) onMove(gesture.id, position);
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
    if (event.key === 'Escape') { setStartPort(null); resetGesture(); onMessage(''); }
    if (event.target !== event.currentTarget) return;
    const pan: Record<string, Position> = { ArrowLeft: { x: 45, y: 0 }, ArrowRight: { x: -45, y: 0 },
      ArrowUp: { x: 0, y: 45 }, ArrowDown: { x: 0, y: -45 } };
    if (Object.hasOwn(pan, event.key)) {
      event.preventDefault();
      onViewport({ ...viewport, x: viewport.x + pan[event.key].x, y: viewport.y + pan[event.key].y });
    }
  }

  const wireStart = wirePreview && anchor(wirePreview.from, true);
  const activePort = wirePreview?.from ?? startPort;
  return <div className="pipeline-canvas-wrap">
    <div ref={surface} className="pipeline-canvas" aria-label="Graph canvas" tabIndex={0} role="group"
      onPointerDown={(event) => begin(event, { kind: 'pan', origin: viewport, start: { x: event.clientX, y: event.clientY } })}
      onPointerMove={updateGesture} onPointerUp={finishGesture} onPointerCancel={resetGesture} onLostPointerCapture={resetGesture}
      onKeyDown={keyboard}
      style={{ backgroundSize: `${20 * viewport.scale}px ${20 * viewport.scale}px`, backgroundPosition: `${viewport.x}px ${viewport.y}px` }}>
      <div className="pipeline-world" style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})` }}>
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
            style={{ left: position.x, top: position.y, width: nodeWidth }}>
            <button type="button" className="pipeline-node-heading" aria-label={`Select ${stepLabel(node)} (${node.id})`}
              title={`${stepLabel(node)} (${node.id})`}
              aria-pressed={selected === node.id} onClick={() => onSelect(node.id)} onPointerDown={(event) => {
                onSelect(node.id);
                begin(event, { kind: 'move', id: node.id, origin: position, start: { x: event.clientX, y: event.clientY } });
              }}>
              <span>{taskLabel(node.contract.id)}</span><small>{algorithmLabel(node.algorithm.id)}</small>
            </button>
            {Array.from({ length: Math.max(1, inputs.length) }, (_, row) => {
              const input = inputs[row];
              const target = input && { node: node.id, port: input[0] };
              const existing = target && graph.edges.find((edge) => sameEndpoint(edge.to, target));
              const compatible = target && activePort && !connectionIssue(graph, catalog, activePort, target);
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
    <div className="pipeline-canvas-tools" aria-label="Graph view controls">
      <button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.2)}>−</button>
      <output>{Math.round(viewport.scale * 100)}%</output>
      <button type="button" aria-label="Zoom in" onClick={() => zoom(1.2)}>+</button>
      <button type="button" onClick={fit}>Fit graph</button>
    </div>
  </div>;
}

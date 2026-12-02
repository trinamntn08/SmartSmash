import { useState } from 'react';
import type { FlowNodeReport } from '../flow';
import type { FlowRun } from '../analysis/badminton';
import { algorithmLabel, stepLabel, taskLabel } from './step-labels';

export const reportLabels: Record<FlowNodeReport['status'], string> = {
  waiting: 'Waiting', running: 'Running', complete: 'Complete', reused: 'Cached',
  blocked: 'Blocked', unavailable: 'Unavailable', failed: 'Failed', cancelled: 'Cancelled',
};

export function timeLabel(milliseconds: number) {
  if (milliseconds >= 1000) return `${(milliseconds / 1000).toFixed(2)} s`;
  return `${milliseconds.toFixed(milliseconds < 1 ? 2 : 1)} ms`;
}

const ticks = [0, .25, .5, .75, 1];

export function ExecutionGantt({ run, selected, onSelect }: {
  readonly run: FlowRun | null;
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
}) {
  const [zoom, setZoom] = useState(1);
  if (!run?.nodes.length) return <p className="pipeline-empty">Run the graph to measure queue and execution time.</p>;
  const duration = Math.max(run.elapsedMs ?? 0, ...run.nodes.map(({ finishedMs }) => finishedMs ?? 0), 1);
  return <div className="pipeline-gantt">
    <div className="pipeline-gantt-tools">
      <span className="pipeline-time-key"><i className="queue-span" /> Ready queue</span>
      <span className="pipeline-time-key"><i className="invocation-span" /> Execution</span>
      <span className="pipeline-elapsed">{timeLabel(run.elapsedMs ?? duration)} elapsed</span>
      <button type="button" aria-label="Zoom out timeline" disabled={zoom === 1} onClick={() => setZoom(Math.max(1, zoom / 2))}>−</button>
      <button type="button" aria-label="Zoom in timeline" disabled={zoom === 8} onClick={() => setZoom(Math.min(8, zoom * 2))}>+</button>
      <button type="button" onClick={() => setZoom(1)}>Fit run</button>
    </div>
    <div className="pipeline-gantt-scroll" tabIndex={0} aria-label="Execution timeline">
      <div className="pipeline-timeline" style={{ width: `${zoom * 100}%` }}>
        <div className="pipeline-timing-row pipeline-timing-header" aria-hidden="true">
          <span>Step</span><span>State</span>
          <div className="pipeline-time-axis">{ticks.map((tick) => <span key={tick} style={{ left: `${tick * 100}%` }}>{timeLabel(duration * tick)}</span>)}</div>
          <span>Queue</span><span>Run</span>
        </div>
        {run.nodes.map((node) => {
          const definition = run.graph.nodes.find(({ id }) => id === node.id);
          const label = definition ? stepLabel(definition) : node.id;
          const ready = node.readyMs;
          const start = node.startedMs;
          const stop = node.finishedMs ?? run.elapsedMs;
          const queueEnd = start ?? (node.status === 'waiting' || node.status === 'cancelled' ? stop : undefined);
          const queue = ready === undefined || queueEnd === undefined ? undefined : queueEnd - ready;
          const invocation = start === undefined || stop === undefined ? undefined : stop - start;
          const details = [label, reportLabels[node.status], ready !== undefined && `Ready at ${timeLabel(ready)}`,
            start !== undefined && `Started at ${timeLabel(start)}`, node.finishedMs !== undefined && `Finished at ${timeLabel(node.finishedMs)}`,
            node.reason].filter(Boolean).join('\n');
          return <button type="button" className="pipeline-timing-row" key={node.id} data-node-id={node.id}
            aria-label={`Select ${label} (${node.id}) in run`} aria-description={details} aria-pressed={selected === node.id}
            onClick={() => onSelect(node.id)} title={details}>
            <span className="pipeline-timing-step">{definition ? taskLabel(definition.contract.id) : node.id}
              {definition && <small>{algorithmLabel(definition.algorithm.id)}</small>}</span>
            <span className="pipeline-state" data-status={node.status}>{reportLabels[node.status]}</span>
            <span className="pipeline-bar-area" aria-hidden="true">
              {ready !== undefined && queueEnd !== undefined && queueEnd > ready && <i className="queue-span"
                style={{ left: `${ready / duration * 100}%`, width: `${(queueEnd - ready) / duration * 100}%` }} />}
              {start !== undefined && invocation !== undefined && <i className="invocation-span"
                style={{ left: `${start / duration * 100}%`, width: `${invocation / duration * 100}%` }} />}
              {node.status === 'reused' && node.finishedMs !== undefined && <i className="pipeline-cache-mark"
                style={{ left: `${node.finishedMs / duration * 100}%` }} />}
            </span>
            <span aria-label={queue === undefined ? 'Queue time unavailable' : `Queue time ${timeLabel(queue)}`}>{queue === undefined ? '—' : timeLabel(queue)}</span>
            <span aria-label={invocation === undefined ? 'Execution time unavailable' : `Execution time ${timeLabel(invocation)}`}>{invocation === undefined ? '—' : timeLabel(invocation)}</span>
          </button>;
        })}
      </div>
    </div>
  </div>;
}

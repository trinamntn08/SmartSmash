import { useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { displays, dividerBounds } from './workspace-document';
import type { Display, WorkspaceDocument } from './workspace-document';

/** The part of a workspace the dock shows and changes. */
export type DockState = Pick<WorkspaceDocument, 'panels' | 'column' | 'row'>;
/** A change to the dock. It keeps every other field of the workspace it is applied to. */
export type DockUpdate = <Workspace extends DockState>(previous: Workspace) => Workspace;

const panelSlots = ['graph-slot', 'viewer-slot', 'gantt-slot', 'inspector-slot', 'side-slot'];
const panelTypes = Object.keys(displays) as Display[];

export function DockLayout({ panels, column, row, contents, onChange }: DockState & {
  /** What each display renders. Only the open panels and the frame viewer are mounted. */
  readonly contents: Readonly<Record<Display, ReactNode>>;
  /** Applies the change to the latest workspace. */
  readonly onChange: (update: DockUpdate) => void;
}) {
  const dock = useRef<HTMLDivElement>(null);
  const closedPanels = panelTypes.filter((id) => !panels.includes(id));

  function changePanel(slot: number, choice: string) {
    const added = closedPanels.find((id) => choice === `add:${id}`);
    if (added) {
      onChange((previous) => previous.panels.includes(added) ? previous : { ...previous, panels: [...previous.panels, added] });
      return;
    }
    const panel = panelTypes.find((id) => id === choice);
    if (!panel) return;
    onChange((previous) => {
      const next = [...previous.panels];
      const other = next.indexOf(panel);
      if (other !== -1) next[other] = next[slot];
      next[slot] = panel;
      return { ...previous, panels: next };
    });
  }

  function resize(split: 'column' | 'row', size: number) {
    const [min, max] = dividerBounds[split];
    onChange((previous) => ({ ...previous, [split]: Math.max(min, Math.min(max, size)) }));
  }

  function separator(split: 'column' | 'row') {
    const vertical = split === 'column';
    const size = vertical ? column : row;
    const [min, max] = dividerBounds[split];
    return <div role="separator" tabIndex={0} className={`pipeline-divider pipeline-divider-${split}`}
      aria-orientation={vertical ? 'vertical' : 'horizontal'} aria-label={vertical ? 'Resize columns' : 'Resize rows'}
      aria-valuenow={Math.round(size)} aria-valuemin={min} aria-valuemax={max}
      onPointerDown={(event) => { if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const bounds = dock.current!.getBoundingClientRect();
        const side = dock.current!.querySelector('[data-slot="4"]')?.getBoundingClientRect();
        const adjustableWidth = side ? side.left - bounds.left : bounds.width;
        resize(split, vertical ? 100 * (event.clientX - bounds.left) / adjustableWidth : 100 * (event.clientY - bounds.top) / bounds.height);
      }} onKeyDown={(event) => {
        const change = event.key === (vertical ? 'ArrowLeft' : 'ArrowUp') ? -3 : event.key === (vertical ? 'ArrowRight' : 'ArrowDown') ? 3 : 0;
        if (change) { event.preventDefault(); resize(split, size + change); }
      }} />;
  }

  return <div ref={dock} className="pipeline-dock" data-count={panels.length} style={{ '--columns': `${column}fr`, '--other-column': `${100 - column}fr`,
    '--rows': `${row}fr`, '--other-row': `${100 - row}fr` } as CSSProperties}>
    {panelTypes.map((id) => {
      const slot = panels.indexOf(id);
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
            disabled={panels.length === 1} onClick={() => onChange((previous) => ({
              ...previous, panels: previous.panels.filter((panel) => panel !== id),
            }))}>×</button>
        </header>
        <div className="pipeline-panel-content">{contents[id]}</div>
      </section>;
    })}
    {panels.length > 1 && separator('column')}{panels.length > 2 && separator('row')}
  </div>;
}

import { useLayoutEffect, useRef, useState } from 'react';
import { builtinWorkflows, type WorkflowEntry } from '../analysis/workflows/library';
import type { FlowGraph } from '../flow';
import { ToolbarMenu } from './ToolbarMenu';

type Props = {
  graph: FlowGraph;
  active?: WorkflowEntry;
  saved: readonly WorkflowEntry[];
  onSelect: (workflow: WorkflowEntry) => void;
  onImport: (file: File) => void;
  onExport: (name: string) => void;
  sandboxExportDisabled: boolean;
  onSandboxExport: () => void;
};

export function WorkflowMenu({ graph, active, saved, onSelect, onImport, onExport, sandboxExportDisabled, onSandboxExport }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState<string | null>(null);
  const naming = name !== null;
  useLayoutEffect(() => {
    if (naming) {
      dialog.current?.showModal();
      dialog.current?.querySelector('input')?.select();
    }
  }, [naming]);
  const choices = (entries: readonly WorkflowEntry[]) => entries.map((entry) => ({
    label: entry.label, checked: entry.key === active?.key, action: () => onSelect(entry),
  }));

  function startExport() {
    if (active) {
      onExport(active.label);
      return;
    }
    setName(graph.id);
  }

  return <>
    <ToolbarMenu label="Analysis workflow" current={active?.label ?? 'Custom workflow'} groups={[
      { label: 'Built-in workflows', commands: choices(builtinWorkflows) },
      ...(saved.length ? [{ label: 'Saved workflows', commands: choices(saved) }] : []),
      { commands: [
        { label: 'Import workflow JSON…', action: () => fileInput.current?.click() },
        { label: 'Export Sandbox graph', disabled: sandboxExportDisabled, action: onSandboxExport },
        { label: 'Export workflow JSON', action: startExport },
      ] },
    ]} />
    <input ref={fileInput} type="file" accept="application/json,.json" aria-label="Workflow JSON" hidden onChange={(event) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) onImport(file);
    }} />
    <dialog ref={dialog} className="pipeline-export-dialog" aria-labelledby="graph-export-heading" onClose={() => setName(null)}>
      <form method="dialog" onSubmit={(event) => {
        event.preventDefault();
        if (!name?.trim()) return;
        dialog.current?.close();
        onExport(name.trim());
      }}>
        <h2 id="graph-export-heading">Export workflow JSON</h2>
        <label>Workflow name<input autoFocus required maxLength={80} value={name ?? ''}
          onChange={(event) => setName(event.currentTarget.value)} /></label>
        <div>
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="primary" disabled={!name?.trim()}>Export</button>
        </div>
      </form>
    </dialog>
  </>;
}

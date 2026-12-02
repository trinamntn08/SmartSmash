import { useId, useRef } from 'react';
import type { KeyboardEvent } from 'react';

type FileCommand = { label: string; disabled?: boolean; action: () => void };

export function FileMenu({ groups }: { groups: readonly (readonly FileCommand[])[] }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      menu.current?.hidePopover();
      trigger.current?.focus();
      return;
    }
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next;
    switch (event.key) {
      case 'ArrowDown': next = (current + 1) % items.length; break;
      case 'ArrowUp': next = (current + items.length - 1) % items.length; break;
      case 'Home': next = 0; break;
      case 'End': next = items.length - 1; break;
      default: return;
    }
    event.preventDefault();
    items[next]?.focus();
  }

  return <>
    <button className="pipeline-file-trigger" type="button" ref={trigger} popoverTarget={id} aria-haspopup="menu"
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown') { event.preventDefault(); event.currentTarget.click(); }
      }}>File</button>
    <div id={id} ref={menu} className="pipeline-file-menu" role="menu" aria-label="File" popover="auto"
      onKeyDown={navigate} onToggle={(event) => {
        if (event.newState === 'open') event.currentTarget.querySelector<HTMLButtonElement>('button:enabled')?.focus();
      }}>
      {groups.map((commands) => <div key={commands[0].label} role="group">
        {commands.map(({ label, disabled, action }) => <button key={label} type="button" role="menuitem" tabIndex={-1}
          disabled={disabled} onClick={() => {
            menu.current?.hidePopover();
            trigger.current?.focus();
            action();
          }}>{label}</button>)}
      </div>)}
    </div>
  </>;
}

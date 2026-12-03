import { useId, useRef } from 'react';
import type { KeyboardEvent } from 'react';

type MenuCommand = { label: string; disabled?: boolean; checked?: boolean; action: () => void };
type MenuGroup = { label?: string; commands: readonly MenuCommand[] };

export function ToolbarMenu({ label, current, groups }: { label: string; current?: string; groups: readonly MenuGroup[] }) {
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
    <button className={current ? 'pipeline-menu-trigger workflow-trigger' : 'pipeline-menu-trigger file-trigger'}
      type="button" ref={trigger} popoverTarget={id} aria-haspopup="menu"
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown') { event.preventDefault(); event.currentTarget.click(); }
      }}>{current ? <span className="pipeline-workflow-name"><small>{label}</small><span>{current}</span></span> : label}</button>
    <div id={id} ref={menu} className={current ? 'pipeline-toolbar-menu workflow-menu' : 'pipeline-toolbar-menu file-menu'}
      role="menu" aria-label={label} popover="auto"
      onKeyDown={navigate} onToggle={(event) => {
        if (event.newState === 'open') {
          const item = event.currentTarget.querySelector<HTMLButtonElement>('button[aria-checked="true"]')
            ?? event.currentTarget.querySelector<HTMLButtonElement>('button:enabled');
          item?.focus();
        }
      }}>
      {groups.map((group) => <div key={group.label ?? group.commands[0].label} role="group" aria-label={group.label}>
        {group.label && <div className="pipeline-menu-group-name" aria-hidden="true">{group.label}</div>}
        {group.commands.map(({ label, disabled, checked, action }) => <button key={label} type="button"
          role={checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={checked} tabIndex={-1}
          disabled={disabled} onClick={() => {
            menu.current?.hidePopover();
            trigger.current?.focus();
            action();
          }}>{label}</button>)}
      </div>)}
    </div>
  </>;
}

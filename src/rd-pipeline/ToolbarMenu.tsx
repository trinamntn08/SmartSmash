import { useId, useRef } from 'react';
import { navigateMenu } from './menu-keyboard';

type MenuCommand = { label: string; disabled?: boolean; checked?: boolean; action: () => void };
type MenuGroup = { label?: string; commands: readonly MenuCommand[] };

export function ToolbarMenu({ label, current, groups }: { label: string; current?: string; groups: readonly MenuGroup[] }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  return <>
    <button className={current ? 'pipeline-menu-trigger workflow-trigger' : 'pipeline-menu-trigger file-trigger'}
      type="button" ref={trigger} popoverTarget={id} aria-haspopup="menu"
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown') { event.preventDefault(); event.currentTarget.click(); }
      }}>{current ? <span className="pipeline-workflow-name"><small>{label}</small><span>{current}</span></span> : label}</button>
    <div id={id} ref={menu} className={current ? 'pipeline-toolbar-menu workflow-menu' : 'pipeline-toolbar-menu file-menu'}
      role="menu" aria-label={label} popover="auto"
      onKeyDown={(event) => navigateMenu(event, trigger.current)} onToggle={(event) => {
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

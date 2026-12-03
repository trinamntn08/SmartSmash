import type { KeyboardEvent } from 'react';

export function navigateMenu(event: KeyboardEvent<HTMLDivElement>, trigger: HTMLElement | null) {
  if (event.key === 'Tab') {
    event.currentTarget.hidePopover();
    trigger?.focus();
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

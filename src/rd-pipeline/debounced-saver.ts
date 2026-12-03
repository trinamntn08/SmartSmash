export interface DebouncedSaver<T> {
  readonly pending: boolean;
  /** Replaces the pending value and restarts the delay. */
  schedule(value: T): void;
  /** Saves the pending value now. Does nothing when every scheduled value has been saved. */
  flush(): void;
}

/** A false result leaves the value pending for the next flush, for example after a storage failure. */
export function debouncedSaver<T>(save: (value: T) => boolean | void, delayMs: number): DebouncedSaver<T> {
  let pending: { readonly value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    if (save(pending.value) !== false) pending = null;
  }

  return {
    get pending() { return pending !== null; },
    schedule(value) {
      pending = { value };
      clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    flush,
  };
}

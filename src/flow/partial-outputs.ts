import type { FlowNodeArtifact } from './contracts.js';

/** A slow consumer reads the newest cumulative value, without queuing older prefixes. */
export function partialOutputs<Ports>(final: ReadonlyMap<string, FlowNodeArtifact<Ports>>, signal: AbortSignal) {
  const latest = new Map<string, FlowNodeArtifact<Ports>>();
  let changed = Promise.withResolvers<void>();
  function notify() {
    changed.resolve();
    changed = Promise.withResolvers<void>();
  }
  signal.addEventListener('abort', notify, { once: true });

  async function* updates(id: string) {
    let seen: FlowNodeArtifact<Ports> | undefined;
    for (;;) {
      signal.throwIfAborted();
      const next = changed.promise;
      const terminal = final.get(id);
      const current = terminal ?? latest.get(id);
      if (current && current !== seen) {
        if (current.outcome.status !== 'ok') throw new Error(current.outcome.reason);
        seen = current;
        yield current.outcome.value;
      }
      if (terminal) return;
      await next;
    }
  }
  return {
    latest, updates,
    publish(artifact: FlowNodeArtifact<Ports>) {
      latest.set(artifact.nodeId, artifact);
      notify();
    },
    finish(id: string) {
      if (latest.delete(id)) notify();
    },
    dispose() { signal.removeEventListener('abort', notify); },
  };
}

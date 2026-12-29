import { sandboxBase64, sandboxRevision } from './sandbox-binary.js';
import type { PortSpecs } from './registry.js';

/** Sandbox ABI v1. Only handles, schema numbers and state codes cross the WebAssembly boundary. */
interface Coordinator extends WebAssembly.Exports {
  sf_version(): number;
  sf_init(count: number, concurrency: number): number;
  sf_node(index: number, lightweight: number): number;
  sf_output(index: number, schema: number): number;
  sf_input(index: number, port: number, schema: number, optional: number): number;
  sf_connect(from: number, to: number, port: number, stream: number): number;
  sf_compile(): number;
  sf_order(rank: number): number;
  sf_ready(index: number): number;
  sf_next(): number;
  sf_progress(index: number): number;
  sf_partial(index: number): number;
  sf_finish(index: number, outcome: number): number;
  sf_cancel(): number;
}

const outcomeCode = {
  ok: 0, 'execution-error': 1, 'insufficient-evidence': 2, 'unsupported-input': 2, blocked: 3,
} as const;

let module: WebAssembly.Module | undefined;

export interface StreamingPolicy {
  readonly lightweight?: boolean;
  readonly streamInput?: string;
}

/** Each compiled workflow owns one coordinator, even when another run supersedes it. */
export function createSandboxSession(ids: readonly string[], concurrency: number) {
  module ??= new WebAssembly.Module(Uint8Array.from(atob(sandboxBase64), (char) => char.charCodeAt(0)));
  const engine = new WebAssembly.Instance(module).exports as Coordinator;
  if (engine.sf_version() !== 1 || !engine.sf_init(ids.length, concurrency)) {
    throw new Error(`Cannot initialize SmartFlow Sandbox ${sandboxRevision} with ABI v1.`);
  }

  const indices = new Map(ids.map((id, index) => [id, index]));
  const ports = new Map<string, Map<string, { index: number; stream: boolean }>>();
  const schemas = new Map<string, number>();
  function schema(name: string) {
    if (!schemas.has(name)) schemas.set(name, schemas.size + 1);
    return schemas.get(name)!;
  }

  return {
    register<Ports>(id: string, output: string, inputs: PortSpecs<Ports>, policy: StreamingPolicy = {}) {
      const index = indices.get(id)!;
      if (!engine.sf_node(index, Number(!!policy.lightweight)) || !engine.sf_output(index, schema(output))) {
        throw new Error(`Cannot register step ${id}.`);
      }
      const declarations = new Map<string, { index: number; stream: boolean }>();
      for (const [name, spec] of Object.entries(inputs)) {
        const port = declarations.size;
        if (!engine.sf_input(index, port, schema(spec.schema), Number(!!spec.optional))) {
          throw new Error('A Sandbox workflow supports at most 1024 declared inputs.');
        }
        declarations.set(name, { index: port, stream: !spec.optional && policy.streamInput === name });
      }
      ports.set(id, declarations);
    },
    connect(from: string, to: string, port: string) {
      const input = ports.get(to)?.get(port);
      return !!input && !!engine.sf_connect(indices.get(from)!, indices.get(to)!, input.index, Number(input.stream));
    },
    compile() {
      if (!engine.sf_compile()) return undefined;
      return ids.map((_, rank) => ids[engine.sf_order(rank)]);
    },
    ready: (id: string) => !!engine.sf_ready(indices.get(id)!),
    next: (): string | undefined => ids[engine.sf_next()],
    progress: (id: string) => !!engine.sf_progress(indices.get(id)!),
    partial: (id: string) => !!engine.sf_partial(indices.get(id)!),
    finish(id: string, outcome: keyof typeof outcomeCode) {
      if (!engine.sf_finish(indices.get(id)!, outcomeCode[outcome])) {
        throw new Error(`Sandbox rejected the result of step ${id}.`);
      }
    },
    cancel: () => engine.sf_cancel(),
  };
}

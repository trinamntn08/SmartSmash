import type { ExecutionContext, FlowOutcome, FlowParameters, Schema } from './contracts.js';

export interface PortSpec<S extends string> {
  readonly schema: S;
  readonly optional?: true;
}

type PortSpecs<Ports> = Readonly<Record<string, PortSpec<Schema<Ports>>>>;
type Inputs<Ports> = Readonly<Record<string, Ports[Schema<Ports>] | undefined>>;
type PortValues<Ports, P extends PortSpecs<Ports>> = {
  readonly [K in keyof P]: Ports[P[K]['schema']] | (P[K]['optional'] extends true ? undefined : never);
};

export interface Algorithm<In, Out, Context> {
  readonly version: number;
  readonly settings: (input: FlowParameters) => FlowParameters;
  readonly run: (input: In, params: FlowParameters, context: Context & ExecutionContext) => Promise<FlowOutcome<Out>> | FlowOutcome<Out>;
}

export interface NodeDefinition<Ports, Context> {
  readonly id: string;
  readonly version: number;
  readonly inputs: PortSpecs<Ports>;
  readonly output: { readonly port: string; readonly schema: Schema<Ports> };
  readonly algorithms: ReadonlyMap<string, Algorithm<Inputs<Ports>, Ports[Schema<Ports>], Context>>;
}

/** Bind schema names to their payloads once, then infer each node's inputs and output from its ports. */
export function createNodeFactory<Ports, Context = object>() {
  return function defineNode<const P extends PortSpecs<Ports>, const S extends Schema<Ports>>(definition: {
    readonly id: string;
    readonly version: number;
    readonly inputs: P;
    readonly output: { readonly port: string; readonly schema: S };
    readonly algorithms: Readonly<Record<string, Algorithm<PortValues<Ports, P>, Ports[S], Context>>>;
  }): NodeDefinition<Ports, Context> {
    const algorithms = new Map<string, Algorithm<Inputs<Ports>, Ports[Schema<Ports>], Context>>();
    for (const [id, algorithm] of Object.entries(definition.algorithms)) {
      algorithms.set(id, {
        ...algorithm,
        // Compilation checks port schemas and execution resolves each required input.
        run: (input, params, context) => algorithm.run(input as PortValues<Ports, P>, params, context),
      });
    }
    return { ...definition, algorithms };
  };
}

export interface NumberSetting {
  readonly defaultValue: number;
  readonly min: number;
  readonly max: number;
  readonly integer?: boolean;
}

export function numberSettings(settings: Readonly<Record<string, NumberSetting>> = {}) {
  return (input: FlowParameters): FlowParameters => {
    for (const name of Object.keys(input)) {
      if (!Object.hasOwn(settings, name)) throw new Error(`Unknown parameter ${name}.`);
    }
    return Object.fromEntries(Object.entries(settings).map(([name, rule]) => {
      const value = Object.hasOwn(input, name) ? input[name] : rule.defaultValue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < rule.min || value > rule.max
        || (rule.integer && !Number.isInteger(value))) {
        throw new Error(`${name} must be ${rule.integer ? 'an integer' : 'a number'} from ${rule.min} to ${rule.max}.`);
      }
      return [name, value];
    }));
  };
}

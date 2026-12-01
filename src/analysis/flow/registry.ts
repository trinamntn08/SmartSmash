import type { FlowContext, FlowOutcome, FlowParameters, FlowPortValues, FlowSchema } from './contracts';

export interface PortSpec {
  readonly schema: FlowSchema;
  readonly optional?: true;
}

type PortSpecs = Readonly<Record<string, PortSpec>>;
type Inputs = Readonly<Record<string, FlowPortValues[FlowSchema] | undefined>>;
type PortValues<P extends PortSpecs> = {
  readonly [K in keyof P]: FlowPortValues[P[K]['schema']] | (P[K]['optional'] extends true ? undefined : never);
};

interface Algorithm<In, Out> {
  readonly version: number;
  readonly settings: (input: FlowParameters) => FlowParameters;
  readonly run: (input: In, params: FlowParameters, context: FlowContext) => Promise<FlowOutcome<Out>> | FlowOutcome<Out>;
}

export interface NodeDefinition {
  readonly id: string;
  readonly version: number;
  readonly inputs: PortSpecs;
  readonly output: { readonly port: string; readonly schema: FlowSchema };
  readonly algorithms: ReadonlyMap<string, Algorithm<Inputs, FlowPortValues[FlowSchema]>>;
}

export function defineNode<const P extends PortSpecs, const S extends FlowSchema>(definition: {
  readonly id: string;
  readonly version: number;
  readonly inputs: P;
  readonly output: { readonly port: string; readonly schema: S };
  readonly algorithms: Readonly<Record<string, Algorithm<PortValues<P>, FlowPortValues[S]>>>;
}): NodeDefinition {
  const algorithms = new Map<string, Algorithm<Inputs, FlowPortValues[FlowSchema]>>();
  for (const [id, algorithm] of Object.entries(definition.algorithms)) {
    algorithms.set(id, {
      ...algorithm,
      // Validation checks each connected port's schema and the runner resolves required inputs.
      run: (input, params, context) => algorithm.run(input as PortValues<P>, params, context),
    });
  }
  return { ...definition, algorithms };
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

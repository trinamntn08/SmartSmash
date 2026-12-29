import { createNodeFactory } from '../../flow/index.js';
import type { FlowPortValues, RecordingContext } from './ports.js';

export { noSettings, numberSettings } from '../../flow/index.js';
export const defineNode: ReturnType<typeof createNodeFactory<FlowPortValues, RecordingContext>> =
  createNodeFactory<FlowPortValues, RecordingContext>();

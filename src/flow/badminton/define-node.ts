import { createNodeFactory } from '../registry.js';
import type { FlowPortValues, RecordingContext } from './ports.js';

export { noSettings, numberSettings } from '../registry.js';
export const defineNode = createNodeFactory<FlowPortValues, RecordingContext>();

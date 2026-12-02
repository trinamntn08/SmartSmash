import { createNodeFactory } from '../registry.js';
import type { FlowPortValues, RecordingContext } from './contracts.js';

export { numberSettings } from '../registry.js';
export const defineNode = createNodeFactory<FlowPortValues, RecordingContext>();

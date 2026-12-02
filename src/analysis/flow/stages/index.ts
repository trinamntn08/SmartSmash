import type { RecordingProvider } from '../browser/recording';
import type { FlowNodeOption } from '../contracts';
import { compileFlow } from '../validate-flow';
import { courtFitStage, netStage } from './court';
import { frameAlignmentStage, recordingStages } from './frames';
import { playerStages } from './players';
import { rallyStages } from './rally';
import { replayOutputStage } from './replay';
import { shuttleStages } from './shuttle';

export function createStageRegistry(recording: RecordingProvider) {
  const definitions = [
    ...recordingStages(recording),
    courtFitStage(recording),
    frameAlignmentStage(recording),
    ...playerStages(recording),
    netStage(recording),
    ...shuttleStages(recording),
    ...rallyStages(recording),
    replayOutputStage,
  ];
  return new Map(definitions.map((node) => [node.id, node]));
}

// Inspecting contracts and validating connections never invokes a node algorithm.
const editorRegistry = createStageRegistry(() => { throw new Error('Open a recording to run analysis.'); });
export const analysisFlowCatalog: readonly FlowNodeOption[] = Array.from(editorRegistry.values(), ({ id, version, inputs, output, algorithms }) => ({
  contract: { id, version }, inputs, output, algorithms: Array.from(algorithms, ([id, algorithm]) => ({
    ref: { id, version: algorithm.version }, defaults: algorithm.settings({}),
  })),
}));

export function validateAnalysisFlow(input: unknown) {
  const plan = compileFlow(input, editorRegistry);
  return plan.ok ? [] : plan.diagnostics;
}

import { compileFlow, connectionIssue, type NodeContract } from '../../../flow/index.js';
import type { RecordingProvider } from '../host.js';
import type { Endpoint, FlowGraph, FlowNodeOption, FlowPortValues } from '../ports.js';
import { contactCandidates, contactCandidatesStage } from './contact-candidates.js';
import { courtFit, courtFitStage, net, netStage } from './court.js';
import { frameAlignment, frameAlignmentStage, framePlan, recordingInput, recordingStages } from './frames.js';
import { playerDetect, playerStages, playerTrack } from './players.js';
import { audioTransients, contactDetect, rallyReference, rallySegment, rallyStages } from './rally.js';
import { replayOutput, replayOutputStage } from './replay.js';
import { shuttleDetect, shuttleStages, shuttleTrack } from './shuttle.js';
import { flightFit, flightFitStage } from './flight.js';
import { shuttleRefine, shotClassify, shotStages } from './shots.js';

/** Every editable stage in catalog order. Listing and validating them needs no recording. */
const contracts: readonly NodeContract<FlowPortValues>[] = [
  recordingInput, framePlan, courtFit, frameAlignment, playerDetect, playerTrack, net,
  shuttleDetect, shuttleTrack, audioTransients, contactDetect, rallySegment, rallyReference, contactCandidates,
  shuttleRefine, shotClassify, flightFit, replayOutput,
];
const contractRegistry = new Map(contracts.map((contract) => [contract.id, contract]));

/** Bind each stage to a recording. The provider is called when a stage runs. */
export function createStageRegistry(recording: RecordingProvider, { progressivePlayers = false, progressiveTracking = false } = {}) {
  const definitions = [
    ...recordingStages(recording),
    courtFitStage(recording),
    frameAlignmentStage(recording),
    ...playerStages(recording, progressivePlayers, progressiveTracking),
    netStage(recording),
    ...shuttleStages(recording),
    ...rallyStages(recording),
    contactCandidatesStage(recording),
    ...shotStages(recording),
    flightFitStage(),
    replayOutputStage,
  ];
  return new Map(definitions.map((node) => [node.id, node]));
}

export const analysisFlowCatalog: readonly FlowNodeOption[] = contracts.map(({ id, version, title, inputs, output, algorithms }) => ({
  contract: { id, version }, title, inputs, output, algorithms: Array.from(algorithms, ([id, algorithm]) => ({
    ref: { id, version: algorithm.version }, title: algorithm.title,
    defaults: algorithm.settings({}), parameters: algorithm.settings.parameters ?? {},
  })),
}));

export function validateAnalysisFlow(input: unknown) {
  const plan = compileFlow(input, contractRegistry);
  return plan.ok ? [] : plan.diagnostics;
}

/** Check endpoint compatibility and cycles against the badminton stage contracts. */
export function analysisConnectionIssue(graph: FlowGraph, from: Endpoint, to: Endpoint) {
  return connectionIssue(graph, contractRegistry, from, to);
}

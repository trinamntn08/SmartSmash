import type { PortSpec } from '../../flow/index.js';
import type { FlowSchema } from './ports.js';

/**
 * Inputs of the replay output step. The step definition and the projection of a run onto replay fields
 * both read this table, so a port is named and typed in one place.
 */
export const replayInputs = {
  source: { schema: 'recording@1' },
  court: { schema: 'court-fit@1', optional: true },
  alignment: { schema: 'frame-evidence@1', optional: true },
  detections: { schema: 'player-detections@1', optional: true },
  tracks: { schema: 'player-tracks@1', optional: true },
  net: { schema: 'net-evidence@1', optional: true },
  shuttleCandidates: { schema: 'shuttle-candidates@1', optional: true },
  shuttleTracks: { schema: 'shuttle-tracks@1', optional: true },
  contacts: { schema: 'contact-events@1', optional: true },
  rallies: { schema: 'rally-intervals@1', optional: true },
} as const satisfies Readonly<Record<string, PortSpec<FlowSchema>>>;

export type ReplayPort = keyof typeof replayInputs;

export const replayOutput = { port: 'replay', schema: 'replay@1' } as const satisfies { port: string; schema: FlowSchema };

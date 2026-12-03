import type { AutomaticCourtResult, AutomaticPlayersResult } from '../ports.js';

type UnavailableReason<Result> = Extract<Result, { readonly status: 'unavailable'; readonly reason: string }>['reason'];

const courtReasons: Readonly<Record<UnavailableReason<AutomaticCourtResult>, string>> = {
  'ambiguous-court': 'Several court outlines fit the visible lines.',
  'insufficient-evidence': 'The active court could not be identified from the sampled frames.',
};

const playerReasons: Readonly<Record<UnavailableReason<AutomaticPlayersResult>, string>> = {
  'model-unavailable': 'Player tracking could not finish processing the recording.',
  'insufficient-evidence': 'The available evidence could not establish reliable near-side player tracks.',
};

/**
 * Report an analysis that found no result. `reason` is the sentence a person reads, and `code` keeps the
 * algorithm's own identifier for callers that branch on the cause.
 */
export function courtUnavailable(code: UnavailableReason<AutomaticCourtResult>) {
  return { status: 'insufficient-evidence', reason: courtReasons[code], code } as const;
}

export function playersUnavailable(code: UnavailableReason<AutomaticPlayersResult>) {
  return { status: 'insufficient-evidence', reason: playerReasons[code], code } as const;
}

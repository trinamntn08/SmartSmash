/** Video time in seconds, as the frame viewer prints it. */
export function videoSeconds(timeUs: number) {
  return (timeUs / 1_000_000).toFixed(3);
}

/** What the frame viewer knows about the selected step and the frame on screen. */
export interface FrameNoteInput {
  /** Reason the selected step reported for its state. */
  readonly stepReason: string | undefined;
  /** Why the viewer cannot choose one player branch for the selected step. */
  readonly branchNote: string | undefined;
  readonly playing: boolean;
  /** Contract of the selected step. Absent when the selection is not a step of the run. */
  readonly contract: string | undefined;
  /** Number of contact candidates in the selected branch. Absent until the branch has a result. */
  readonly contactCandidates: number | undefined;
  readonly frame: { readonly id: string; readonly presentationUs: number } | null;
  /** Frames the selected step has a sample on. Absent when the step has no sample rows. */
  readonly sampleFrameIds: ReadonlySet<string> | undefined;
  /** The player detection sample on this frame. */
  readonly detection: { readonly boxes: readonly unknown[]; readonly offset: object | null } | undefined;
  readonly trackingInProgress: boolean | undefined;
  /** Video time the tracked players reach. Absent until players are tracked. */
  readonly trackedEndUs: number | undefined;
  /** The detector step that feeds the selected branch, with its reported state and latest sample time. */
  readonly detectorId: string | undefined;
  readonly detectorStatus: string | undefined;
  readonly detectorReason: string | undefined;
  readonly latestDetectionUs: number | undefined;
  /** Whether the aligned frame shows at least one tracked player position. */
  readonly playersOnFrame: boolean;
}

/** The one line the frame viewer shows about the selected step on this frame. An earlier note wins over a later one. */
export function frameNote({
  stepReason, branchNote, playing, contract, contactCandidates, frame, sampleFrameIds, detection, trackingInProgress,
  trackedEndUs, detectorId, detectorStatus, detectorReason, latestDetectionUs, playersOnFrame,
}: FrameNoteInput): string | undefined {
  const showsBoxes = Boolean(detection?.boxes.length && detection.offset);
  let note = stepReason ?? branchNote;
  if (!note && playing && contract !== undefined && contract !== 'recording.input') {
    note = 'Pause to inspect frame details.';
  }
  if (!note && contract === 'contact.candidates' && contactCandidates !== undefined) {
    if (!contactCandidates) note = 'No contact candidates found.';
    else if (frame && sampleFrameIds?.has(frame.id)) note = 'Possible racket–shuttle contact on this frame.';
    else note = `${contactCandidates} contact ${contactCandidates === 1 ? 'candidate' : 'candidates'} in this scan.`;
  }
  if (!note && frame && trackingInProgress) {
    if (contract === 'player.track' && trackedEndUs === undefined) note = 'Collecting detections to identify near-side players.';
    else if (!showsBoxes && trackedEndUs !== undefined && frame.presentationUs > trackedEndUs) {
      note = `Player tracking has reached ${videoSeconds(trackedEndUs)} s.`;
    }
  }
  if (!note && frame && (detectorStatus === 'running' || detectorStatus === 'waiting') && !detection) {
    if (latestDetectionUs === undefined) note = 'Waiting for the first player detection sample.';
    else if (frame.presentationUs > latestDetectionUs) note = `Player detection has reached ${videoSeconds(latestDetectionUs)} s.`;
  }
  if (!note && detection?.offset === null) note = 'Court alignment was unavailable for this sample.';
  if (!note && detection) note = `${detection.boxes.length} ${detection.boxes.length === 1 ? 'person box' : 'person boxes'} on this frame.`;
  if (!note && frame && detectorId && !detection) {
    note = detectorReason ?? (playersOnFrame
      ? 'Player positions are interpolated between tracked samples.' : 'Person boxes are available on detection samples only.');
  }
  if (!note && frame && sampleFrameIds && !sampleFrameIds.has(frame.id)) note = 'The selected step has no sample on this frame.';
  return note;
}

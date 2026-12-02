import type { BadmintonStageHost, FlowOutcome, FrameRef, IndexedFrame } from '../../../flow/badminton';
import { invertMatrix3 } from '../../../geometry/projective';
import { readAudioTransients } from '../../../media/audio-transients';
import type { PresentationReviewMedia } from '../../../media/contracts';
import { MediaError } from '../../../media/media-error';
import { selectAvcFrames } from '../../../media/scan-avc';
import { calibrateCourt } from '../../court/court-geometry';
import { estimateCourtNet } from '../../court/court-net';
import { detectCourt, selectCourtFrames } from '../../court/detect-court';
import { createPlayerTracker } from '../../players/assemble-player-tracks';
import { createPlayerAnalysisHost } from '../../players/player-flow';
import { analyzeActivePlay } from '../../rally/analyze-active-play';
import { contactsFromShuttleTrack, ralliesFromShuttleTrack } from '../../rally/flow-events';
import { detectShuttleCandidates, trackShuttleCandidates } from '../../rally/shuttle-flow';
import { recordingSource } from './recording';

async function mediaOutcome<T>(work: () => Promise<T>): Promise<FlowOutcome<T>> {
  try {
    return { status: 'ok', value: await work() };
  } catch (error) {
    if (error instanceof MediaError) return { status: 'unsupported-input', reason: error.issue.message };
    throw error;
  }
}

export function openBrowserStageHost(media: PresentationReviewMedia): BadmintonStageHost & { dispose(): void } {
  const { frames } = media.index;
  const source = recordingSource(media);
  const players = createPlayerAnalysisHost(media);
  const references = new Map(frames.map(({ id, ordinal, presentationUs, ptsTicks }, presentationIndex) => [
    id, { frameId: id, ordinal, presentationIndex, presentationUs, ptsTicks },
  ]));
  const reference = ({ id }: IndexedFrame): FrameRef => references.get(id)!;
  return {
    source, frames,
    sampleCourtFrames: () => selectCourtFrames(frames).map(reference),
    sampleFrames: (periodUs) => selectAvcFrames(frames, periodUs).map(reference),
    fitCourt: (selected, signal) => detectCourt(media, signal, selected),
    projectNet(court) {
      const toCourt = calibrateCourt(court.corners);
      const toSource = toCourt && invertMatrix3(toCourt);
      return toSource ? estimateCourtNet(toSource, source.width, source.height) : undefined;
    },
    prepareFrames: (...args) => mediaOutcome(() => players.prepare(...args)),
    detectPlayers: (...args) => mediaOutcome(() => players.detect(...args)),
    trackPlayers(court, alignedDetections, startUs, endUs) {
      const tracker = createPlayerTracker(court.corners, startUs, { netY: court.netY });
      if (!tracker) return { status: 'unavailable', reason: 'insufficient-evidence' };
      for (const detection of alignedDetections) tracker.addFrame(detection);
      return tracker.snapshot(endUs, true);
    },
    detectShuttle: (...args) => mediaOutcome(() => detectShuttleCandidates(media, ...args)),
    trackShuttle: trackShuttleCandidates,
    readAudioTransients: (signal) => readAudioTransients(media.recording, signal),
    detectContacts: contactsFromShuttleTrack,
    segmentRallies: ralliesFromShuttleTrack,
    analyzeActivePlay: (court, publish, signal) => analyzeActivePlay(media, court, publish, signal),
    dispose: () => players.dispose(),
  };
}

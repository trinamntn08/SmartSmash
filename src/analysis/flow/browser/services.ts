import type { BadmintonStageHost, DetectedCourt, FlowOutcome, FrameRef, IndexedFrame } from '../../badminton';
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
import { detectYoloContactCandidates } from './yolo-contacts';
import { recordingSource } from './recording';
import { detectYoloPlayers, detectYoloShuttle } from './yolo-detectors';
import { detectTemporalShuttle } from './temporal-detector';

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
  // Contact geometry uses the scale of the shuttle workers, which analyse frames at a long edge of at most 960 px.
  const shuttleScale = Math.min(1, 960 / Math.max(source.width, source.height));
  const openPlayerTracker = (court: DetectedCourt, startUs: number) => createPlayerTracker(court.corners, startUs, { netY: court.netY });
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
    detectPlayersStream: (...args) => mediaOutcome(() => players.detectStream(...args)),
    detectYoloPlayers: (...args) => mediaOutcome(() => detectYoloPlayers(media, ...args)),
    openPlayerTracker,
    trackPlayers(court, alignedDetections, startUs, endUs) {
      const tracker = openPlayerTracker(court, startUs);
      if (!tracker) return { status: 'unavailable', reason: 'insufficient-evidence' };
      for (const detection of alignedDetections) tracker.addFrame(detection);
      return tracker.snapshot(endUs, true);
    },
    detectShuttle: (...args) => mediaOutcome(() => detectShuttleCandidates(media, ...args)),
    detectYoloShuttle: (...args) => mediaOutcome(() => detectYoloShuttle(media, ...args)),
    detectTemporalShuttle: (...args) => mediaOutcome(() => detectTemporalShuttle(media, ...args)),
    trackShuttle: (points) => trackShuttleCandidates(points, source.width),
    detectContactCandidates: (...args) => mediaOutcome(() => detectYoloContactCandidates(media, ...args)),
    readAudioTransients: (signal) => readAudioTransients(media.recording, signal),
    detectContacts: (flight, tracked, audio) => contactsFromShuttleTrack(flight, tracked, audio, shuttleScale),
    segmentRallies: ralliesFromShuttleTrack,
    analyzeActivePlay: (court, publish, signal) => analyzeActivePlay(media, court, publish, signal),
    dispose: () => players.dispose(),
  };
}

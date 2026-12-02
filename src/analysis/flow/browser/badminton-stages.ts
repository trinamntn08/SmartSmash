import { finitePoint, invertMatrix3 } from '../../../geometry/projective';
import type { PresentationReviewMedia } from '../../../media/contracts';
import { readAudioTransients } from '../../../media/audio-transients';
import { MediaError } from '../../../media/media-error';
import type { IndexedFrame } from '../../../measurement/contracts';
import { calibrateCourt } from '../../court/court-geometry';
import { estimateCourtNet } from '../../court/court-net';
import { contactsFromShuttleTrack, ralliesFromShuttleTrack } from '../../rally/flow-events';
import { analyzeActivePlay } from '../../rally/analyze-active-play';
import type { ActivePlayAnalysis } from '../../rally/active-play';
import { detectShuttleCandidates, trackShuttleCandidates } from '../../rally/shuttle-flow';
import type { FrameRef } from '../contracts';
import { defineNode, numberSettings } from '../registry';

const emptySettings = numberSettings();

export function badmintonStages(recording: () => {
  readonly media: PresentationReviewMedia;
  readonly indexedFrames: (refs: readonly FrameRef[]) => readonly IndexedFrame[];
}) {
  return [
    defineNode({
      id: 'net.detect', version: 1, inputs: { court: { schema: 'court-fit@1' } }, output: { port: 'net', schema: 'net-evidence@1' },
      algorithms: {
        'court-guided-net': { version: 1, settings: emptySettings, run({ court }) {
          return court.net ? { status: 'ok', value: { kind: 'observed', points: court.net, floorYM: court.netY ?? null } }
            : { status: 'insufficient-evidence', reason: 'Visible posts and tape could not be established.' };
        } },
        'projected-net': { version: 1, settings: emptySettings, run({ court }) {
          const { width, height } = recording().media.geometry;
          const toCourt = calibrateCourt(court.corners);
          const toSource = toCourt && invertMatrix3(toCourt);
          const points = toSource && estimateCourtNet(toSource, width, height);
          return points ? { status: 'ok', value: { kind: 'estimated', points, floorYM: null } }
            : { status: 'insufficient-evidence', reason: 'The fitted geometry could not project a usable net.' };
        } },
      },
    }),
    defineNode({
      id: 'shuttle.detect', version: 1,
      inputs: { frames: { schema: 'frame-plan@1' }, court: { schema: 'court-fit@1' } },
      output: { port: 'candidates', schema: 'shuttle-candidates@1' },
      algorithms: { 'bright-motion': {
        version: 1, settings: numberSettings({ maxCandidates: { defaultValue: 12, min: 1, max: 34, integer: true } }),
        async run({ frames, court }, params, { signal, onProgress }) {
          if (!frames.shuttle?.length) return { status: 'unsupported-input', reason: 'Enable shuttle frame sampling in the frame plan.' };
          const { media, indexedFrames } = recording();
          const { width, height } = media.geometry;
          const selected = indexedFrames(frames.shuttle);
          const limit = Number(params.maxCandidates);
          const rows = await detectShuttleCandidates(media, court, selected, limit, signal, onProgress).catch((error: unknown) => {
            if (error instanceof MediaError) return error;
            throw error;
          });
          if (rows instanceof MediaError) return { status: 'unsupported-input', reason: rows.issue.message };
          if (rows.length !== selected.length || rows.some(({ frameId, timeUs, candidates, offset, cutBefore }, index) =>
            frameId !== selected[index].id || timeUs !== selected[index].presentationUs || typeof cutBefore !== 'boolean'
            || (offset !== null && !finitePoint(offset)) || candidates.length > limit || candidates.some(({ point, strength }) =>
              !finitePoint(point) || point.x < 0 || point.x >= width || point.y < 0 || point.y >= height
              || !Number.isFinite(strength) || strength < 0))) throw new Error('Invalid shuttle candidate evidence.');
          return { status: 'ok', value: rows };
        },
      } },
    }),
    defineNode({
      id: 'shuttle.track', version: 1, inputs: { candidates: { schema: 'shuttle-candidates@1' } },
      output: { port: 'tracks', schema: 'shuttle-tracks@1' },
      algorithms: { 'observed-paths': { version: 1, settings: emptySettings,
        run({ candidates }) {
          const samples = trackShuttleCandidates(candidates);
          return samples.some(({ point }) => point) ? { status: 'ok', value: samples }
            : { status: 'insufficient-evidence', reason: 'No continuous shuttle path could be identified.' };
        },
      } },
    }),
    defineNode({
      id: 'audio.transients', version: 1, inputs: { source: { schema: 'recording@1' } },
      output: { port: 'transients', schema: 'audio-transients@1' },
      algorithms: { 'aac-transients': { version: 1, settings: emptySettings,
        async run(_input, _params, { signal }) {
          const times = await readAudioTransients(recording().media.recording, signal);
          return times.length ? { status: 'ok', value: times }
            : { status: 'insufficient-evidence', reason: 'No synchronized AAC transients were found.' };
        },
      } },
    }),
    defineNode({
      id: 'contact.detect', version: 1, inputs: {
        flight: { schema: 'shuttle-tracks@1' }, players: { schema: 'player-tracks@1', optional: true },
        audio: { schema: 'audio-transients@1', optional: true },
      }, output: { port: 'events', schema: 'contact-events@1' },
      algorithms: { 'player-and-audio-turns': { version: 1, settings: emptySettings,
        run({ flight, players, audio }) {
          if (players?.result.status !== 'tracked' || !audio?.length) return {
            status: 'insufficient-evidence', reason: 'This contact variant requires nearby tracked players and synchronized audio.',
          };
          const { width, height } = recording().media.geometry;
          return { status: 'ok', value: contactsFromShuttleTrack(flight, players.result, audio, Math.min(1, 960 / Math.max(width, height))) };
        },
      } },
    }),
    defineNode({
      id: 'rally.segment', version: 1, inputs: {
        flight: { schema: 'shuttle-tracks@1' }, contacts: { schema: 'contact-events@1', optional: true },
      }, output: { port: 'intervals', schema: 'rally-intervals@1' },
      algorithms: { 'supported-shuttle-intervals': { version: 1, settings: emptySettings,
        run({ flight, contacts }) {
          const analysis = ralliesFromShuttleTrack(flight, contacts);
          return analysis.intervals.length ? { status: 'ok', value: analysis }
            : { status: 'insufficient-evidence', reason: 'There is too little continuous shuttle evidence to segment play.' };
        },
      } },
    }),
    defineNode({
      id: 'rally.reference', version: 1, inputs: { source: { schema: 'recording@1' }, court: { schema: 'court-fit@1' } },
      output: { port: 'intervals', schema: 'rally-intervals@1' },
      algorithms: { 'existing-visual-evidence': { version: 1, settings: emptySettings,
        async run({ court }, _params, { signal }) {
          let completed: ActivePlayAnalysis | undefined;
          await analyzeActivePlay(recording().media, court, (snapshot) => { if (snapshot.complete) completed = snapshot; }, signal);
          return completed ? { status: 'ok', value: completed }
            : { status: 'insufficient-evidence', reason: 'The reference worker yielded no completed intervals.' };
        },
      } },
    }),
  ];
}

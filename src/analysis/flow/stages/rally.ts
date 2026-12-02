import { readAudioTransients } from '../../../media/audio-transients';
import { analyzeActivePlay } from '../../rally/analyze-active-play';
import type { ActivePlayAnalysis } from '../../rally/active-play';
import { contactsFromShuttleTrack, ralliesFromShuttleTrack } from '../../rally/flow-events';
import type { RecordingProvider } from '../browser/recording';
import { defineNode, numberSettings } from '../registry';

const emptySettings = numberSettings();

export function rallyStages(recording: RecordingProvider) {
  return [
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

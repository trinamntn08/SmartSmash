import { defineNode, noSettings } from '../define-node.js';
import type { RecordingProvider } from '../host.js';
import type { ActivePlayAnalysis } from '../ports.js';
import { detectVisualContacts } from '../shots.js';

export const audioTransients = defineNode.contract({
  id: 'audio.transients', version: 1, title: 'Detect audio transients', inputs: { source: { schema: 'recording@1' } },
  output: { port: 'transients', schema: 'audio-transients@1' },
  algorithms: { 'aac-transients': { version: 1, title: 'AAC transient detection', settings: noSettings } },
});

export const contactDetect = defineNode.contract({
  id: 'contact.detect', version: 1, title: 'Detect contacts', inputs: {
    flight: { schema: 'shuttle-tracks@1' }, players: { schema: 'player-tracks@1', optional: true },
    audio: { schema: 'audio-transients@1', optional: true },
    cues: { schema: 'contact-candidates@1', optional: true }, court: { schema: 'court-fit@1', optional: true },
    play: { schema: 'rally-intervals@1', optional: true },
  }, output: { port: 'events', schema: 'contact-events@1' },
  algorithms: {
    'player-and-audio-turns': { version: 1, title: 'Flight turns, players and audio', settings: noSettings },
    'visual-turns': { version: 1, title: 'Visual flight changes', settings: noSettings },
    'cue-fusion': { version: 1, title: 'Flight with optional player, motion and audio cues', settings: noSettings },
  },
});

export const rallySegment = defineNode.contract({
  id: 'rally.segment', version: 1, title: 'Segment rallies', inputs: {
    flight: { schema: 'shuttle-tracks@1' }, contacts: { schema: 'contact-events@1', optional: true },
  }, output: { port: 'intervals', schema: 'rally-intervals@1' },
  algorithms: { 'supported-shuttle-intervals': { version: 1, title: 'Shuttle flight intervals', settings: noSettings } },
});

export const rallyReference = defineNode.contract({
  id: 'rally.reference', version: 1, title: 'Estimate active play',
  inputs: { source: { schema: 'recording@1' }, court: { schema: 'court-fit@1' } },
  output: { port: 'intervals', schema: 'rally-intervals@1' },
  algorithms: { 'existing-visual-evidence': { version: 1, title: 'Visual active-play analysis', settings: noSettings } },
});

export function rallyStages(recording: RecordingProvider) {
  return [
    audioTransients.implement({
      async 'aac-transients'(_input, _params, { signal }) {
        const times = await recording().readAudioTransients(signal);
        return times.length ? { status: 'ok', value: times }
          : { status: 'insufficient-evidence', reason: 'No synchronized AAC transients were found.' };
      },
    }),
    contactDetect.implement({
      'visual-turns'(input, _, { source }) {
        return { status: 'ok', value: detectVisualContacts(input, source.width, false) };
      },
      'cue-fusion'(input, _, { source }) {
        return { status: 'ok', value: detectVisualContacts(input, source.width, true) };
      },
      'player-and-audio-turns'({ flight, players, audio }) {
        if (players?.result.status !== 'tracked' || !audio?.length) return {
          status: 'insufficient-evidence', reason: 'This contact variant requires nearby tracked players and synchronized audio.',
        };
        return { status: 'ok', value: recording().detectContacts(flight, players.result, audio) };
      },
    }),
    rallySegment.implement({
      'supported-shuttle-intervals'({ flight, contacts }) {
        const analysis = recording().segmentRallies(flight, contacts);
        return analysis.intervals.length ? { status: 'ok', value: analysis }
          : { status: 'insufficient-evidence', reason: 'There is too little continuous shuttle evidence to segment play.' };
      },
    }),
    rallyReference.implement({
      async 'existing-visual-evidence'({ court }, _params, { signal }) {
        let completed: ActivePlayAnalysis | undefined;
        await recording().analyzeActivePlay(court, (snapshot) => { if (snapshot.complete) completed = snapshot; }, signal);
        return completed ? { status: 'ok', value: completed }
          : { status: 'insufficient-evidence', reason: 'The reference worker yielded no completed intervals.' };
      },
    }),
  ];
}

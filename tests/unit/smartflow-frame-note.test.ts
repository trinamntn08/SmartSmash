import { expect, it } from 'vitest';
import { frameNote, videoSeconds, type FrameNoteInput } from '../../src/rd-pipeline/frame-note';

const offset = { x: 0, y: 0 };
const box = {};
const quiet: FrameNoteInput = {
  stepReason: undefined, branchNote: undefined, playing: false, contract: undefined, contactCandidates: undefined,
  frame: { id: 'f2', presentationUs: 2_000_000 }, sampleFrameIds: undefined, detection: undefined,
  trackingInProgress: false, trackedEndUs: undefined, detectorId: undefined, detectorStatus: undefined,
  detectorReason: undefined, latestDetectionUs: undefined, playersOnFrame: false,
};
const note = (changes: Partial<FrameNoteInput> = {}) => frameNote({ ...quiet, ...changes });

/** Everything a later note needs, so an earlier note is the only reason it stays hidden. */
const busy: Partial<FrameNoteInput> = {
  trackingInProgress: true, trackedEndUs: 1_500_000, detectorId: 'people', detectorStatus: 'running',
  detectorReason: 'The detector model is loading.', latestDetectionUs: 1_250_000, sampleFrameIds: new Set(['f1']),
};

it('prints video time in seconds with millisecond precision', () => {
  expect(videoSeconds(0)).toBe('0.000');
  expect(videoSeconds(1_234_567)).toBe('1.235');
  expect(videoSeconds(61_500_000)).toBe('61.500');
});

it('says nothing when the step and the frame have nothing to report', () => {
  expect(note()).toBeUndefined();
  expect(note({ frame: null })).toBeUndefined();
});

it('shows the reason of the selected step before any other note', () => {
  expect(note({ ...busy, stepReason: 'The court was not found.', branchNote: 'Select a Player detection step to see boxes for its branch.',
    playing: true, contract: 'player.track' })).toBe('The court was not found.');
});

it('shows the branch note when the step has no reason', () => {
  expect(note({ ...busy, branchNote: 'Select a Player detection step to see boxes for its branch.', playing: true, contract: 'frames.prepare' }))
    .toBe('Select a Player detection step to see boxes for its branch.');
});

it('lets later notes apply to an empty step reason, which still replaces the branch note', () => {
  expect(note({ stepReason: '', branchNote: 'Select a Player tracking step to see labels for its branch.' })).toBe('');
  expect(note({ stepReason: '', playing: true, contract: 'player.detect' })).toBe('Pause to inspect frame details.');
});

it('asks to pause while a step other than the recording plays', () => {
  expect(note({ ...busy, playing: true, contract: 'contact.candidates', contactCandidates: 0 })).toBe('Pause to inspect frame details.');
  expect(note({ playing: true, contract: 'player.detect', frame: null })).toBe('Pause to inspect frame details.');
  expect(note({ playing: true, contract: 'recording.input' })).toBeUndefined();
  expect(note({ playing: true })).toBeUndefined();
});

it('describes the contact scan of a contact candidates step', () => {
  const contacts = { ...busy, contract: 'contact.candidates' };
  expect(note({ ...contacts, contactCandidates: 0 })).toBe('No contact candidates found.');
  expect(note({ ...contacts, contactCandidates: 1 })).toBe('1 contact candidate in this scan.');
  expect(note({ ...contacts, contactCandidates: 3 })).toBe('3 contact candidates in this scan.');
  expect(note({ ...contacts, contactCandidates: 3, frame: null })).toBe('3 contact candidates in this scan.');
  expect(note({ ...contacts, contactCandidates: 3, sampleFrameIds: new Set(['f1', 'f2']) }))
    .toBe('Possible racket–shuttle contact on this frame.');
});

it('leaves the contact scan out until the step has a result and for other steps', () => {
  expect(note({ contract: 'contact.candidates' })).toBeUndefined();
  expect(note({ contract: 'contact.detect', contactCandidates: 3 })).toBeUndefined();
});

it('reports how far player tracking has come while it runs', () => {
  const tracking = { ...busy, trackedEndUs: undefined };
  expect(note({ ...tracking, contract: 'player.track' })).toBe('Collecting detections to identify near-side players.');
  expect(note({ ...busy, contract: 'player.track' })).toBe('Player tracking has reached 1.500 s.');
  expect(note({ ...busy, contract: 'replay.output' })).toBe('Player tracking has reached 1.500 s.');
});

it('keeps the tracking note for frames that tracking has not reached and that show no boxes', () => {
  const tracking = { trackingInProgress: true, trackedEndUs: 1_500_000 };
  expect(note({ ...tracking, frame: { id: 'f1', presentationUs: 1_500_000 } })).toBeUndefined();
  expect(note({ ...tracking, frame: null })).toBeUndefined();
  expect(note({ ...tracking, detection: { boxes: [box], offset } })).toBe('1 person box on this frame.');
  expect(note({ ...tracking, detection: { boxes: [], offset } })).toBe('Player tracking has reached 1.500 s.');
  expect(note({ ...tracking, detection: { boxes: [box], offset: null } })).toBe('Player tracking has reached 1.500 s.');
  expect(note({ trackingInProgress: true, contract: 'replay.output' })).toBeUndefined();
  expect(note({ trackingInProgress: false, trackedEndUs: 1_500_000 })).toBeUndefined();
});

it('reports how far player detection has come on a frame without a sample', () => {
  const detecting = { ...busy, trackingInProgress: false };
  expect(note({ ...detecting, latestDetectionUs: undefined })).toBe('Waiting for the first player detection sample.');
  expect(note({ ...detecting, detectorStatus: 'waiting', latestDetectionUs: undefined })).toBe('Waiting for the first player detection sample.');
  expect(note(detecting)).toBe('Player detection has reached 1.250 s.');
  expect(note({ ...detecting, detectorStatus: 'waiting' })).toBe('Player detection has reached 1.250 s.');
});

it('moves past the detection progress once the frame is covered or the detector has stopped', () => {
  const detecting = { detectorId: 'people', detectorStatus: 'running', latestDetectionUs: 2_000_000 };
  expect(note(detecting)).toBe('Person boxes are available on detection samples only.');
  expect(note({ ...detecting, latestDetectionUs: 1_250_000, detectorStatus: 'complete' })).toBe('Person boxes are available on detection samples only.');
  expect(note({ ...detecting, latestDetectionUs: 1_250_000, detection: { boxes: [], offset } })).toBe('0 person boxes on this frame.');
  expect(note({ ...detecting, latestDetectionUs: undefined, frame: null })).toBeUndefined();
});

it('describes the detection sample on the frame', () => {
  const sampled = { ...busy, trackingInProgress: false };
  expect(note({ ...sampled, detection: { boxes: [box, box], offset: null } })).toBe('Court alignment was unavailable for this sample.');
  expect(note({ ...sampled, detection: { boxes: [], offset } })).toBe('0 person boxes on this frame.');
  expect(note({ ...sampled, detection: { boxes: [box], offset } })).toBe('1 person box on this frame.');
  expect(note({ ...sampled, detection: { boxes: [box, box], offset } })).toBe('2 person boxes on this frame.');
});

it('explains a frame between the detection samples of the branch', () => {
  const between = { detectorId: 'people', sampleFrameIds: new Set(['f1']) };
  expect(note({ ...between, detectorReason: 'The detector model is loading.', playersOnFrame: true })).toBe('The detector model is loading.');
  expect(note({ ...between, playersOnFrame: true })).toBe('Player positions are interpolated between tracked samples.');
  expect(note(between)).toBe('Person boxes are available on detection samples only.');
  expect(note({ ...between, frame: null })).toBeUndefined();
  expect(note({ detectorReason: 'The detector model is loading.', playersOnFrame: true })).toBeUndefined();
});

it('says when the selected step has no sample on the frame', () => {
  expect(note({ sampleFrameIds: new Set(['f1']) })).toBe('The selected step has no sample on this frame.');
  expect(note({ sampleFrameIds: new Set() })).toBe('The selected step has no sample on this frame.');
  expect(note({ sampleFrameIds: new Set(['f1', 'f2']) })).toBeUndefined();
  expect(note({ sampleFrameIds: new Set(['f1']), frame: null })).toBeUndefined();
  expect(note({ detectorId: 'people', detectorReason: '', sampleFrameIds: new Set(['f1']) })).toBe('The selected step has no sample on this frame.');
});

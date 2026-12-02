import {
  automaticReplay, automaticReplayStages, createBadmintonRunner,
  fullBadmintonFlow, nearSideFlow, validateAnalysisFlow, type AutomaticReplayHost,
} from '../../src/analysis/badminton/index.js';

for (const preset of [nearSideFlow, fullBadmintonFlow]) {
  const errors = validateAnalysisFlow(preset);
  if (errors.length) throw new Error(errors.join('\n'));
}

let fits = 0;
const host: AutomaticReplayHost = {
  source: { sourceSha256: 'a'.repeat(64), trackId: 1, byteLength: 1, framingId: 'test', width: 10, height: 10,
    codec: 'fixture', playbackOffsetUs: 0, timeBase: { numerator: 1, denominator: 1 } },
  frames: [],
  async detectCourt() { fits++; return { status: 'unavailable', reason: 'ambiguous-court' }; },
  async trackPlayers() { throw new Error('Requires a court.'); },
  async analyzeActivePlay() { throw new Error('Requires a court.'); },
};
const stages = automaticReplayStages(host, () => {});
const replay = createBadmintonRunner(new Map(stages.map(node => [node.id, node])), host, {});
const analysis = await replay.run(automaticReplay, () => {});
if (fits !== 1 || analysis.phase !== 'complete' || analysis.court?.status !== 'unavailable'
  || analysis.court.reason !== 'ambiguous-court' || analysis.replay?.hasCourt !== false) throw new Error('Badminton replay failed.');
replay.dispose();

import { describe, expect, it, vi } from 'vitest';
import {
  analysisFlowCatalog, createBadmintonRunner, createStageRegistry, fullBadmintonFlow, nearSideFlow, validateAnalysisFlow,
  type ActivePlayAnalysis, type AutomaticCourtResult, type BadmintonStageHost, type DetectedCourt, type FlowGraph, type FlowSource,
  type FlowRun, type FrameRef,
  type IndexedFrame, type PlayerDetectionSample, type PlayerFrameEvidence, type ShuttleCandidateSample, type TrackResult,
} from '../../src/analysis/badminton';
import { indexedFrames } from '../../src/analysis/badminton/host';
import { edge, node } from '../../src/analysis/badminton/graph';
import { sameFrames, verifyBoxes, verifyFrameEvidence, verifyShuttleCandidates } from '../../src/analysis/badminton/stages/verify';
import { createPlayerTracker } from '../../src/analysis/players/assemble-player-tracks';

const source: FlowSource = {
  sourceSha256: 'b'.repeat(64), trackId: 1, byteLength: 1000, framingId: 'framing', codec: 'avc1.640028',
  width: 320, height: 240, playbackOffsetUs: 0, timeBase: { numerator: 1, denominator: 10 },
};
// Eleven frames, 100 ms apart, cover the one second that player tracking needs.
const frames: readonly IndexedFrame[] = Array.from({ length: 11 }, (_, ordinal) => ({
  id: `frame-${ordinal}`, ordinal, ptsTicks: ordinal, dtsTicks: ordinal, durationTicks: 1, presentationUs: ordinal * 100_000,
  sync: ordinal === 0, exposure: 'distinct', captureUs: null, segmentId: null, issues: [],
}));
const reference = ({ id, ordinal, presentationUs, ptsTicks }: IndexedFrame): FrameRef =>
  ({ frameId: id, ordinal, presentationIndex: ordinal, presentationUs, ptsTicks });
const evidenceFor = (selected: readonly IndexedFrame[]): PlayerFrameEvidence[] =>
  selected.map(({ id, presentationUs }) => ({ frameId: id, timeUs: presentationUs, offset: { x: 0, y: 0 }, cutBefore: false }));
const detected: DetectedCourt = {
  status: 'detected', corners: [{ x: 10, y: 230 }, { x: 310, y: 230 }, { x: 250, y: 60 }, { x: 70, y: 60 }], lines: [],
  netY: 6.7, net: [{ x: 40, y: 150 }, { x: 40, y: 110 }, { x: 280, y: 110 }, { x: 280, y: 150 }],
};
const rallies: ActivePlayAnalysis = {
  schemaVersion: 1, complete: true, reviewedThroughUs: 1_000_000, gaps: [], timeBasis: 'presentation-only',
  intervals: [{
    start: { timeUs: 0, frameId: 'frame-0', confidence: 'medium', evidence: [] },
    end: { timeUs: 900_000, frameId: 'frame-9', confidence: 'medium', evidence: [] },
    durationSeconds: 0.9, realDurationSeconds: null, completeness: 'partial', gaps: [],
  }],
};

function fakeHost(court: AutomaticCourtResult = detected) {
  const host = {
    source, frames,
    sampleCourtFrames: () => [frames[0], frames[5], frames[10]].map(reference),
    sampleFrames: (periodUs: number) => frames.filter((_, index) => index % Math.max(1, Math.round(periodUs / 100_000)) === 0).map(reference),
    fitCourt: vi.fn(async () => court),
    projectNet: () => detected.net,
    prepareFrames: vi.fn(async (_court: DetectedCourt, selected: readonly IndexedFrame[]) => ({ status: 'ok' as const, value: evidenceFor(selected) })),
    detectPlayers: vi.fn(async (_court: DetectedCourt, selected: readonly IndexedFrame[]) => ({
      status: 'ok' as const,
      value: evidenceFor(selected).map((row): PlayerDetectionSample => ({
        ...row, boxes: [{ x: 100, y: 80, width: 40, height: 120, score: 0.9, eligible: true }],
        players: [{ groundPx: { x: 120, y: 200 }, confidence: 0.9, shirt: null }],
      })),
    })),
    trackPlayers: vi.fn((_court: DetectedCourt, detections: readonly PlayerDetectionSample[], startUs: number, endUs: number) => ({
      status: 'tracked' as const, startUs, endUs,
      tracks: { toSource: null, tracks: [{ id: 'p1', name: 'Player 1', edges: [],
        marks: detections.map(({ timeUs }) => ({ time: timeUs, pointPx: { x: 120, y: 200 }, pointM: { x: 3, y: 3 } })) }] },
    })),
    detectShuttle: vi.fn(async (_court: DetectedCourt, selected: readonly IndexedFrame[]) => ({
      status: 'ok' as const,
      value: evidenceFor(selected).map((row): ShuttleCandidateSample => ({ ...row, candidates: [{ point: { x: 160, y: 90 }, strength: 3 }] })),
    })),
    trackShuttle: (candidates: readonly ShuttleCandidateSample[]) =>
      candidates.map(({ candidates: found, ...row }) => ({ ...row, point: found[0].point, segment: 0 })),
    readAudioTransients: vi.fn(async () => [300_000]),
    detectContacts: vi.fn(() => []),
    segmentRallies: () => rallies,
    analyzeActivePlay: async () => {},
  } satisfies BadmintonStageHost;
  return host;
}

function open(court?: AutomaticCourtResult) {
  const host = fakeHost(court);
  const runner = createBadmintonRunner(createStageRegistry(() => host), { source, frames }, {}, { inspection: true });
  return { host, runner };
}

describe('stage catalog', () => {
  it('lists every stage the registry can run, in the same order', () => {
    const registry = createStageRegistry(() => { throw new Error('Listing stages must not open a recording.'); });
    expect(analysisFlowCatalog.map(({ contract }) => contract.id)).toEqual([...registry.keys()]);
    for (const { contract, algorithms, inputs, output } of analysisFlowCatalog) {
      const definition = registry.get(contract.id)!;
      expect([definition.version, definition.inputs, definition.output]).toEqual([contract.version, inputs, output]);
      expect([...definition.algorithms].map(([id, { version }]) => ({ id, version }))).toEqual(algorithms.map(({ ref }) => ref));
    }
    expect(validateAnalysisFlow(nearSideFlow)).toEqual([]);
    expect(validateAnalysisFlow(fullBadmintonFlow)).toEqual([]);
  });
});

describe('experimental contact candidates', () => {
  const context = { source, frames, signal: new AbortController().signal, onProgress() {} };
  const host = fakeHost();
  const mode = 'yolo-pose-shuttle';

  it('uses the frame plan, supplies a dense fallback, and preserves each candidate frame ID', async () => {
    const detectContactCandidates = vi.fn(async () => ({ status: 'ok' as const, value: [frames[2].presentationUs] }));
    const sampleFrames = vi.fn(host.sampleFrames);
    const stage = createStageRegistry(() => ({ ...host, sampleFrames, detectContactCandidates }))
      .get('contact.candidates')!.algorithms.get(mode)!;
    const planned = [frames[1], frames[2]];
    const input = { court: [], players: [] };
    const expected = { status: 'ok', value: [{ frameId: frames[2].id, timeUs: frames[2].presentationUs }] };
    // The runner passes each step its resolved settings, so the fallback period is always present.
    const defaults = stage.settings({});
    expect(defaults).toEqual({ fallbackPeriodUs: 32_000 });
    expect(await stage.run({ frames: { ...input, shuttle: planned.map(reference) } }, defaults, context)).toEqual(expected);
    expect(detectContactCandidates).toHaveBeenCalledWith(planned, mode, context.signal, context.onProgress);
    expect(sampleFrames).not.toHaveBeenCalled();
    expect(await stage.run({ frames: input }, defaults, context)).toEqual(expected);
    expect(sampleFrames).toHaveBeenLastCalledWith(32_000);
    expect(await stage.run({ frames: input }, stage.settings({ fallbackPeriodUs: 200_000 }), context)).toEqual(expected);
    expect(sampleFrames).toHaveBeenLastCalledWith(200_000);
    expect(() => stage.settings({ fallbackPeriodUs: 0 })).toThrow('fallbackPeriodUs must be an integer from 1 to 10000000.');
    detectContactCandidates.mockResolvedValueOnce({ status: 'ok', value: [frames[0].presentationUs] });
    await expect(stage.run({ frames: { ...input, shuttle: planned.map(reference) } }, defaults, context))
      .rejects.toThrow('sampled frames');
  });

  it('reports an unavailable inference host without affecting the other algorithms', async () => {
    const stage = createStageRegistry(() => host).get('contact.candidates')!.algorithms.get(mode)!;
    expect(await stage.run({ frames: { court: [], players: [] } }, {}, context))
      .toMatchObject({ status: 'unsupported-input' });
  });
});

describe('running the presets with a deterministic host', () => {
  it('streams supported tracks, waits across a cut, and retracts them when coverage drops', async () => {
    const timeline = Array.from({ length: 41 }, (_, i) => ({
      ...frames[0], id: `source-${i}`, ordinal: i, ptsTicks: i * 2, presentationUs: i * 200_000,
    }));
    const detections = evidenceFor(timeline).map((row, i): PlayerDetectionSample => ({
      ...row, cutBefore: i === 6, offset: i === 32 ? null : row.offset, boxes: [],
      players: i < 6 || i >= 31 ? [{ groundPx: { x: 120, y: 200 }, confidence: .9, shirt: [.2, .8, .2] }] : [],
    }));
    const openTracker = (court: DetectedCourt, start: number) => createPlayerTracker(court.corners, start, { netY: court.netY })!;
    const host: BadmintonStageHost = {
      ...fakeHost(), frames: timeline, openPlayerTracker: vi.fn(openTracker),
      trackPlayers(court, aligned, start, end) {
        const tracker = openTracker(court, start);
        for (const row of aligned) tracker.addFrame(row);
        return tracker.snapshot(end, true);
      },
    };
    const algorithm = createStageRegistry(() => host, { progressiveTracking: true })
      .get('player.track')!.algorithms.get('near-side-identity')!;
    const base = { source, frames: timeline, signal: new AbortController().signal, onProgress() {} };
    const updates: TrackResult[] = [];
    const incremental = await algorithm.run({ court: detected, detections: detections.slice(0, 5) }, {}, {
      ...base, publishPartial: (tracks) => updates.push(tracks as TrackResult),
      async *inputUpdates() {
        yield detections.slice(0, 5);
        expect(updates).toHaveLength(0);
        yield detections.slice(0, 6);
        expect(updates.at(-1)?.result).toMatchObject({ status: 'tracked', endUs: 1_000_000 });
        expect(updates.at(-1)?.sourceFrames.map(({ frameId }) => frameId)).toEqual(timeline.slice(0, 6).map(({ id }) => id));
        yield detections.slice(0, 13);
        expect(updates.at(-1)?.result).toMatchObject({ status: 'tracked', endUs: 1_000_000 });
        yield detections.slice(0, 31);
        expect(updates.at(-1)).toEqual({ result: { status: 'unavailable', reason: 'insufficient-evidence' }, sourceFrames: [] });
        yield detections;
      },
    });
    expect(host.openPlayerTracker).toHaveBeenCalledOnce();
    expect(incremental).toEqual(await algorithm.run({ court: detected, detections }, {}, base));
    expect(incremental.status).toBe('insufficient-evidence');

    const observed = detections.map((row) => ({ ...row, cutBefore: false, players: detections[0].players }));
    const continued = await algorithm.run({ court: detected, detections: observed.slice(0, 6) }, {}, {
      ...base, publishPartial() {}, async *inputUpdates() { yield observed.slice(0, 6); yield observed; },
    });
    expect(continued).toMatchObject({ status: 'ok', value: { result: { status: 'tracked', endUs: 8_000_000 } } });
    expect(continued).toEqual(await algorithm.run({ court: detected, detections: observed }, {}, base));
  });

  it.each([nearSideFlow, fullBadmintonFlow])('detects an aligned prefix while preparation runs in $id', async (graph) => {
    const batchHost = fakeHost();
    const finishAlignment = Promise.withResolvers<void>();
    const host: BadmintonStageHost = {
      ...batchHost,
      async prepareFrames(_court, selected, _period, _signal, _progress, publish) {
        const rows = evidenceFor(selected);
        publish!(rows.slice(0, 2));
        await finishAlignment.promise;
        publish!(rows.slice(2));
        return { status: 'ok', value: rows };
      },
      async detectPlayersStream(court, selected, batches, _settings, _signal, _progress, publish) {
        const detections: PlayerDetectionSample[] = [];
        for await (const batch of batches) {
          const output = await batchHost.detectPlayers(court, selected.slice(detections.length, detections.length + batch.length));
          publish!(output.value);
          detections.push(...output.value);
        }
        return { status: 'ok', value: detections };
      },
    };
    const runner = createBadmintonRunner(createStageRegistry(() => host, { progressivePlayers: true }),
      { source, frames }, {}, { inspection: true, streaming: true });
    const updates: FlowRun[] = [];
    const running = runner.run(graph, (snapshot) => updates.push(snapshot));
    try {
      await expect.poll(() => updates.some((snapshot) => snapshot.detections?.length === 2
        && snapshot.nodes.find(({ id }) => id === 'alignment')?.status === 'running'
        && snapshot.nodes.find(({ id }) => id === 'people')?.status === 'running')).toBe(true);
      expect(batchHost.trackPlayers).not.toHaveBeenCalled();
    } finally { finishAlignment.resolve(); }
    const completed = await running;
    const baseline = await open().runner.run(graph, () => {});
    expect(completed.phase).toBe('complete');
    expect(completed.detections).toEqual(baseline.detections);
    expect(completed.players).toEqual(baseline.players);
    expect(completed.replay).toEqual(baseline.replay);
    expect((await runner.run(graph, () => {})).nodes.every(({ status }) => status === 'reused')).toBe(true);
  });

  it('completes the near-side preset and projects the replay branch', async () => {
    const { host, runner } = open();
    const run = await runner.run(nearSideFlow, () => {});
    expect(run.phase).toBe('complete');
    expect(run.nodes.map(({ id, status }) => [id, status])).toEqual(nearSideFlow.nodes.map(({ id }) => [id, 'complete']));
    expect(run.framePlan?.players.map(({ presentationIndex }) => presentationIndex)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(run.court).toEqual(detected);
    expect(run.alignment).toHaveLength(6);
    expect(run.detections).toHaveLength(6);
    expect(run.players).toMatchObject({ status: 'tracked', startUs: 0, endUs: 1_000_000 });
    expect(run.trackFrames?.map(({ frameId }) => frameId)).toEqual(['frame-0', 'frame-2', 'frame-4', 'frame-6', 'frame-8', 'frame-10']);
    expect(run.replay).toEqual({ hasCourt: true, sampledThroughUs: 1_000_000, trackedThroughUs: 1_000_000 });
    // Without a connected net step, the court fit's own observation sets the near-side cutoff.
    expect(host.detectPlayers.mock.calls[0][0]).toMatchObject({ netY: 6.7 });
  });

  it('swaps YOLO detectors on wired steps and reuses the original results when switching back', async () => {
    const baseline = fakeHost();
    const host: BadmintonStageHost = {
      ...baseline,
      detectYoloPlayers: vi.fn(baseline.detectPlayers),
      detectYoloShuttle: vi.fn(baseline.detectShuttle),
    };
    const runner = createBadmintonRunner(createStageRegistry(() => host), { source, frames }, {}, { inspection: true });
    const first = await runner.run(fullBadmintonFlow, () => {});
    const graph = { ...fullBadmintonFlow, nodes: fullBadmintonFlow.nodes.map((node) => {
      if (node.id === 'people') return { ...node, algorithm: { id: 'yolo11n-pose', version: 1 } };
      if (node.id === 'shuttle') return { ...node, algorithm: { id: 'yolo11s-shuttle', version: 1 } };
      return node;
    }) };
    const swapped = await runner.run(graph, () => {});
    for (const id of ['people', 'shuttle']) {
      const current = swapped.nodes.find((node) => node.id === id)!;
      expect(current.status).toBe('complete');
      expect(current.artifactKey).not.toEqual(first.nodes.find((node) => node.id === id)?.artifactKey);
    }
    expect(swapped.nodes.find(({ id }) => id === 'court')?.status).toBe('reused');
    expect(host.detectYoloPlayers).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(),
      { id: 'yolo11n-pose', scoreThreshold: 0.28, maxResults: 5 }, expect.any(AbortSignal), expect.any(Function), undefined);
    expect(host.detectYoloShuttle).toHaveBeenCalledWith(expect.anything(), frames, 12, 0.15, expect.any(AbortSignal), expect.any(Function));
    expect((await runner.run(fullBadmintonFlow, () => {})).nodes.every(({ status }) => status === 'reused')).toBe(true);

    const legacy = await open().runner.run(graph, () => {});
    for (const id of ['people', 'shuttle']) expect(legacy.nodes.find((node) => node.id === id))
      .toMatchObject({ status: 'unavailable', reason: expect.stringContaining('does not provide YOLO') });
  });

  it('completes the full preset and takes the cutoff from the connected net', async () => {
    const { host, runner } = open();
    const run = await runner.run(fullBadmintonFlow, () => {});
    expect(run.phase).toBe('complete');
    expect(run.nodes.map(({ id, status }) => [id, status])).toEqual(
      fullBadmintonFlow.nodes.map(({ id }) => [id, id === 'contacts' ? 'unavailable' : 'complete']),
    );
    expect(run.net).toMatchObject({ kind: 'observed', floorYM: 6.7 });
    expect(run.shuttleCandidates).toHaveLength(11);
    expect(run.shuttleTracks?.every(({ segment }) => segment === 0)).toBe(true);
    expect(run.contacts).toBeUndefined();
    expect(run.rallies).toEqual(rallies);
    expect(run.replay).toMatchObject({ supportedRallies: 1 });
    expect(host.readAudioTransients).not.toHaveBeenCalled();
    expect(host.detectContacts).not.toHaveBeenCalled();

    const estimated: FlowGraph = { ...fullBadmintonFlow, nodes: fullBadmintonFlow.nodes.map((node) => node.id === 'net'
      ? { ...node, algorithm: { id: 'projected-net', version: 1 } } : node) };
    const projected = await runner.run(estimated, () => {});
    expect(projected.net).toMatchObject({ kind: 'estimated', floorYM: null });
    // An estimated net is for display, so tracking falls back to the court midpoint.
    expect(host.trackPlayers.mock.calls.at(-1)![0].netY).toBeUndefined();
  });

  it('uses synchronized audio for contacts when a saved workflow connects the transient detector', async () => {
    const { host, runner } = open();
    const graph = {
      ...fullBadmintonFlow,
      nodes: [...fullBadmintonFlow.nodes, node('audio', 'audio.transients', 'aac-transients')],
      edges: [...fullBadmintonFlow.edges, edge('recording', 'source', 'audio', 'source'), edge('audio', 'transients', 'contacts', 'audio')],
    };
    const run = await runner.run(graph, () => {});
    expect(run.nodes.find(({ id }) => id === 'contacts')?.status).toBe('complete');
    expect(host.readAudioTransients).toHaveBeenCalledOnce();
    expect(host.detectContacts).toHaveBeenCalledWith(run.shuttleTracks, run.players, [300_000]);
    expect(run.contacts).toEqual([]);
  });

  it('maps an ambiguous court to the replay court state through its code', async () => {
    const { runner } = open({ status: 'unavailable', reason: 'ambiguous-court' });
    const run = await runner.run(nearSideFlow, () => {});
    expect(run.court).toEqual({ status: 'unavailable', reason: 'ambiguous-court' });
    expect(run.nodes.find(({ id }) => id === 'court')).toMatchObject({
      status: 'unavailable', code: 'ambiguous-court', reason: 'Several court outlines fit the visible lines.',
    });
    expect(run.nodes.find(({ id }) => id === 'people')?.status).toBe('blocked');
    expect(run.replay).toMatchObject({ hasCourt: false });
  });

  it('explains an unavailable court or tracker in a sentence and keeps the cause as a code', async () => {
    const shortCourtSample = {
      ...fakeHost({ status: 'unavailable', reason: 'insufficient-evidence' }), sampleCourtFrames: () => [reference(frames[0])],
    };
    const courtRunner = createBadmintonRunner(createStageRegistry(() => shortCourtSample), { source, frames }, {});
    const withoutCourt = await courtRunner.run(nearSideFlow, () => {});
    expect(withoutCourt.nodes.find(({ id }) => id === 'court')).toMatchObject({
      code: 'insufficient-evidence', reason: 'The active court could not be identified from the sampled frames.',
    });

    const host = { ...fakeHost(), trackPlayers: () => ({ status: 'unavailable' as const, reason: 'model-unavailable' as const }) };
    const runner = createBadmintonRunner(createStageRegistry(() => host), { source, frames }, {}, { inspection: true });
    const withoutTracks = await runner.run(nearSideFlow, () => {});
    expect(withoutTracks.nodes.find(({ id }) => id === 'tracks')).toMatchObject({
      status: 'unavailable', code: 'model-unavailable', reason: 'Player tracking could not finish processing the recording.',
    });
  });

  it('explains when tracking cannot start with the fitted court', async () => {
    const host = {
      ...fakeHost(), openPlayerTracker: (court: DetectedCourt, startUs: number) => createPlayerTracker(court.corners, startUs),
    };
    const algorithm = createStageRegistry(() => host, { progressiveTracking: true })
      .get('player.track')!.algorithms.get('near-side-identity')!;
    const point = { x: 10, y: 20 };
    const court: DetectedCourt = { ...detected, corners: [point, point, point, point] };
    const outcome = await algorithm.run({ court, detections: [] }, {}, {
      source, frames, signal: new AbortController().signal, onProgress() {}, async *inputUpdates() { yield []; },
    });
    expect(outcome).toEqual({ status: 'insufficient-evidence', code: 'insufficient-evidence',
      reason: 'Player tracking could not start with the fitted court.' });
  });

  it.each([0, 1, 7])('reports that %i frames are too short for tracking', async (count) => {
    const host = { ...fakeHost(), frames: frames.slice(0, count) };
    const algorithm = createStageRegistry(() => host).get('player.track')!.algorithms.get('near-side-identity')!;
    const outcome = await algorithm.run({ court: detected, detections: [] }, {}, {
      source, frames: host.frames, signal: new AbortController().signal, onProgress() {},
    });
    expect(outcome).toEqual({ status: 'insufficient-evidence', code: 'insufficient-evidence',
      reason: 'The recording is too short to track players.' });
    expect(host.trackPlayers).not.toHaveBeenCalled();
  });

  it('refuses detection when the alignment evidence was prepared for another frame plan', async () => {
    const { host, runner } = open();
    const dense = { ...nearSideFlow.nodes.find(({ id }) => id === 'samples')!, id: 'dense', params: { periodUs: 100_000 } };
    const graph: FlowGraph = {
      ...nearSideFlow, nodes: [...nearSideFlow.nodes, dense],
      edges: [
        ...nearSideFlow.edges.filter(({ from, to }) => !(from.node === 'samples' && to.node === 'people')),
        { from: { node: 'recording', port: 'source' }, to: { node: 'dense', port: 'source' } },
        { from: { node: 'dense', port: 'plan' }, to: { node: 'people', port: 'frames' } },
      ],
    };
    expect(validateAnalysisFlow(graph)).toEqual([]);
    const run = await runner.run(graph, () => {});
    expect(run.nodes.find(({ id }) => id === 'people')).toMatchObject({ status: 'unavailable', code: 'mismatched-frame-evidence' });
    expect(host.detectPlayers).not.toHaveBeenCalled();
    expect(run.nodes.find(({ id }) => id === 'tracks')?.status).toBe('blocked');
  });

  it('rejects a streamed plan that matches the first input frame and diverges later', async () => {
    const batchHost = fakeHost();
    const seen: PlayerFrameEvidence[] = [];
    const host: BadmintonStageHost = {
      ...batchHost,
      async detectPlayersStream(_court, _frames, batches) {
        for await (const batch of batches) seen.push(...batch);
        return { status: 'ok', value: [] };
      },
    };
    const registry = createStageRegistry(() => host, { progressivePlayers: true });
    const algorithm = registry.get('player.detect')!.algorithms.get('efficientdet-full-frame')!;
    const first = evidenceFor([frames[0]]);
    const incompatible = evidenceFor([frames[0], frames[2]]);
    const outcome = await algorithm.run({ court: detected, frames: { court: [], players: frames.map(reference) }, evidence: first },
      algorithm.settings({}), { source, frames, signal: new AbortController().signal, onProgress() {},
        async *inputUpdates() { yield first; yield incompatible; } });
    expect(outcome).toMatchObject({ status: 'unsupported-input', code: 'mismatched-frame-evidence' });
    expect(seen).toEqual(first);
  });
});

describe('host evidence checks', () => {
  const selected = [frames[0], frames[2]];
  const rows = evidenceFor(selected);

  it('rejects a frame reference from another recording', () => {
    expect(indexedFrames(frames, [reference(frames[3])])).toEqual([frames[3]]);
    expect(() => indexedFrames(frames, [{ ...reference(frames[3]), frameId: 'other-3' }])).toThrow('does not match the open recording');
    expect(() => indexedFrames(frames, [{ ...reference(frames[3]), presentationIndex: 99 }])).toThrow('does not match the open recording');
  });

  it('requires one well-formed row per requested frame, in order', () => {
    expect(verifyFrameEvidence(rows, selected)).toBe(rows);
    expect(sameFrames(rows, selected)).toBe(true);
    expect(sameFrames(rows, [frames[0], frames[1]])).toBe(false);
    expect(sameFrames(rows.slice(1), selected)).toBe(false);
    expect(() => verifyFrameEvidence(rows.slice(1), selected)).toThrow('incomplete sample list');
    expect(() => verifyFrameEvidence([rows[1], rows[0]], selected)).toThrow('invalid source-frame evidence');
    expect(() => verifyFrameEvidence([rows[0], { ...rows[1], offset: { x: NaN, y: 0 } }], selected)).toThrow('invalid source-frame evidence');
    expect(verifyFrameEvidence([rows[0], { ...rows[1], offset: null }], selected)).toHaveLength(2);
  });

  it('keeps detector boxes inside the frame and on the prepared alignment', () => {
    const box = { x: 10, y: 10, width: 20, height: 40, score: 0.5, eligible: true };
    const sample = (change: Partial<PlayerDetectionSample> = {}): PlayerDetectionSample[] =>
      [{ ...rows[0], boxes: [box], players: [{ groundPx: { x: 20, y: 50 }, confidence: 0.5, shirt: null }], ...change }];
    expect(verifyBoxes(sample(), rows, source)).toHaveLength(1);
    expect(() => verifyBoxes(sample({ boxes: [{ ...box, x: 310 }] }), rows, source)).toThrow('invalid person-box evidence');
    expect(() => verifyBoxes(sample({ boxes: [{ ...box, score: 1.2 }] }), rows, source)).toThrow('invalid person-box evidence');
    expect(() => verifyBoxes(sample({ offset: { x: 1, y: 0 } }), rows, source)).toThrow('different alignment');
    expect(() => verifyBoxes(sample(), [], source)).toThrow('different alignment');
  });

  it('bounds shuttle candidates by count and by the frame', () => {
    const sample = (candidates: ShuttleCandidateSample['candidates']): ShuttleCandidateSample[] =>
      rows.map((row) => ({ ...row, candidates }));
    const point = { point: { x: 5, y: 5 }, strength: 1 };
    expect(verifyShuttleCandidates(sample([point]), selected, 1, source)).toHaveLength(2);
    expect(() => verifyShuttleCandidates(sample([point, point]), selected, 1, source)).toThrow('Invalid shuttle candidate evidence');
    expect(() => verifyShuttleCandidates(sample([{ ...point, point: { x: 320, y: 5 } }]), selected, 1, source))
      .toThrow('Invalid shuttle candidate evidence');
    expect(() => verifyShuttleCandidates(sample([point]).slice(1), selected, 1, source)).toThrow('incomplete sample list');
  });
});

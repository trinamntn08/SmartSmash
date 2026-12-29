import { expect, it } from 'vitest';
import { desktopCatalog } from '../../scripts/rd/desktop-catalog';
import { readWorkflowFile } from '../../src/rd-pipeline/sandbox-exchange';

it('keeps FFmpeg sampling distinct and exposes the portable R&D presets to the native host', () => {
  const { catalog, presets, initial } = desktopCatalog();
  expect(presets[initial].nodes.at(-1)?.algorithm.id).toBe('ffmpeg-court-lines');
  expect(catalog.find(d => d.contract.id === 'court.fit')?.algorithms.map(a => a.ref.id))
    .toEqual(['active-court-lines', 'ffmpeg-court-lines']);
  for (const name of ['Near side', 'Full badminton', 'Shuttle comparison', 'Flight laboratory'] as const) {
    expect(readWorkflowFile(presets[name]).id).toBe(presets[name].id);
  }
  expect(() => readWorkflowFile(presets[initial])).toThrow(/ffmpeg-court-lines/);
});

import { expect, it } from 'vitest';
import { defaultDocument, dividerBounds, readWorkspace } from '../../src/rd-pipeline/workspace-document';

it('keeps the dock dividers of an opened or restored workspace within their bounds', () => {
  expect(dividerBounds).toEqual({ column: [27, 73], row: [30, 75] });
  const saved = defaultDocument();
  for (const source of ['file', 'autosave'] as const) {
    expect(readWorkspace({ ...saved, column: 5, row: 5 }, source)).toMatchObject({ column: 27, row: 30 });
    expect(readWorkspace({ ...saved, column: 95, row: 95 }, source)).toMatchObject({ column: 73, row: 75 });
    expect(readWorkspace({ ...saved, column: 41.5, row: 60 }, source)).toMatchObject({ column: 41.5, row: 60 });
  }
});

it('opens a workspace without usable divider positions at the default split', () => {
  const saved = defaultDocument();
  expect(readWorkspace({ ...saved, column: Number.NaN, row: '40' })).toMatchObject({ column: saved.column, row: saved.row });
});

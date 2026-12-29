import { expect, test } from 'vitest';
import * as host from '../../src/flow';
import * as sdk from '@smartflow/sdk';
import { normalizeWorkspace } from '@smartflow/sdk/workspace';
import { defaultDocument, readWorkspace } from '../../src/rd-pipeline/workspace-document';

test('the browser uses the installed Sandbox runner and workspace rules', () => {
  expect(host.createFlowRunner).toBe(sdk.createFlowRunner);
  expect(host.connectionIssue).toBe(sdk.connectionIssue);
  const draft = { ...defaultDocument(), selection: null, column: 92, row: -2 };
  const expected = normalizeWorkspace(draft, { readGraph: () => draft.graph });
  expect(readWorkspace(draft)).toEqual(expected);
});

import { workspaceHistory, type WorkspaceChange as Change, type WorkspaceHistory as History } from '@smartflow/sdk/workspace';
import type { WorkspaceDocument } from './workspace-document';

export { historyLimit } from '@smartflow/sdk/workspace';
export type WorkspaceChange = Change<WorkspaceDocument>;
export type WorkspaceHistory = History<WorkspaceDocument>;
export const { openHistory, changeWorkspace } = workspaceHistory<WorkspaceDocument>();

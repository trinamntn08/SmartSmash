# SmartFlow workflow library

## Outcome

Select a built-in or saved analysis workflow, import a graph, or export the current graph from the same toolbar control.

## Scope and acceptance criteria

- Both shipped presets and locally saved workflows appear in **Analysis workflow**. Import and export use the existing portable graph JSON format.
- Importing or exporting a custom graph adds it to the local library. Repeating the operation reuses the existing entry. Distinct edits to the same preset can be kept and selected after restarting SmartFlow.
- Loading a workflow retains the recording and panel arrangement. **File → Open workspace** continues to read older graph and workspace files.

## Steps and dependencies

1. Define the catalog and local persistence in `src/analysis/workflows/library.ts`. Identify a workflow by its graph content so edits sharing a graph ID remain distinct.
2. Connect the SmartFlow toolbar to the catalog. Keep the workspace document format and shipped graph definitions compatible.
3. Exercise import, export, selection, restoration, and error handling through the toolbar. Run the TypeScript, unit, Chrome, and build checks.

## Verification

- Type checking and all 221 unit tests passed. The unit command was `npm run test:unit -- --dir tests/unit --maxWorkers=3` to keep Vitest inside this checkout’s unit suite.
- `npm run build` and `npx vite build --mode rd-pipeline` passed. In the SmartFlow production build, two different graphs imported with the same filename and graph ID appeared as **Trial** and **Trial (2)**. After closing and reopening Chrome, each selected its original steps.
- All 43 Chrome tests passed with `npx playwright test --workers=1` in an isolated copy of the final source and fixtures. They covered keyboard selection, graph export and import, cancelled naming, invalid input and a successful download when local library storage was full. The menu opened beneath its toolbar button at 390 px and 1360 px.

## Handoff

Topic branch `feat/smartflow-workflow-library`.

Implement on-disk revision 3 (accepted plan hash 5eeda80c660f), including pack_id; ignore the superseded revision 1 What Changes list in the run brief.

- This run implements only task 1.1 (D1, D2, D3 and D6), plus the requested Scout message assertion correction. Server resolution, description tests and approval hash updates remain assigned to later slices.
- pack_id intentionally has no editor picker: programmatic callers supply ids, while humans can use the existing pack name picker. No public/workflows files change.
- For E.5, inspect both new documentation examples in the add-step picker preview pane (actions-menu step preview). tasks.md remains untouched as required.
- The proposal records human approval of the public API change on T-0174 Q1/Q2; this run adopts that approval.
- Scoped local validation runs the changed Jest test file only; the Scout regex change is text-only and is not run locally, as requested.
- decisions.md lives at the checkout root because openspec points outside the permitted checkout; no external spec files are edited.

Validation (all Node commands used the .nvmrc PATH prefix):

- Before implementation: `node scripts/jest --config x-pack/platform/plugins/shared/osquery/jest.config.js x-pack/platform/plugins/shared/osquery/common/workflows/step_types/run_pack/run_pack_common.test.ts --runInBand --testNamePattern='invalid pack selection|accepts pack_id|rejects empty pack_id'` failed as expected: five failures, two passes.
- Final: `node scripts/jest --config x-pack/platform/plugins/shared/osquery/jest.config.js x-pack/platform/plugins/shared/osquery/common/workflows/step_types/run_pack/run_pack_common.test.ts --runInBand` passed all 23 tests; the touched Jest file ran once in full at the end.
- `node scripts/lint --fix` and `node scripts/oxfmt`, each with the five changed TypeScript files as explicit arguments, passed. Lint emitted an existing React-version configuration warning.
- `git diff --check` passed. No full verify, type check, approval test or Scout execution was run in this slice.

Task 2.1 (server slice):

- Adopt revision 3 D4 and the recorded human approval; implement only resolver support and its tests, building on task 1.1 above. The existing revision, picker and E.5 decisions still apply.
- `resolvePack` now accepts `pack_id`, skips name search for it, preserves the supplied id, and reuses the space-scoped read, path guard and query validation. Blank rendered ids and missing ids use the exact D4 errors.
- Before implementation, the filtered `resolving a pack by pack_id` cases in `resolve_pack.test.ts` failed all eight tests because the input fell through to prebuilt resolution.
- Final validation: `node scripts/jest --config x-pack/platform/plugins/shared/osquery/jest.config.js x-pack/platform/plugins/shared/osquery/server/workflows/lib/resolve_pack.test.ts --runInBand` passed all 53 tests, running the touched test file once in full at the end. Both Jest commands used the .nvmrc PATH prefix; the initial command added `--testNamePattern='resolving a pack by pack_id'`.
- Scoped `node scripts/lint --fix` and `node scripts/oxfmt` on the two changed TypeScript files passed using the same PATH prefix. Lint emitted the existing React-version configuration warning. `git diff --check` passed.
- No full verify, broader suite, type check, approval update or external file edit was performed. No additional design assumptions were needed.

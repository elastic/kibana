# Item 1 Progress: Expand Conditional Saved Object Registration Oxlint Rule

## Status

PASS

## Files Changed

- `packages/kbn-eslint-plugin-eslint/rules/no_conditional_saved_object_type_registration.js` (modified): preserved SavedObjects receiver matching (`savedObjects.registerType(...)` and `<expr>.savedObjects.registerType(...)`, excluding `encryptedSavedObjects` and other receivers), added early-return and throw guard clause detection (with `try`/`catch` handling and nested function boundary isolation), added same-file helper/method indirection reporting at conditional call sites, and kept Oxlint `createOnce` fast-path gating (`before()` resets `hasRegisterTypeCall`, skipping full AST call-graph analysis on files with no `savedObjects.registerType` calls).
- `packages/kbn-eslint-plugin-eslint/rules/no_conditional_saved_object_type_registration_call_graph.js` (added): same-file callable resolution (`FunctionDeclaration`, arrow/function variables, class `MethodDefinition` and `PropertyDefinition` via `this.method()` including `#private` and lexical `this` in arrows, static `ClassName.method()`), AST call-site collector, and reverse-BFS transitive reachability over the call graph.
- `packages/kbn-eslint-plugin-eslint/rules/no_conditional_saved_object_type_registration.test.js` (modified): moved the former early-return known-limitation case from `valid` to `invalid` and added unit/Oxlint-parity coverage for early return, early throw, nested blocks, `try`/`catch` vs `try`/`finally`, `.forEach` callbacks after guards, `function`/arrow/class-method/class-field/static-method indirection, transitive chains, mutual recursion cycles, and non-conditional negatives (`fleet`-style `.forEach`, `encryptedSavedObjects`, early return after registration, nested callback `return` in preceding statement, hoisted helpers, non-registering helpers).
- `x-pack/solutions/security/plugins/security_solution/server/saved_objects.ts` (modified): added targeted `eslint-disable-next-line @kbn/eslint/no_conditional_saved_object_type_registration` suppression on line 97 (`savedObjects.registerType(soType)`).
- `x-pack/platform/plugins/shared/evals/server/plugin.ts` (modified): added targeted `eslint-disable-next-line @kbn/eslint/no_conditional_saved_object_type_registration` suppression on line 90 (`this.setupFullProduct(...)`).
- `x-pack/solutions/security/plugins/mitre_attack/server/plugin.ts` (modified): added targeted `eslint-disable-next-line @kbn/eslint/no_conditional_saved_object_type_registration` suppression on line 46 (`core.savedObjects.registerType(mitreAttackEntityType)`).

## Decisions Not Dictated by Spec

- **Report node for helper indirection**: reported violations at the conditional call site (for example `this.setupFullProduct(...)` on line 90 of `evals/server/plugin.ts`) rather than inside the helper body. This points directly at the conditional guard, avoids duplicate cascading reports across transitive chains, and leaves unconditional calls to the same helper unflagged.
- **Abrupt-exit semantics for `try`/`catch` and nested functions**: `statementCanExitAbruptly` does not descend into nested functions (preventing false positives on callbacks like `metricsClient.setDefaultMetricIndicesHandler(async () => { return ... })` in `infra/server/plugin.ts`), treats a `ThrowStatement` inside a `try` block with a `catch` handler as caught unless the `catch`/`finally` exits, and still flags a `ThrowStatement` preceding `registerType` inside the same `try` block or a `try`/`finally` without `catch`.
- **Function boundary stopping for preceding-exit checks**: `hasPrecedingExitGuard` walks through inline callbacks (catching `if (!enabled) return; types.forEach(t => core.savedObjects.registerType(t))`) and stops at named/bound callable definitions (`FunctionDeclaration`, `MethodDefinition`, `PropertyDefinition`, `VariableDeclarator`, etc.) so hoisted declarations or module-scope helpers are evaluated at their call sites rather than falsely inheriting unrelated earlier statements.
- **Fast-path `createOnce` gating and sibling module split**: `CallExpression` only sets a boolean `hasRegisterTypeCall` flag (reset in `before()`), so `'Program:exit'` exits immediately on the ~99.9% of files with no `savedObjects.registerType` calls. Same-file call-graph logic was split into `no_conditional_saved_object_type_registration_call_graph.js` to keep files concise and modular (following `require_lazy_zod_schema_changed_lines.js`).

## Checks Run & Output

1. Full Jest suite for `@kbn/eslint-plugin-eslint` (including `oxlint_rule_parity.test.js`, which replays all cases in `no_conditional_saved_object_type_registration.test.js` through `oxlint/plugins-dev`):
   - Command: `node scripts/jest packages/kbn-eslint-plugin-eslint`
   - Result: Exit 0 (`Test Suites: 47 passed, 47 total`, `Tests: 785 passed, 785 total`).

2. ESLint / Oxlint check on all modified rule/test files, the three suppressed production files, and the four reference files:
   - Command:
     `node scripts/eslint packages/kbn-eslint-plugin-eslint/rules/no_conditional_saved_object_type_registration.js packages/kbn-eslint-plugin-eslint/rules/no_conditional_saved_object_type_registration_call_graph.js packages/kbn-eslint-plugin-eslint/rules/no_conditional_saved_object_type_registration.test.js x-pack/solutions/security/plugins/security_solution/server/saved_objects.ts x-pack/platform/plugins/shared/evals/server/plugin.ts x-pack/solutions/security/plugins/mitre_attack/server/plugin.ts x-pack/platform/plugins/shared/streams/server/lib/saved_objects/register_saved_objects.ts x-pack/solutions/observability/plugins/infra/server/plugin.ts x-pack/platform/plugins/shared/logs_shared/server/plugin.ts x-pack/platform/plugins/shared/fleet/server/saved_objects/index.ts`
   - Result: Exit 0 (`succ [oxlint] 10 files linted successfully`, `no eslint errors found`).

3. Repo-wide production escalation check across all production files calling `savedObjects.registerType(` (excluding test/mock/fixture/docs/poc/test_helpers/test_plugins/examples):
   - Matched 66 production files.
   - Result: Exit 0 (`succ [oxlint] 66 files linted successfully`, `no eslint errors found`). Zero additional production plugins flagged beyond `security_solution`, `evals`, `mitre_attack`, `streams`, `infra`, and `logs_shared`.

4. Broader repo-wide check across non-production files calling `savedObjects.registerType(` (18 files across `test_helpers`, `test_plugins`, `integration_tests`, `examples`, and `*.test.*`) and across all 126 non-doc files containing both `savedObjects` and `registerType(`:
   - Result: 1 non-production file flagged (see Issues below); zero other files flagged.

## Issues

- **Non-production test helper flagged (not suppressed per Item 1 constraints)**:
  - File: `src/core/packages/core/test_helpers/so_migrations.ts:130:37`
  - Context: Jest integration test harness `createTestHarness().start()` checks `if (started) throw ...` and `if (stopped) throw ...` (lines 121-124) before registering caller-supplied `customTypes.forEach((type) => savedObjects.registerType(type))` (line 130).
  - Impact: Not a production plugin (so it does not affect the Serverless manifest or production plugins), but because `@kbn/eslint/no_conditional_saved_object_type_registration` is enabled globally in `.oxlint/kibana.mts`, a full-repo CI Oxlint run will flag line 130 unless it receives an inline suppression (matching existing test-file suppressions in `src/core/packages/core/server/integration_tests/saved_objects/migrations/group3/multiple_es_nodes.test.ts` and `x-pack/platform/test_plugins/encrypted_saved_objects_api_integration/plugins/api_consumer_plugin/server/index.ts`) or `.oxlint/kibana.mts` excludes `**/test_helpers/**` for this rule. Left untouched per the constraint restricting `eslint-disable` additions to `security_solution`, `evals`, and `mitre_attack`.

## Pattern Notes

- `packages/kbn-eslint-plugin-eslint/rules/__fixtures__/run_oxlint_rule_tests.mjs` replays every rule's Jest `RuleTester` test file directly through `oxlint/plugins-dev`, so expanding `no_conditional_saved_object_type_registration.test.js` automatically provides Oxlint parity coverage without modifying `run_oxlint_rule_tests.mjs`.
- In Oxlint's `eslintCompatPlugin`, `sourceCode.getScope(identifier)` (via `scope.set?.get(name)`) works reliably inside `'Program:exit'` for AST nodes discovered during manual traversal, matching existing rules like `require_lazy_zod_schema.js` and `no_uncleared_race_timeout.js`.

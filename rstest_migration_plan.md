# Rstest migration plan for Kibana unit tests

Status: proof of concept on branch `rstest-poc`. Assumes [#307934](https://github.com/elastic/kibana/pull/307934) (Rspack 2.1.8 → 2.3.4, `@swc/plugin-emotion` 14.15.0 → 20.0.3, `@swc/core` 1.15.40 → 1.16.22) merges first.

## What the POC showed

| Area | Result | Evidence |
| --- | --- | --- |
| Speed, UI plugins | ~2× faster than Jest (Jest's transform cache warm) | Cases (1,039 files) ~2.0× on the 923 files passing in both; ingest_pipelines ~2×; vis_types/xy ~2.8×; saved_objects_management ~2.5×. Alternating rounds on a busy laptop. |
| Speed, the 20 slowest CI configs, full `@kbn/jest` setup | jsdom UI configs 1.5–2.2× faster than warm Jest; Node/server configs 0.94–1.36× | 17 configs with clean runs: 2,358 s → 1,553 s (1.52× vs warm Jest, 2.17× vs cold), 1.46× less CPU. See "Slowest 20 Jest configs" |
| Speed, runner only | ~2.7× | kbn-std with Jest's `@kbn/jest` setup removed. About 7 s of Jest's 13 s there was the per-file setup chain. |
| Where Rstest spends time | Loading each test file (median ~3.3 s in jsdom), not DOM work | Per-file JSON timings |
| UI plugin, jsdom | Drop-in with config changes only | ingest_pipelines 353/353 |
| Large UI plugin, jsdom | Needs the compat fixes below; nearly drop-in once they're in the preset | Cases: 798 of 13,149 tests failing at first. With preset/setup fixes, snapshot regeneration and 2 one-line test edits: 13,158/13,171 passing; 13 tests in 8 files fail, and 1 file (2 tests) fails to load (see "Cases gap analysis") |
| Enzyme | Works; snapshot regeneration needed | vis_types/xy 100/111, saved_objects_management 144/166; every failure is a snapshot-format difference |
| ESM | No allowlist, CommonJS remaps or `createRequire` workarounds needed | 5 packages, no ESM-related failures |
| Node packages | Straightforward | kbn-std, kbn-rspack-optimizer 367/379 |
| happy-dom | Not worth it | 337/353; same speed as jsdom |
| Browser mode | Viable for tests written for a real browser; same speed as jsdom | ingest_pipelines 326/332 after fixing two jsdom-only patterns |

Caveat on speed: the first UI-plugin numbers used a slimmer Rstest setup than `@kbn/jest`'s; the 20-config benchmark ran `@kbn/jest`'s own setup files and still found 1.5× overall (more for jsdom UI configs). Jest's transform is SWC now, and a cold Jest cache cost only 5–15% on 19 of the 20 configs. `cases` was the exception in both measurements (1,251 s cold vs 403 s warm this time, after 1,042 s vs ~300 s earlier); this time that run was also the first after deleting the 1.2 GB cache and spent 4,044 s in the kernel, so it may be environmental. Not confirmed.

## Scope

| Area | Count | Handling |
| --- | --- | --- |
| Unit configs (`jest.config.js`) | 1,337 (432 Node-env) | Generated; most only reference the preset |
| Unit test files | ~26,700 | Mostly unchanged |
| Files using `jest.mock` | 8,172 | Codemod `jest.*` → `rs.*`; a compat loader covers the period when both runners run |
| `.snap` files | 778 | Regenerated per package after it moves to Rstest |
| Error snapshots (`toThrowErrorMatching*`) | 582 files | Regenerated: `"msg"` becomes `[Error: msg]` |
| Enzyme | 288 files | Works; regenerate snapshots |
| `legacyFakeTimers` | 79 files | Unproven; see open items |
| Integration configs (`jest.integration.config.js`) | 89 | Stay on Jest. Rstest can run them, but they wouldn't get faster: see "Jest integration tests" below |

## Phase 0: pilot at CI scale

- Run 3–4 large plugins in CI: one jsdom UI plugin, one Node server package, one enzyme-heavy plugin, one ESM-heavy package.
- Measure wall time, memory and flake rate against Jest, with the full `@kbn/jest` setup ported.
- Main question: does the per-file load cost stay acceptable on suites with thousands of files?
- Measure the time spent in `clearAllMocks` / `resetAllMocks` / `restoreAllMocks` on a mock-heavy suite. Rstest's versions get slower as more mocks exist (see "Mocking compatibility").
- Exit criteria: equal or better wall time, the same tests discovered and run, no new flakes.

## Phase 1: shared preset and tooling (Operations)

A dev-only `@kbn/rstest` package replaces the per-package copies from the POC.

**Config preset**
- Reuse the build's resolve config and loaders from `@kbn/rspack-optimizer` through `toRstestConfig`.
- Drop the build's swc rules; Rstest runs its own swc.
- Use the same `@swc/plugin-emotion` settings as the build and Jest. After #307934 there is one plugin version for all three.
- Use EUI's `test-env` build (as `@kbn/jest`'s resolver does), and drop the build's browser-first `mainFields`. `test-env` has no icon SVGs, so alias `@elastic/eui/lib` to `['@elastic/eui/test-env', <abs path to @elastic/eui/lib>]` (a fallback list; the bare package name as the fallback doesn't resolve).
- Match Jest's `snapshotFormat`.
- Variants: jsdom, node, and an opt-in browser variant that polyfills Node built-ins through `resolve.fallback`. `NodeLibsBrowserPlugin` hangs the browser runner.

**`scripts/rstest` wrapper**
- Registers `@kbn/setup-node-env` and forces the jiti config loader.

**Setup files ported from `@kbn/jest`**
- `core-js/stable` and `setup/polyfills.jsdom.js`, as `@kbn/jest` loads them (e.g. `URLSearchParams.prototype.size`, `ResizeObserver`, `matchMedia`). Without them, Cases had wrong URL output and crashed components.
- Polyfills, RTL's `data-test-subj`, i18n init, fixed moment timezone.
- Emotion and enzyme snapshot serializers, emotion matchers (`toHaveStyleRule`), the enzyme adapter and `render`/`mount` wrapper.
- Code-generation guard, canvas mock, console filters.
- An equality tester that treats two un-aborted `AbortSignal`s as equal, as Jest does. Rstest's deep equality doesn't; 17 Cases tests compare signals.

**Compat loader (runs before swc while both runners are used)**
- `jest.*` → `rs.*`, so `jest.mock` is hoisted; `jest.dontMock` → `rs.doUnmock` (Rstest has no `dontMock`).
- For `jest.mock('dir')` (and `requireMock`/`requireActual`/`unmock`/`doMock` on the same path) where the mock lives at `dir/__mocks__/index.ts`, rewrite the path to `dir/index`. Jest finds that mock; Rstest silently auto-mocks instead.
- More preset items found on the 20 slowest configs (all generic, details in "Slowest 20 Jest configs"): mock styles and static files at request level like `@kbn/jest`'s resolver, root `__mocks__` for packages, the resolver's forced entry points; jsdom globals as jest-environment-jsdom has them (`matchMedia`, `TextEncoder`/`fetch`, `crypto.subtle`); Kibana's Jest source rewrites (consts used by mock factories hoisted, nested `jest.mock` → `doMock`, JSX string attributes, enums, `lazyObject`); export getters that read `undefined` in an unfinished import cycle; `done` callbacks; Jest-style mock printing; Jest fake-timer options; jsdom resolution like Jest's (no `browser` condition, `main` before `module`, eager dynamic imports, synchronous built-ins); `useDefineForClassFields`; `passWithNoTests`.

**Prerequisites found in the POC**
- Fix shared test helpers that mix `import` and `module.exports`. Jest tolerates it; a bundler rejects it (e.g. `kbn-jest/src/setup/emotion.js`).
- Add `@rstest/core/globals` to the shared tsconfig types.
- Keep the POC's lint changes: `rstest.config` classified as tooling, the dev-file patterns, the default-export exception for configs.
- Test hooks must not return values. Rstest treats a returned value as a cleanup function (`beforeEach(() => jest.clearAllMocks())` breaks). Add a lint rule; while both runners run, a setup shim that drops non-function, non-promise hook returns works (Cases: 22 tests).
- Bump `@rspack/cli` (the adapter's peer dependency) to match `@rspack/core`.

**CI wiring**
- Reporters: JUnit, ci-stats, Scout reporting, slow-test reporter.
- Moon tasks, Buildkite sharding (`--shard` plus blob reports), the config checker.

## Phase 2: both runners on pilot packages

- Use the compat loader so the same test files run under Jest and Rstest.
- Required: set `resolveSnapshotPath` to a separate folder in any package that runs both. Rstest rewrites the header of Jest's `.snap` files on every run, even without `-u`.
- Never run `rstest -u` on files Jest still uses. It also rewrites inline snapshots inside test files.
- Gate on test-count parity, pass rate and runtime.
- Before regenerating snapshots on emotion-heavy suites, settle the `css` + `className` difference (open items).

## Phase 3: migrate package by package, by owner team

A script per package does the mechanical part:

1. Generate `rstest.config.ts` from `jest.config.js`, delete the Jest config.
2. Codemod `jest.*` → `rs.*`, change `jest.Mock`-style types to Rstest's, wrap hooks that return values.
3. Run `rstest -u` and review the snapshot diffs. Expected changes:
   - Key separator: `Suite test` → `Suite > test`.
   - Mock names: `[MockFunction]` → `[MockFunction rstest.fn()]`.
   - Error snapshots: `"msg"` → `[Error: msg]`.
   - File header line.
4. Leave real failures to the owning team, with a guide to known patterns:
   - `legacyFakeTimers` and `doNotFake` (see "Mocking compatibility").
   - Tests that depend on jsdom's timing, e.g. waiting for any `onUpdate` call instead of the one the action caused.
   - `require.resolve` of `.ts` files at runtime.
   - Node-mode packages that now load a different build of a dependency (`import` vs `require` exports).
   - Empty `describe` blocks fail in Rstest ("No test found in suite").
   - `done` callbacks are not supported.
   - Mock factories that read a top-level `const` declared after them while building the mock object (TDZ). Confirmed by probe: works in Jest, fails to load in Rstest. Reading the `const` only when the mocked function is called works in both.
   - `toThrow(errorObject)` compares the error's class and own properties in Rstest, not just the message. Confirmed by probe (Cases: `Boom.forbidden`).
   - `mockReset()` / `resetAllMocks()` restore the original implementation in Rstest; in Jest they make the mock return `undefined`. Confirmed by probe. `.mockReset(` appears in 887 files and `resetAllMocks` in 795.

## Phase 4: delete the Jest machinery

Once the last unit config is gone:
- The `transformIgnorePatterns` allowlist (~150 packages).
- The resolver's remaps to CommonJS builds.
- The `rspack_runtime` `createRequire` workaround.
- Most of `@kbn/jest`.

Integration tests then move as a separate project.

## Phase 5 (optional): browser mode

- Opt-in per project for new UI suites, or where jsdom's fidelity hurts: layout, virtualization, canvas, real events.
- About the same speed as jsdom. Adds Playwright and Chromium, which Kibana CI likely already has for Scout.
- Existing tests need jsdom-only patterns fixed first. In ingest_pipelines that was 76 waits and 19 `window.location` overrides.
- happy-dom is not recommended; teams can opt in per file with `// @rstest-environment happy-dom`.

## Version coupling

After #307934, Kibana's `@rspack/core` (2.3.4) matches the `~2.3.4` range that `@rsbuild/core` 2.3.4 (used by `@rstest/core` 0.12.6) requires, so the repo should need only one Rspack copy. Verify in the lockfile after the merge.

Keep it that way:
- Bump Rspack and Rstest together.
- After each bump, check that only one `@rspack/core` copy is installed (`pnpm why @rspack/core`).
- Extend the `@swc/plugin-emotion` ABI check in `shared_config.ts` to cover Rstest. With two Rspack copies the plugin breaks for one of them, as 14.15.0 did under Rstest.

## Risks and open items

| Item | Status |
| --- | --- |
| CI-scale performance and memory | Measured locally on the 20 slowest configs (11 workers, busy laptop): 1.5× faster overall. Rstest's peak process memory was 4–11 GB against Jest's 2–4 GB; needs measuring on CI agents |
| Speedup with the full `@kbn/jest` setup ported | Measured: 1.5–2.2× on jsdom UI configs, 0.94–1.36× on Node/server configs |
| Rstest's mock runtime and import cycles | Automocks and `requireActual` evaluate the original module in the shared module cache, so modules loaded meanwhile bind to the real module; a nested import during a mock factory gets empty exports. Jest isolates both. ~390 `fleet_server` failures, 11 `alerting_v2` files, most of `fleet_public`'s. Reported upstream: [web-infra-dev/rstest#2201](https://github.com/web-infra-dev/rstest/issues/2201) (repro: [TamerlanG/rstest-mock-cycle-repro](https://github.com/TamerlanG/rstest-mock-cycle-repro)). Until fixed: a patch of the emitted mock runtime or `pnpm patch @rstest/core` |
| Tests share the runner's realm | A test that mocks `Math.random` or lets sinon fake `process.nextTick` breaks Rstest itself (stack formatting overflow; 5 `alerting` files hung). Jest sandboxes tests. Worked around in setup; worth raising upstream |
| `legacyFakeTimers` (79 files) | Confirmed by probe that Rstest ignores the option (`Date` is faked). kbn-dom-drag-drop's 11 keyboard-mode failures are consistent with this but not proven to be caused by it. |
| Emotion `css` + `className` snapshot difference | 2 snapshots in vis_types/xy. Recheck with both runners on `@swc/plugin-emotion` 20.0.3. |
| Multiline-string snapshot escaping difference | 1 snapshot in saved_objects_management; not investigated |
| `__mocks__/index.ts` for directory imports | In Cases, Rstest auto-mocked instead of using it (confirmed by a probe test there). A minimal probe with the same layout worked, so the trigger is something specific to Cases; cause unknown. Worked around in the compat loader; worth raising with Rstest. |
| Test-count parity | Cases first run: 13,149 tests discovered against Jest's 13,173; the gap and 57 "skipped" tests came from files failing at load or in `beforeAll`. After the fixes, per-file counts match Jest except the one file that still fails to load. Phase 2 must compare per-file test counts. |
| Cases leftovers | 13 tests in 8 files plus `json_editor_field.test.tsx` (fails to load). Confirmed by probe: TDZ in a mock factory, stricter `toThrow` with a `Boom` error. Not explained: the `path.resolve` spy (a probe spying through the default import works in both runners), mocked `React.lazy` modules not being called, a `data-testid` query, a few UI/mock-count tests. |
| Rstest is pre-1.0 (0.12) | Pin it; budget for upgrades. One hang seen in browser mode. |
| Rspack/Rstest version coupling | See above |
| Editor tooling | VS Code Jest extension and tools that call `scripts/jest` |
| Flaky `manage_processors` test | Flaked under load in Rstest, never in Jest; not investigated |

## Mocking compatibility

Probe suite: 14 test files, 72 Jest tests covering the mocking APIs Kibana uses, run under Jest (`@kbn/jest`, jsdom and node) and Rstest (jsdom and node projects) with only the mechanical `jest.` → `rs.` rename. The probe files were throwaway and have since been deleted.

Kibana usage counts are files (and uses) across `src`, `x-pack`, `packages`.

**Works the same**

| API / pattern | Kibana usage |
| --- | --- |
| `jest.fn()`: return values, resolved/rejected values, implementations, `mock.calls`/`results`/`instances`/`contexts`/`lastCall`, `mockName`, call matchers incl. asymmetric matchers and legacy aliases | `fn`: 13,613 files (82,649) |
| `jest.mock(path)` automock: functions and classes mocked, primitives and nested values kept | part of `mock`: 8,178 files (20,536) |
| `jest.mock(path, factory)`, partial mocks with `requireActual`, `__esModule` default exports, `mock`-prefixed variables | `requireActual`: 2,355 files |
| Sibling `__mocks__/file.ts` manual mocks | |
| `jest.mock` registered inside an imported helper file | |
| Mocking npm packages (lodash CJS, uuid ESM) and Node built-ins (`fs` default and named imports), jsdom and node environments | |
| `jest.spyOn`: object methods, getters, class prototypes, ESM namespace exports (seen through named imports too), `console`, `Date.now`, restore | `spyOn`: 1,743 files (4,608) |
| `requireMock`, `resetModules`, `mocked`, `isMockFunction`, `clearAllMocks`, `restoreAllMocks` | `clearAllMocks`: 6,806; `mocked`: 1,163; `requireMock`: 451; `resetModules`: 47 |
| Modern fake timers: `advanceTimersByTime(Async)`, `runAllTimers`, `runOnlyPendingTimers`, `advanceTimersToNextTimer`, `getTimerCount`, `clearAllTimers`, `setSystemTime`, `useFakeTimers({ now })`, `setImmediate` | `useFakeTimers`: 956 files; `advanceTimersByTime`: 418 |

**Differs (behaviour change, tests can pass wrongly or fail)**

| Difference | Kibana usage | Fix |
| --- | --- | --- |
| `mockReset()` / `resetAllMocks()` restore the original implementation instead of returning `undefined` | `.mockReset(`: 887 files; `resetAllMocks`: 795 | Audit; where a test relies on `undefined`, set `mockReturnValue(undefined)` |
| `useFakeTimers({ legacyFakeTimers: true })` ignored (Date is faked) | 79 files | Rewrite to modern timers with `toFake` |
| `useFakeTimers({ doNotFake: [...] })` ignored | 17 files | Map to `toNotFake` (sinon option) |
| `process.nextTick` not faked by default; `runAllTicks` doesn't run it | `runAllTicks`: 0 files; nextTick reliance unknown | Pass `toFake: ['nextTick', ...]` where needed |
| `toThrow(errorObject)` compares class and own properties | unknown | Assert on the message or error class |
| Two fresh `AbortSignal`s aren't `toEqual` | unknown (17 tests in Cases) | Equality tester in the preset |
| Default mock name is `rstest.fn()`; snapshots print `[MockFunction rstest.fn()]` | all mock snapshots | Snapshot regeneration |
| Hooks returning a value: Rstest calls it as cleanup | 22 tests in Cases | Lint rule / codemod |
| `doMock` on a module that was already required: Rstest returns the new mock; Jest keeps serving the cached module until `resetModules` (one probe case only) | `doMock`: 168 files | Check tests that depend on either behaviour |
| Factory reading a later `const` while building the mock (TDZ) | unknown | Use `rs.hoisted` or read lazily |
| Module mock APIs (`rs.mock`, `rs.doMock`, `rs.resetModules`, ...) only work as literal `rs.*` calls; calling them through a variable or wrapper throws "was not transformed by Rstest" | unknown; matters for shared helpers that receive the `jest` object | Call `rs.*` directly |

**Missing in Rstest (codemod or rewrite)**. Each replacement was tested in a probe file, jsdom and node.

| Jest API | Kibana usage | Replacement | Result |
| --- | --- | --- | --- |
| `jest.setTimeout(n)` | 219 files (230) | `rs.setConfig({ testTimeout: n })` | Works: later tests in the file time out at `n` |
| `jest.isolateModules` / `isolateModulesAsync` | 14 + 4 files | `rs.resetModules()` then `await import()` or `require()` | Works: fresh instance; the statically imported instance is untouched |
| `jest.createMockFromModule` | 5 files | `rs.doMock(path, { mock: true })` then `await rs.importMock(path)` | Works, with a difference: the automock is registered, so later imports of that module also get it (Jest leaves the registry alone). Undo with `rs.doUnmock` + `rs.resetModules()` |
| `jest.replaceProperty` | 5 files | `rs.spyOn(obj, key, 'get').mockReturnValue(v)` (also works on plain data properties); `rs.stubGlobal` / `rs.stubEnv` for globals and env | Works; restored by `restoreAllMocks` / `unstubAll*` |
| `jest.dontMock` | 5 files | `rs.doUnmock` | Works, with or without `rs.resetModules()` |
| `jest.setMock` | 2 files | `rs.doMock(path, () => value)` | Works for later imports |
| `jest.now` | 1 file | `Date.now()` under fake timers | Works |
| `jest.mock(path, factory, { virtual: true })` | 2 files (`virtual: true` in 10) | `resolve.alias: { [specifier]: false }` in the config, plus `rs.mock(specifier, factory)` | Works for static imports and `require`. Without the alias it fails in jsdom; in node it happened to work |
| `jest.retryTimes` | 0 files | `retry` config | Not tested (no usage) |

**Performance of mocking APIs.** Micro-benchmark (throwaway probe files), node environment, 2–3 alternating rounds, load average ~10. Microseconds per call:

| Operation | Jest | Rstest |
| --- | --- | --- |
| Fresh module instance (`isolateModules` / `resetModules` + `require`) | 35–60 (`isolateModules`), 120–240 (`resetModules`) | 3–7 |
| `doMock` + `resetModules` + `require` | 43–54 | 2–6 |
| `fn()` create + call | 3–5 | 5–7 |
| `spyOn` + `mockRestore` | 2 | 7–8 |
| `restoreAllMocks` with 1,000 / 2,000 / 4,000 mocks alive in the file | 0.1–6, flat | 260–420 / 410–430 / 610–640 |
| `clearAllMocks` with 4,000 mocks alive in the file | 0.4 | ~8,300 |

The replacements for the missing APIs are faster than Jest. The risk is the other way: Rstest's `clearAllMocks` and `restoreAllMocks` get slower as more mocks exist, while Jest's stay flat. Whether mocks from earlier tests in the same file still count isn't verified.

**Measured on Cases** (setup file wrapping `rs.clearAllMocks` / `resetAllMocks` / `restoreAllMocks` with timers; one full run, load average 10–36):

| | |
| --- | --- |
| Files calling these APIs | 553 of 1,039 |
| Calls | 6,684 (`clearAllMocks` almost all of the time) |
| Total time in the calls | 34.4 s |
| Share of per-file test execution time (602 s) | 5.7% |
| Share of per-file load + execution time (3,029 s) | 1.1% |
| Per call | median 1.0 ms, p90 9.0 ms, slowest single call 358 ms |
| Worst files | `all_cases_list.test.tsx`: 5.0 s of 29.9 s execution (78 calls); `bulk_update.test.ts`: 1.85 s of 2.56 s (151 calls); `use_all_cases_state.test.tsx`: 1.09 s of 2.08 s |

On Cases this is a small cost overall but large for a few files. Jest's equivalents are constant-time (~0.4 µs in the micro-benchmark), so this time is all extra. Phase 0 should check suites that create more mocks per test.

## Other runner features and failure modes

Probe files (throwaway, deleted), run under Jest (Kibana preset) and Rstest (jsdom and node).

**Config survey** (1,337 unit configs): 907 use `@kbn/jest`, 422 `@kbn/jest/jest_node`. Non-preset options: `moduleNameMapper` in 70 (63 are security_solution's exact-match core/plugin mocks, which map to `resolve.alias` with `$`), extra `setupFiles(AfterEnv)` in about 100 (15 add `jest-canvas-mock`, the rest are per-plugin setup files), `testEnvironment` in 11, custom `transform` only in `kbn-jest`'s own negative-test fixtures, `projects` and `haste` once each.

| Feature | Kibana usage | Rstest result |
| --- | --- | --- |
| `test.each` / `describe.each` with arrays, objects, `$var`, `%s`, `%i`, `%#`, tagged-template tables | `.each(` in 3,011 files, tagged templates in 56 | Works; same titles |
| `%p` in `.each` titles | unknown | Not interpolated (title stays `%p …`). Changes test names, so name filters and snapshot keys differ |
| `@jest-environment node` docblock | 11 files | Works |
| `expect.assertions` / `hasAssertions` | 69 files | Works |
| `test.failing` | 1 file | Missing: the whole file fails to load (`test.fails` is the Rstest name) |
| `done` callback | 62 files | Not supported (seen in Cases) |
| `__dirname` / `__filename` in tests | 219 files | Works (real source paths) |
| `child_process.execSync` | 47 files | Works |
| `require.resolve('./file')` for a `.ts` file | `require.resolve` in 79 test files | **Fails**: "Cannot find module". Package specifiers (`require.resolve('lodash')`) work |
| `jest-styled-components` `toHaveStyleRule` | 33 files | **Fails**: "No style rules found on passed Component" (cause not investigated) |

**Scale: all of security_solution/public as one config** (2,875 test files; same setup as Cases, without enzyme; one run, load average 12–36):

| | |
| --- | --- |
| Wall time | 1,034 s (build 46 s) |
| Peak memory, all Rstest processes | ~20 GB |
| Tests | 21,051 passed, 1,255 failed, 180 skipped (22,486); 438 files with a failure |
| Time per file | load: median 2.2 s, 6,061 s summed; execution: 1,514 s summed |

Jest wasn't run for comparison: security_solution/public is split across dozens of Jest configs. 20 GB is a real risk for CI agents; phase 0 must measure memory against Jest on the same agents, and smaller configs may be needed.

New failure causes seen there (beyond Cases):

| Cause | Count | Notes |
| --- | --- | --- |
| Enzyme adapter not configured | 611 tests | Setup gap in this run (enzyme setup not loaded); works when ported |
| `rs.setTimeout is not a function` | 80 files | Missing API (codemod to `rs.setConfig`) |
| `Cannot find module './langs/br.json'` | 58 files | Suspected: a dependency loads files with a computed `require()` path that the bundle can't resolve. Not investigated |
| "Timers are not mocked" | 67 tests | Rstest throws when a timer API is called without fake timers. Jest warns instead, as far as I know; not probed |
| `jest.mocked(...).mockReturnValue is not a function` | 24 files + 43 tests | Something expected to be a mock isn't; not investigated |
| TDZ in mock factories | 14 files | Known pattern |
| Emotion component selectors | 13 | Needs the emotion swc plugin (after #307934) |
| `requireActual()` not transformed | 4 files | Called through an alias; must be a literal `rs.requireActual` |
| Snapshot mismatches | 162 tests | Not inspected; assumed format differences (in Cases one hid a real bug) |

**Sharding**: `--shard 1/3 … 3/3` on ingest_pipelines split 70 files into 24 + 23 + 23 (353 tests total, none lost or duplicated), and `rstest merge-reports` over blob reports gave one 353-test report.

**Coverage** (`@rstest/coverage-istanbul` 0.12.6 vs Jest's `--coverage`, ingest_pipelines, 2 alternating rounds, load average 23–31):

| | Jest | Rstest |
| --- | --- | --- |
| Without coverage | 26.5 s / 26.4 s | 16.9 s / 17.0 s |
| With coverage | 42.6 s / 34.8 s | 19.7 s / 19.6 s |
| Files in the report | 252 | 221 |
| Lines total / covered % | 7,248 / 88.1% | 3,027 / 88.3% |
| Statements / functions / branches % | 79.1 / 79.8 / 64.6 | 88.8 / 82.6 / 77.7 |

Coverage costs Rstest much less, but the numbers aren't comparable: Rstest counted different files (it included test helpers under `__jest__/`, and Jest's `collectCoverageFrom` adds untested source files) and fewer lines per file. Coverage thresholds and dashboards would shift. Port each config's `collectCoverageFrom` to `coverage.include`/`exclude` and compare before relying on the numbers.

## security_solution/public (37 Jest configs, 2,593 test files)

Throwaway setup (deleted after the POC): one Rstest project generated per Jest config from Jest's own `--listTests` output, each config's setup files and `moduleNameMapper` carried over, Kibana's enzyme/canvas/emotion setup ported, `@swc/plugin-emotion` 20.0.3 (the version #307934 moves to), a shim that makes timer-advancing calls without fake timers do nothing instead of throwing (I believe that matches Jest, which warns; not probed), `jest.setTimeout` → `rs.setConfig`, and `i18n-iso-countries` externalized (its Node entry builds `require('./langs/' + locale + '.json')` paths at runtime). No test files edited.

**Running all 37 projects in one Rstest invocation doesn't work**: three builds (`common`, `detection_engine`, `management`) failed after 3+ minutes with no error message. Each runs fine alone. Keep one Rstest run per Jest config.

**Jest vs Rstest, each config run one after another** (one round each, load average 17–32):

| | Jest | Rstest |
| --- | --- | --- |
| Total wall time | 1,630 s | 889 s |
| Peak memory, all runner processes | ~27.5 GB | ~25.7 GB |
| Tests discovered | 21,747 | 21,360 (387 fewer: 37 files fail to load) |
| Passed / failed / skipped | 21,632 / 1 / 114 | 20,741 / 532 / 87 |

Per config, the large ones are 1.5–2× faster (e.g. common 142 s → 88 s, management 154 s → 91 s, detections 124 s → 64 s). One round on a busy machine.

**Second round: fixing what's left** (still no test files changed; reruns of the failing files only):

| Fix | Where | Effect |
| --- | --- | --- |
| Loader also renames `jest\n  .requireActual(...)` chains split across lines (141 files have them) | compat loader | Fixed the "not transformed" `requireActual` files |
| Loader turns template-literal mock paths (`` jest.mock(`@elastic/ebt/client`) ``) into string literals | compat loader | Fixed the "not transformed" `mock()` files |
| `xit` / `xtest` / `xdescribe` / `fit` / `fdescribe` globals | setup | Fixed the `xit` file |
| Copy `matchMedia` etc. onto `window`: in Rstest's jsdom environment `window` isn't `global`, so `@kbn/jest`'s polyfills (written to `global`) miss code that reads `window.*` | setup | Fixed monaco's `mainWindow.matchMedia` |
| Alias `react-router` / `react-router-dom` to their ESM builds | config | Fixed "CommonJS build of React Router on a page already running the ES modules build" |
| Alias `styled-components` to its CJS build: `jest-styled-components` `require`s CJS while app code imports ESM, so it saw an empty style sheet | config | Fixed all `toHaveStyleRule` failures and the 27 styled-components snapshot differences |
| Load `d3` v3 with Node `require` (`commonjs` external): it reads `this.document` in a sloppy-mode function, which is `undefined` in Rstest's strict ESM chunks | config | Fixed the `d3` files |
| Equality tester comparing `Error`s by message only, as Jest's `toEqual` does | setup | Fixed ~24 tests with custom error classes |

**Full rerun of all 37 configs with these fixes** (fresh scratch snapshot folder, run with `-u` so Rstest writes its own snapshots for comparison; 975 s, peak ~23.7 GB): 21,437 tests discovered (Jest: 21,747; the 310 missing are in the 26 files that fail to load), 21,229 passed, 94 failed, 114 skipped. Snapshot assertions pass by definition in a `-u` run, so their status comes from the comparison below.

**Snapshots, compared with Jest's** (all 224 regenerated `.snap` entries, after normalizing the key separator and mock name): 208 identical; 14 differ only in an emotion class hash (`css-qibzrl-header` vs `css-1fo8g3b-header`, from emotion plugin 20.0.3 vs Jest's 14.15.0; likely to change in Jest too after #307934); 2 are the open emotion `css` prop / `className` difference. The 2 files with inline snapshots changed only the mock name (`[MockFunction rstest.fn()]`). Before the styled-components alias, 27 entries differed because of it; none do now. No behaviour differences found.

**Still failing:**

| Cause | Tests / files | Notes |
| --- | --- | --- |
| Circular import in source: `resolver/store/helpers.ts` → `./reducer` → `./camera/reducer` → `../helpers`, and `camera/reducer.ts` uses `initialAnalyzerState` at module top level | 9 files fail to load | Under ESM this throws (TDZ). Suspected: in Jest's CommonJS it silently reads `undefined` (not verified). Needs a source change to break the cycle |
| `FilterStateStore` read at module top level in `common/mock/timeline_results.ts` is `undefined` | 2 files fail to load | Likely another load-order/circular issue; not investigated |
| Mock factory reads a later `const` (TDZ) | 13 files fail to load | Fix that works in both runners: read the value at call time (`jest.fn(() => ({ from, to }))` instead of `.mockReturnValue({ from, to })`). Tried on `alerts_count_panel`: 13/13 pass in Rstest and Jest |
| Unhandled error from an un-subscribed `throwError` observable | 1 file | Rstest fails a file on unhandled errors |
| Empty `describe` | 1 file | Delete it |
| Snapshot mock name / emotion hash / `css`-vs-`className` | 16 `.snap` entries + 2 inline files | Regenerate; review the 2 `css`/`className` ones |
| `mockReturnValue` on `undefined` | 44 / 7 | Not investigated |
| Assigning to an ESM namespace export (`import * as m; m.fn = jest.fn()`) | 4 tests | Works on CommonJS exports in Jest; ESM namespaces are read-only. Use `jest.spyOn` |
| `jest.mock` inside a test body | 10 tests | Suspected: Rstest hoists it to the top of the file, so it affects every test; not verified. Move to `doMock` or file level |
| Assorted value/mock-call mismatches | ~30 tests | Not investigated |

**Migration size**: 2,254 of the files under `public/` use `jest.*` (22,227 calls). A mechanical `jest.` → `rs.` codemod (not written yet; the POC uses a loader that does the rename) covers most of them, but must handle calls split across lines and template-literal paths, and doesn't fix TDZ factories, namespace assignments or `jest.mock` inside test bodies. Snapshots: regenerate (115 `.snap` files, 44 with inline snapshots); none of the differences inspected were behaviour changes. Manual work after the setup/config fixes: about 25 files that fail to load (9 of them need one source change), plus ~20 files with failing tests: roughly 45 files, under 2% of the test files. 73 files use `mockReset`/`resetAllMocks` and need the semantics check; 3 use `legacyFakeTimers`.

## Cases gap analysis (x-pack/platform/plugins/shared/cases)

1,039 test files, 13,173 tests under Jest. Rstest jsdom, same test files.

| Step | Failing tests | What changed |
| --- | --- | --- |
| First run, ingest_pipelines-style config | 798 (116 files) | — |
| Directory `__mocks__` rewrite, hook-return shim, emotion matchers, `dontMock` mapping, EUI SVG alias | 367 | Preset / setup / compat loader only |
| Regenerate inline error snapshots (`rstest -u`) | 57 | 310 tests in 34 files; every changed line was the `"msg"` → `[Error: msg]` format except one, which was the `URLSearchParams.size` bug below |
| `core-js/stable` | 47 | Setup only |
| `AbortSignal` equality tester | 31 | Setup only |
| Kibana jsdom polyfills (`ResizeObserver`, ...) + 2 test edits (empty `describe`, `done` callback) | 13 + 1 file failing to load | Setup + 2 one-line test fixes |

Full run with everything above: 13,158 of 13,171 passing. The remaining failures are listed under "Cases leftovers". The test edits were never applied (the regenerated inline snapshots break Jest) and were deleted with the other throwaway files.

Timing for this full run (545 s) isn't usable: the machine's load average was 58–70. Timing with the full setup ported still needs a quiet run (phase 0).

## Rstest 1.0 beta jsdom comparison

Compared 0.12.6, 1.0.0-beta.0 and 1.0.0-beta.1 on eight existing ingest-pipeline processor UI files: join, bytes, remove, date, convert, reroute, community_id and redact (27 tests). Reused the POC setup and loader without changing tests. All versions used Node 24.22.3, jsdom 20.0.1, Rsbuild 2.3.4, Rspack 2.3.4 and four workers; runners were installed separately in a temporary folder, leaving repository dependency pins unchanged.

Each version/pool combination had one warm-up and three timed runs, interleaving versions and alternating pool order. External wall time includes CLI startup and compilation; runner-reported duration is not directly comparable because beta.0 changed environment-preparation accounting. Load average during timed runs was 9.3–15.1.

| Pool | 0.12.6 median | beta.0 median | beta.1 median |
| --- | --- | --- | --- |
| `forks` | 4.018 s | 3.982 s | 3.980 s |
| `vmForks` | 3.959 s | 3.919 s | 3.937 s |

No meaningful jsdom-only speedup in this sample: differences are about 0.6–1.0%, smaller than run-to-run variation. All 24 runs passed the identical 27-test manifest, with no skips, file failures or snapshot updates. This does not establish performance on the full Cases or security_solution suites; memory and mixed-environment workloads were not measured.

The screenshot's cross-environment VM-worker reuse belongs to [beta.1](https://github.com/web-infra-dev/rstest/releases/tag/v1.0.0-beta.1), not beta.0. Its upstream benchmark also showed unchanged jsdom-only time; the gains were for mixed Node/jsdom files. Raw reports, temporary configurations and runner installations have been deleted.

### Cases scale sample

Compared 0.12.6 with beta.1 on 128 Cases files, selected at evenly spaced positions in the sorted historical 923-file common-pass list, before running either version. The sample contains 78 public, 36 server, 13 common and 1 scripts file: 1,303 tests, all configured for jsdom. Reused the Cases compatibility setup without the mock-reset timing instrumentation. Same dependency versions as above, four `vmForks` workers, one warm-up per version and three alternating timed runs.

| Runner | Round 1 | Round 2 | Round 3 | Median wall time |
| --- | --- | --- | --- | --- |
| 0.12.6 | 40.336 s | 42.515 s | 43.732 s | 42.515 s |
| 1.0.0-beta.1 | 42.811 s | 44.504 s | 44.676 s | 44.504 s |

No speedup observed: beta.1's median was 4.7% slower. Load average ranged from 6.6 to 18.7, so this is not evidence of a precise 4.7% regression. All eight runs, including warm-ups, passed the identical 1,303-test manifest with zero skipped tests or file failures, and no snapshots added, updated or removed. This measures a larger Cases sample, not the entire plugin or security_solution; memory was not measured.

Repository dependency pins and tests were unchanged; raw reports, temporary configuration and runner installations have been deleted.

## Jest integration tests: core `http` (`src/core/packages/core/server/integration_tests/http`)

**Decision: leave integration tests on Jest.** The runner isn't what makes them slow. On all of core's integration tests (below), Rstest's build took under 1 s in total and its module loading 243 s (~7% of the run), and time inside `it()` was the same under both runners. Most of the time goes to starting Elasticsearch: 86 starts at ~25-30 s each (mostly one per test file, in `beforeAll`; some files start several), about 57-68% of the 3,798 s Jest run. One start breaks down as ~18 s JVM boot, ~5.4 s re-extracting the snapshot tarball, ~3.4 s writing config/keystore, ~1.5 s checking the snapshot manifest over the network, ~2.4 s waiting for the cluster. Ways to make them faster are on the ES side, none tried: share a cluster across files where tests allow it, reuse the extracted install, skip the manifest check when cached, and allocate ports so configs can run in parallel. The findings below are kept for reference.

21 files that start real Hapi servers; no Elasticsearch. Run unmodified under Rstest 0.12.6 with a Node environment, from a throwaway config (deleted after the POC).

| Runner | Tests | Passed | Failed | Skipped | Wall time (one run each, load ~6) |
| --- | --- | --- | --- | --- | --- |
| Jest (`scripts/jest_integration`, `--runInBand`) | 393 | 392 | 0 | 1 | 66.1 s (an earlier run: 49.4 s) |
| Rstest, 1 worker | 393 | 391 | 1 | 1 | 44.8 s |

The one failure is the known inline error-snapshot format (`"msg"` vs `[Error: msg]`); regenerate it. Test names match Jest's except 7 `it.each` cases in `oas.test.ts`, where Rstest prints an object `$queryParam` as `[object Object]` (Jest pretty-prints it). They still run; the beta.0 notes list fixes for `each` name formatting (not verified).

What it took (config/setup only, no test edits):

| Problem | Fix |
| --- | --- |
| `EADDRINUSE` on 5601/10002 | `pool.maxWorkers: 1`: `scripts/jest_integration.js` forces `--runInBand`, and the tests bind fixed ports |
| `isPlainObject` / `once` / `duration is not a function` (lodash, moment) | `output.module: false`: CommonJS bundles load externals with `require`, so CJS named imports work as under Jest. Simpler than listing packages in `bundleDependencies` |
| `.peggy` grammar fails to parse | Kibana's shared Rspack module rules (minus swc), as in the Cases config |
| Core's plugin loader `import(join(path, 'server'))` hits Node's ESM resolver ("directory import not supported") | Loader rewrites non-literal `import(expr)` in expression position to an async `require` (what Babel emits under Jest); workers register `@kbn/swc-register` via `pool.execArgv` so runtime-loaded plugin TypeScript compiles |
| Real `elastic-apm-node` loaded | Alias to `@kbn/jest`'s agent mock, as `@kbn/jest`'s resolver does. Wrapped as CommonJS (`module.exports = agent`), like the real package: as an ES module, Rspack reads `.default` for `import apm from`, which bypasses `{ ...real, captureError }` mock factories |
| `jest.doMock()` in `*.test.mocks.ts` doesn't affect static imports | In `*.test.mocks.ts` only, `doMock` -> `rs.mock` (hoisted). Kibana's `.test.mocks.ts` convention exists to emulate hoisting under Jest, so this looks like a mechanical codemod rule; only checked on the 4 files here |

Not ported: `disallow_code_generation.js` (blocks `eval`/`new Function` with an allow-list of Jest internals; needs an Rstest allow-list). No hang with the config's 10-minute timeouts once runs were serial.

### With Elasticsearch: `core_app/default_route_provider_config` and `elasticsearch/client`

Same throwaway config (root widened to `integration_tests/`, suites picked with CLI filters). Both start a real ES 9.7.0 snapshot with `createTestServers`; `default_route_provider_config` also boots a full Kibana root with core plugins (`createRootWithCorePlugins`), including saved-object migrations against ES. One run each; times include ES startup.

| Suite | Jest | Rstest, `@kbn/*` bundled | Rstest, `@kbn/*` external |
| --- | --- | --- | --- |
| `core_app/default_route_provider_config` | 3/3, 57 s | 2/3, 32 s | 3/3, 37 s |
| `elasticsearch/client` | 3/3, 42 s | 3/3, 32 s | 3/3, 39 s |
| `http/` (from above) | 392 + 1 skipped | 391 + 1 skipped (inline snapshot format) | 369/382 + 1 skipped; 1 file fails to load |

Extra fix: `client.test.ts` passes `adjustTimeout: jest.setTimeout` by reference; the compat loader now rewrites a bare `jest.setTimeout` to `(timeout) => rs.setConfig({ testTimeout: timeout })`. No hang at exit (the `elasticsearch` config sets Jest's `forceExit`).

**The structural gap: two module registries.** Core loads plugins at runtime (`import(join(path, 'server'))`). Under Jest that goes through Jest's single module registry. Under Rstest the bundled code (test file, core) and the runtime-required plugins (via the swc hook) each get their own copy of every `@kbn` package. In `default_route_provider_config`, the `defaultRoute` setting is registered by the `navigation` plugin; its schema throws the plugin copy's `ValidationError`, core's bundled route checks `instanceof ValidationError` against the bundle copy, and returns 500 instead of 400.

- **Bundled `@kbn/*`** (default): module mocks work (http suite passes), but cross-copy `instanceof` breaks anything a runtime-loaded plugin hands back to core.
- **External `@kbn/*`**: one shared copy, so the ES suites pass and builds drop from ~300-450 ms to ~25-50 ms. But mocks no longer reach code inside `@kbn` packages: in the http suite the `elastic-apm-node` and `uuid` mocks are bypassed (12 failing tests), and `core_services.test.ts` fails to load (`requireActual` in its `@elastic/elasticsearch` mock factory isn't transformed once the factory's module runs outside the bundle).

Neither mode matches Jest for every suite. Worker setup also maps `elastic-apm-node` to the agent mock for Node-loaded code, as `@kbn/jest`'s resolver does for everything.

### Fixing the two-registries gap: three options compared

Each option was a mode of the same throwaway config. First a base fix that every mode needed: **Rstest emits externals reached by `import` (packages and Node built-ins) as async dynamic imports, even with `output.module: false`.** That makes most modules Rspack async modules (204 of 280 in one http test bundle), whose `module.exports` is a Promise, so a `require()` of one returns a Promise. Kibana mixes `require` and `import` (e.g. `expressions/common/ast/format.ts`: `const { toExpression } = require('@kbn/interpreter')`). Fix: externalize packages as `commonjs` in `output.externals`, and prepend a synchronous built-in external from a small Rsbuild plugin (`onBeforeCreateCompiler`), because Rstest adds its own built-in external in a late `tools.rspack` step. After that: 0 async modules. Also added `source.decorators.version: 'legacy'` (Kibana compiles with legacy decorators + metadata; x-pack plugins use inversify `@inject` parameters).

| Mode | `default_route_provider_config` (ES + Kibana root) | `elasticsearch/client` (ES) | `http/` (393 tests) | Build |
| --- | --- | --- | --- | --- |
| Jest | 3/3 | 3/3 | 392 + 1 skipped | n/a |
| bundled (baseline) | 2/3 | 3/3 | 391 + 1 skipped | ~350 ms |
| external (baseline) | 3/3 | 3/3 | 369/382 + 1 skipped; 1 file fails to load | ~20-40 ms |
| 1: split per file (Rstest `projects`) | 3/3 | 3/3 | 380/382 + 1 skipped; `core_services.test.ts` fails to load | ~25-150 ms |
| **2: shared instances** | **3/3** | **3/3** | **391 + 1 skipped** | ~350-420 ms |
| 3: bundle all 243 server plugins | file fails to load | file fails to load | 391 + 1 skipped | ~5.7-5.9 s |

`http/` failures in the 391 rows are the known inline error-snapshot format. One run per cell; wall times were 28-45 s per cell and not meaningfully different between modes.

- **Option 1 (split):** files that call `createRoot*`/`createTestServers` load `@kbn/*` with Node's `require`, the rest are bundled. Fails when one file needs both: `core_services.test.ts` boots a root and also mocks `@elastic/elasticsearch` for code inside `@kbn` packages. Also needs a file classifier that can go stale.
- **Option 2 (shared instances):** everything stays bundled. `setup.ts` hands the bundle's `__webpack_require__` to a `Module._load` hook in the worker (`register.js`). When Node-loaded code (a plugin core loads at runtime) requires a file that's in the test bundle, the hook returns the bundle's instance, keyed by Rspack's module id (path relative to the Rstest root); everything else loads through Node and the swc hook. One copy of each module, as in Jest's registry. Bundle mocks should then also apply to what plugins import, as in Jest (not verified). Before a new test file the hook drops Node-cached source modules. Did not need `usedExports: false`; nothing tested imported an export the bundle itself doesn't use, so pruned exports remain a risk.
- **Option 3 (bundle plugins):** a generated map `require()`s every server plugin's `server/` entry, and core's plugin `import()` is routed through it. Builds go from ~0.35 s to ~5.8 s, and bundling server code breaks code that loads its own files at runtime: timelion's `require('../series_functions/' + name)` fails ("Cannot find module"), so the Kibana root can't start. Each such pattern would need its own fix.

**Recommendation: option 2.** It is the only one that matches Jest on all three targets, keeps builds small, and needs no per-file rules. Risks: it depends on Rspack runtime details (`__webpack_require__.m`/`.c`, module ids relative to the root), so it needs a test of its own and a check on each Rstest upgrade; and the swc-compiled plugin code and the Rstest-compiled bundle use two different compilers for the same repo. Then checked on all of core's integration tests (next section).

### All of core's integration tests with option 2

All 29 `jest.integration.config.js` under `src/core`: 145 files, run per config with exactly the files Jest's `--listTests` returns (28 server configs with option 2; `application/browser-internal`, 2 jsdom React files, with the Cases jsdom setup). Both runners serial, one config at a time, real ES 9.7.0 snapshot and Docker (serverless migrations). Test files unchanged.

| | Tests | Passed | Failed | Skipped | Not run (file failed to load) | Wall time (sum of configs) |
| --- | --- | --- | --- | --- | --- | --- |
| Jest | 1,125 | 1,111 | 0 | 14 | 0 | 3,798 s |
| Rstest, option 2 | 1,123 | 1,097 | 12 | 14 (same tests) | 2 (1 file) | 3,618 s |

23 of 29 configs match Jest exactly. All differences, none of them a behaviour difference:

| Cause | Tests | Fix |
| --- | --- | --- |
| Error snapshots: Jest stores `"msg"`, Rstest `[Error: msg]` (inline: `http`, `elasticsearch`, `migrations/group1`, `zdt_1`, `zdt_2`) | 5 | Regenerate |
| File snapshot key: Jest separates describe names with a space, Rstest with ` > `. Content identical (checked by regenerating and comparing) | 1 | Regenerate |
| `jest.mock('uuid')` (automock) then `jest.requireMock('uuid').v4 = jest.fn()...`: the automocked external has getter-only properties (`import.test.ts`, `resolve_import_errors.test.ts`) | 6 | Test edit: mock with a factory or spy instead of assigning |
| `migrate.test.mocks.ts`: the `doMock` -> `rs.mock` rewrite hoists the factory above `export const KibanaMigratorMock = jest.fn()`, and the next import triggers it (TDZ) | 2 (file fails to load) | Test edit: `rs.hoisted()` for the mock, or move it below. The rewrite rule needs this exception |
| `it.each` titles with object `$vars` print `[object Object]` (`oas.test.ts`) | 0 (names only) | None needed; 7 cases still run |

Fixes this run needed, beyond the option 2 setup:

- `jest.setTimeout` rewrite: the earlier `jest.setTimeout(<args without parens>)` regex missed `jest.setTimeout(t + (timeout ?? 0))` in `kbn-migrator-test-kit`, so the generic `jest.` -> `rs.` rename produced `rs.setTimeout` and ~30 migration files failed to load. Now every `jest.setTimeout` becomes `((timeout) => rs.setConfig({ testTimeout: timeout }))`, which covers calls and references.
- Harness: copy Jest's `.snap` files into Rstest's scratch snapshot folder per config; parse the JSON report from its `"tool": "rstest"` line, since ES and Docker logs on stdout can contain `{`.

Timing is a wash: 3,618 s vs 3,798 s (-5%) summed over configs, one run each, not on a quiet machine. ES startup and migrations dominate; the largest per-config gains were `config` 107 -> 79 s, `ui_settings` 181 -> 131 s, `http` 71 -> 58 s, `migrations/group3` 495 -> 436 s; the rest are within a few seconds. Not mirrored from Jest: `bail: true` in the `saved_objects` config (no effect, Jest had no failures) and `disallow_code_generation.js`.

## Slowest 20 Jest configs: Jest vs Rstest

The 20 configs with the highest total CI time (cases, 9 security_solution configs, fleet server and public, apm, stack_connectors, workflows_management and its `server/` config, discover, lens, alerting, alerting_v2, agent_builder). `workflows_management (x-pack)` and `(src)` in the CI table are the same plugin under its old and new path; its two configs (root and `server/`) stand in for them.

**Method.** A generic Rstest config (in ignored `target/rstest_bench/`) generated from each Jest config's `--showConfig` and `--listTests`: the same test files, the config's own `setupFiles`/`setupFilesAfterEnv` (`@kbn/jest`'s setup files, run through the compat loader; only the code-generation guard is left out), its `moduleNameMapper`, and the preset fixes below. No test files edited. Per config, one after another: Jest with the transform cache cleared (as on a fresh CI agent), Jest again with the cache warm, then Rstest; 11 workers each (Jest's default here), wall and CPU time from `/usr/bin/time`. One round on a laptop with background load (lazygit refreshing several worktrees), so absolute numbers are noisy; each config's Jest and Rstest runs ran back to back under the same conditions. CI runs each config single-threaded (`--runInBand`), so CI gains will differ; CPU time is the closer proxy.

| Config | Jest cold (s) | Jest warm (s) | Rstest (s) | vs warm | vs cold | CPU, Jest warm / Rstest |
| --- | --- | --- | --- | --- | --- | --- |
| secsol_detections | 172 | 167 | 77 | 2.15× | 2.2× | 1.97× |
| secsol_detection_engine | 157 | 144 | 76 | 1.89× | 2.1× | 1.76× |
| cases | 1,251 | 403 | 217 | 1.86× | 5.8× | 1.68× |
| secsol_management | 193 | 187 | 101 | 1.85× | 1.9× | 1.71× |
| secsol_common | 193 | 175 | 95 | 1.83× | 2.0× | 1.66× |
| secsol_attack_discovery | 152 | 145 | 85 | 1.70× | 1.8× | 1.59× |
| lens | 95 | 88 | 54 | 1.63× | 1.8× | 1.53× |
| secsol_timelines | 149 | 132 | 86 | 1.54× | 1.7× | 1.60× |
| secsol_entity_analytics | 102 | 90 | 58 | 1.53× | 1.8× | 1.50× |
| discover | 101 | 94 | 62 | 1.50× | 1.6× | 1.52× |
| alerting | 121 | 110 | 77 | 1.43× | 1.6× | 1.38× |
| workflows_management_server | 30 | 24 | 18 | 1.36× | 1.7× | 1.57× |
| workflows_management | 108 | 99 | 78 | 1.27× | 1.4× | 1.21× |
| agent_builder | 96 | 90 | 71 | 1.27× | 1.4× | 1.20× |
| alerting_v2 | 107 | 97 | 77 | 1.26× | 1.4× | 1.23× |
| fleet_server | 130 | 118 | 98 | 1.21× | 1.3× | 1.23× |
| apm | 232 | 210 | 183 | 1.15× | 1.3× | 1.23× |
| secsol_server_lib | 123 | 117 | 124 | 0.94× | 1.0× | 0.95× |

`secsol_timelines` is a rerun of the Rstest leg (the first one stalled for ~16 minutes once). Not in the table: `fleet_public` and `stack_connectors`, where a harness bug (since fixed) broke many files in the timed run, so their timings aren't valid. Over the 17 configs with clean runs: Jest cold 3,365 s, warm 2,358 s, Rstest 1,553 s (1.52× vs warm, 2.17× vs cold), 1.46× less CPU. Peak memory of the largest process: Jest 2–4 GB, Rstest 4–11 GB (the main process holds the build).

**Where the time goes.** Time inside tests is the same in both runners (`cases` 346 s vs 317 s summed, `fleet_server` 127 s vs 126 s, `secsol_management` 299 s vs 321 s). The difference is per-file overhead. Jest creates the environment, runs the setup files and loads and evaluates the whole module graph again for every test file, from thousands of small cached transform files; its kernel time shows it (`cases`: 1,212 s system time under Jest, 195 s under Rstest). Rstest builds once (1–9 s per config) and loads one bundle per file:

- jsdom UI configs with large module graphs (EUI, React, plugin trees) gain most: per-file overhead drops 2–3× (median file in `secsol_management` 5.7 s → 2.6 s; `cases` sums 4,023 s → 1,462 s).
- Node/server configs gain little or nothing (`secsol_server_lib` 0.94×, `fleet_server` 1.21×): packages load through Node's native `require` in both runners, so there is less to save.
- Mixed configs land in between (`apm`, `alerting_v2`, `agent_builder`, `workflows_management`: 1.15–1.27×).
- Jest's transform cache matters little now that it uses SWC: cold runs were 5–15% slower on 19 configs (see the caveat at the top for `cases`).

**Correctness** (Rstest run with the final harness; Jest passes all but 6 tests across these configs):

| Config | Rstest passed / tests | Error snapshots to regenerate | Other failing tests or files |
| --- | --- | --- | --- |
| secsol_entity_analytics | 2,481 / 2,481 | 0 | 0 |
| secsol_attack_discovery | 2,999 / 3,032 (33 skipped, as in Jest) | 0 | 0 |
| workflows_management_server | 2,252 / 2,252 | 0 | 0 |
| secsol_management | 2,912 / 2,928 | 0 | 2 |
| secsol_detections | 1,484 / 1,487 | 0 | 3 |
| discover | 3,031 / 3,034 | 0 | 5 |
| alerting_v2 | 6,529 / 6,535 | 0 | 7 |
| apm | 4,717 / 4,725 | 0 | 8 |
| lens | 3,998 / 4,014 | 6 | 1 |
| cases | 13,046 / 13,173 | 119 | 8 |
| alerting | 4,680 / 5,013 | 326 | 7 |
| secsol_server_lib | 7,456 / 7,469 | 9 | 6 |
| secsol_detection_engine | 1,977 / 1,997 | 0 | 13 |
| secsol_timelines | 1,956 / 2,005 | 0 | 15 |
| fleet_server | 7,139 / 7,158 | 6 | 17 |
| workflows_management | 5,848 / 5,873 | 0 | 27 |
| agent_builder | 7,698 / 7,748 | 7 | 29 |
| secsol_common | 2,779 / 2,810 | 0 | 32 |
| fleet_public, stack_connectors | see note | | |

`fleet_public` and `stack_connectors` were broken in that run by two harness bugs (a too-broad automock rewrite and a mock-runtime patch edge case); after the fixes, full `fleet_public` has 1 failing file and the re-checked `stack_connectors` files fail only on error snapshots. A clean full rerun was stopped in favour of measuring in CI. Error-snapshot failures also cause knock-on failures in later tests (a failed snapshot assertion ends the test early, shifting `uuid` counters and leaving queued `mockResolvedValueOnce` values), so regenerating clears more than the snapshot count.

**Migration cost.**

- One-time preset work, all generic (listed in phase 1): mirroring `@kbn/jest`'s resolver, jsdom globals, Kibana's Jest source rewrites, cycle-safe export getters, Jest-compatible `done`, mock printing, fake-timer options and hook returns, Jest-like jsdom resolution.
- Rstest gaps: the mock runtime and import cycles ([web-infra-dev/rstest#2201](https://github.com/web-infra-dev/rstest/issues/2201)), which is ~390 `fleet_server` failures, 11 `alerting_v2` files and most of `fleet_public`'s; and tests sharing the runner's realm (see "Risks and open items").
- Per package: regenerate snapshots (the largest bucket by far), then a handful of test edits each: mock factories reading a later `const`, `jest.mock(variable)`, assigning to a read-only module export or `requireMock` result, `toThrowErrorMatchingInlineSnapshot` at one location with different values, an empty `describe`, a few timing-sensitive `React.lazy` tests, and a couple of import cycles in source.

| Difficulty | Configs |
| --- | --- |
| Easy (snapshot regeneration plus a few edits) | secsol_entity_analytics, secsol_attack_discovery, secsol_management, secsol_detections, secsol_detection_engine, secsol_timelines, secsol_server_lib, lens, discover, apm, cases, alerting, workflows_management_server |
| Medium (27–32 non-snapshot failing tests, or not re-measured after the harness fixes) | workflows_management, agent_builder, secsol_common, stack_connectors |
| Blocked on #2201 (easy with a fix; ~39 files of mock rewrites in `fleet_server` alone without it) | fleet_server, fleet_public, alerting_v2 |

### Running it in CI

The harness lives in `src/dev/rstest_bench/` (scratch data in `target/rstest_bench/`). The `ci:bench-rstest` PR label adds a step that uploads one job per CI shard of each config (98 jobs for the 20 configs, shard counts from `.buildkite/sharded_jest_configs.json`). Each job runs on an on-demand `n2-standard-8`, CI's Jest machine type, and runs the shard three ways one after another: Jest `--runInBand` with a cold cache, Jest again with the warm cache, then Rstest with one worker. Both runners get exactly the files Jest picks for the shard. A report step annotates the build with per-config wall time, CPU time, peak RSS of the whole process tree (Rstest's workers included) and test counts, and uploads `report.json` and `categories.json`.

The `ci:bench-rstest-parallel` label runs the same 98 shards in CI's agent layout instead: 17 jobs, each holding as many shards as CI runs at once on a Jest agent (6). Jest runs them all at once from a cold cache, each `--runInBand` with CI's 4 GB heap limit; Rstest then runs them one after another with 6 workers each. The report compares each group's wall time, CPU time and peak process-tree RSS for the two phases, which is the agent time each runner needs for the same work.

Rstest's default pool, `forks`, starts a new process for every test file; Jest's `--runInBand` keeps one process and gives each file a fresh VM context. A `ci:bench-rstest-pool-<type>` label (`forks`, `threads`, `vmforks`, `vmthreads`) runs either layout with that pool; locally, set `BENCH_POOL` (e.g. `BENCH_POOL=vmForks`).

With `ci:bench-rstest-variants`, each parallel-layout job also runs Rstest without the export-getter patch (`BENCH_NO_CYCLE_SAFE=1`), with `isolate: false` (`BENCH_ISOLATE=false`, files in a worker share its module cache), and with both, one after another on the same agent; the report adds time and tests passed per variant. Locally: `RSTEST_VARIANTS="base nocycle noisolate both" src/dev/rstest_bench/run_group.sh ...`.

Locally: `SHARD=1/8 src/dev/rstest_bench/run_config.sh cases` or `src/dev/rstest_bench/run_group.sh g1 cases:1/8 cases:2/8`, then `node src/dev/rstest_bench/report.js target/rstest_bench/results`.

# Engineering plan: WebMCP in Kibana

Nov 2, 2026 · Eyo Okon Eyo

Companion to [PRD.md](./PRD.md). Requirement IDs and decision thresholds are defined there; this plan defines implementation order and evidence needed to pass each gate.

## Status and evidence rules

P0 has been executed for native connectivity and failure behavior. [P0 results](./p0/RESULTS.md) contain raw logs, executed harness snapshots, environment fingerprints, failures, and reproduction commands. Synthetic registration/discovery/JSON execution passed in an isolated Discover document and the user instance's login document; MCP cancellation propagation failed. The user's default space still redirects Discover to initial solution setup, which was not changed.

The [Chrome/MCP launch artifact](./p0/chrome_mcp_launch.md) records how the MCP server launched Chrome with WebMCP enabled and how the scripted client exercised the intended native discovery/execution path.

A Nov 2 review of the P0 logs and of the repository added findings and two decisions, recorded below: the registration mechanism becomes a `devOnly` plugin built in P1 (see the PRD's scope revision), and the packaging path is resolved by design with its proof assigned to V2. The review also surfaced an untested cancellation lead (`ontoolcancel`), a stack-trace leak on the regular MCP route, and a candidate request-identity seam in Discover.

G0 remains **blocked**: cancellation policy and Discover request-correlation proof are unresolved, and the fixture/evaluation protocol is not frozen. P1–P3, product build verification, and comparative evaluation have not run. Use the user-provided `http://localhost:5601` instance for subsequent validation; earlier isolated services were stopped. Keep documentation claims, repository observations, runtime measurements, and design proposals distinct.

For each gate, append a dated evidence record to this document or link a committed record beside it. Record operator/reviewer, Kibana commit and local diff, Node/browser/MCP versions, upstream commit where relevant, exact command/configuration, expected and actual outcome, artifact paths, failures, and disposition. Redact sensitive values. Use `pass`, `fail`, `blocked`, or `not run`; omitted evidence is not a pass. Recheck affected gates after implementation or environment changes.

Use commit-pinned source links for the selected environment. Mutable upstream `main` documents a possible path, not proof that a release or local installation supports it. Gate review records whether evidence permits the next phase; it does not introduce an extra user-approval step for routine reversible implementation.

## Repository observations and implications

These are source observations from the review, not executed checks. P0 records the repository revision and validates the selected packaging/runtime path.

| Observation | Source | Implication |
| --- | --- | --- |
| `devOnly` packages are documented as consumable only by other devOnly packages. | [Manifest types](../../../../../../src/platform/packages/private/kbn-repo-packages/modern/types.ts) | Do not make Discover depend on a devOnly plugin/package. Validate the actual dependency arrangement. |
| Distribution selection excludes devOnly plugins; bundle-build tests assert `devOnly: false`. | [Build configuration](../../../../../../src/dev/build/lib/config.ts), [existing tests](../../../../../../src/dev/build/tasks/build_bundles_task.test.ts) | A devOnly host is an option, but does not prove that code imported by regular plugins is absent from production. |
| The existing Discover browser tool dispatches `openInNewTab`; its handler does not await query results. It is a React component because the store, dispatch, and per-tab data container are only reachable through hooks. | [Existing consumer](../../../../../../src/platform/plugins/shared/discover/public/application/main/components/single_tab_view/discover_agent_builder_config.tsx), rendered from [main_app.tsx](../../../../../../src/platform/plugins/shared/discover/public/application/main/components/single_tab_view/main_app.tsx) | Leave it unchanged. Observe the pilot query's own terminal state. Take the same hook access through a headless hook beside it. |
| Discover's `internalState`, `runtimeStateManager`, and search session manager are created in `useState` on app mount; the per-tab data container is created in the tab view. `renderApp` returns only `unmount`; nothing flows back to the plugin instance. | [use_state_managers.ts](../../../../../../src/platform/plugins/shared/discover/public/application/main/state_management/hooks/use_state_managers.ts), [single_tab_view.tsx](../../../../../../src/platform/plugins/shared/discover/public/application/main/components/single_tab_view/single_tab_view.tsx), [plugin.tsx](../../../../../../src/platform/plugins/shared/discover/public/plugin.tsx) | `plugin.start()` cannot register the pilot tools. The registration seam is inside the mounted app. |
| `DataMsg` carries `fetchStatus`, `error`, and `query` only. A new `AbortController` is created per fetch and exposed by `getAbortController()`; `numberOfFetches` is closure-private. | [Data-state container](../../../../../../src/platform/plugins/shared/discover/public/application/main/state_management/discover_data_state_container.ts) | No invocation ID exists. Candidate seam: capture the controller after dispatch and treat identity change as replacement. The race between dispatch and controller creation must be tested; if it races, propose the smallest local change. |
| Three `devOnly` plugins exist (`developer_toolbar`, `dev_comments`, `inspect_component`). Dependents consume `developerToolbar` via `optionalPlugins`, an `import type`, and an `if (!developerToolbar) return` guard in `start()`. All current dependents are themselves devOnly. | [developer_toolbar manifest](../../../../../../src/platform/plugins/shared/developer_toolbar/kibana.jsonc), [dev_comments plugin](../../../../../../src/platform/plugins/private/dev_comments/public/plugin.tsx), [inspect_component manifest](../../../../../../src/platform/plugins/private/inspect_component/kibana.jsonc) | Precedent for the mechanism. `requiredPlugins` on a devOnly plugin breaks production startup; `optionalPlugins` is tolerated by the plugin system. |
| The optimizer defines `process.env.NODE_ENV` and `process.env.IS_KIBANA_DISTRIBUTABLE` per build, with production mode, `sideEffects`, `usedExports`, and minification on for `--dist`. A dynamic `import()` under a constant-false guard is removed at the module-graph level and its chunk is not emitted (measured on the optimizer's integration harness, 6/6; the temporary test was not kept). A statically imported module with a guarded call was also removed, but only by minifier dead-code elimination, which any top-level side effect defeats. | [DefinePlugin](../../../../../../packages/kbn-rspack-optimizer/src/config/create_single_compile_config.ts), [Monaco precedent](../../../../../../src/platform/packages/shared/shared-ux/code_editor/impl/react_monaco_editor/editor.tsx) | Gate Discover's tool module behind a guarded dynamic import, never a static import. Promote the probe to a permanent optimizer test. |
| Cross-plugin imports resolve in-graph in the unified compile; the dist-only validation checks targets, not manifest declarations; the ESLint manifest rule accepts `optionalPlugins`. `devOnly` packages are placed in root `devDependencies`. | [entry_generation.ts](../../../../../../packages/kbn-rspack-optimizer/src/utils/entry_generation.ts), [validation plugin](../../../../../../packages/kbn-rspack-optimizer/src/plugins/cross_plugin_target_validation_plugin.ts), [package.js](../../../../../../src/platform/packages/private/kbn-repo-packages/modern/package.js) | Nothing would catch a value import of the devOnly plugin hoisted outside the guard. Deliver helpers on the start contract and add a lint restriction. Discover's server must never import it. |
| Query update, submit/fetch, and mode transition are separate actions. Mode changes reset state and write a preference. | [Tab-state actions](../../../../../../src/platform/plugins/shared/discover/public/application/main/state_management/redux/actions/tab_state.ts) | Pilot begins in ES\|QL mode; no mode-switch tool. Audit the complete chosen query path for side effects. |
| Agent Builder's handler returns no result to the model; schema conversion uses `unrepresentable: 'any'`. | [Browser tool definition](../../../../../../x-pack/platform/packages/shared/agent-builder/agent-builder-browser/tools/browser_api_tool.ts) | No direct adapter/migration or dependency on this conversion helper in the pilot. |
| Sample-data installation can set `defaultIndex`; polling has no signal/deadline parameter. Home declares `dataViews` but does not receive it in its current `start()` signature. | [Provider](../../../../../../src/platform/packages/shared/home/sample_data_card/src/services.tsx), [poller](../../../../../../src/platform/packages/shared/home/sample_data_card/src/hooks/poll_sample_data_status.ts), [Home plugin](../../../../../../src/platform/plugins/shared/home/public/plugin.ts) | Preinstall fixtures. No Home/card refactor in this experiment. |

## Sequence and scope

```mermaid
flowchart LR
  P0["P0: native spike + frozen protocol"] --> G0{"Evidence complete?"}
  G0 -->|yes| P1["P1: devOnly webmcp plugin + two Discover tools"]
  G0 -->|no| STOP["Record failure or bounded follow-up"]
  P1 --> G1{"V1–V8 pass?"}
  G1 -->|yes| P2["P2: comparative evaluation"]
  G1 -->|no| FIX["Resolve failure before evaluation"]
  P2 --> G2{"Frozen decision rule passes?"}
  G2 -->|yes| P3["P3: consider second consumer"]
  G2 -->|no| STOP
```

WebMCP is tested in P0, rather than postponed until general availability. Production exposure is a separate future project whose policy and controls must precede exposure. A successful developer experiment does not authorize it.

## P0. Native integration spike and protocol

**Goal:** establish the browser/MCP path and a falsifiable experiment before creating infrastructure. Keep spike code throwaway; retain reproducible instructions and evidence.

1. Record Node from `.nvmrc`, Kibana/ES revisions, disposable backend identity, dedicated browser profile, exact Chrome build/channel, and MCP package version or source commit. Do not use a floating `latest` in the recorded reproduction.
2. Verify selected-version support. Upstream [configuration](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/configuration.md) describes experimental WebMCP/third-party categories and a Chrome feature flag. [Tool reference](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/tool-reference.md) distinguishes debugging-tool discovery. Verify actual installed `--help` and available MCP tools; copy the working launch configuration into the evidence record. Do not present upstream flag examples as locally tested commands.
3. Register a read-only tool through actual `document.modelContext` in dev Kibana. Injection through `evaluate_script` is acceptable for setup, but discovery and invocation must use MCP's WebMCP/third-party tools. Test `debugging: true` and record which category lists it. Demonstrate structured success, authored failure, invocation cancellation, unregister, re-register, and navigation/context loss. Record the outer MCP result versus the application envelope separately. Browser API reference: [Chrome imperative API](https://developer.chrome.com/docs/ai/webmcp/imperative-api).
4. Check the actual page's secure-context eligibility, relevant response Permissions-Policy, and top-level-frame behavior. Unsupported configurations must have a documented inactive path. Do not set `exposedTo` or claim iframe support.
5. Trace the Discover query path: identify the experiment tab, a state-revision mechanism, submission boundary, request correlation, terminal result/error stream, cancellation API, and observer teardown. Record exact symbols/paths. Test that a completion from another request cannot satisfy the waiter. If existing services cannot supply reliable identity/completion, stop and document the required bounded change before P1.
6. Packaging — **decided Nov 2, proof assigned to V2.** A `devOnly` `webmcp` plugin (`browser: true`; `server` only if the opt-in config needs it) holds the mechanism. Discover lists it under `optionalPlugins`, passes it through `DiscoverServices` the way `agentBuilder` is passed, imports only types, and loads its own tool module through a `process.env.NODE_ENV !== 'production'` dynamic import inside a headless hook. Value helpers are delivered on the plugin's start contract so there is nothing in it worth value-importing. Record how opt-in is configured and inspected.
7. Prepare synthetic fixture data outside timed runs. Freeze a small read-only ES|QL query catalog with IDs, descriptions, fixed time range, limited result sizes, expected terminal outcomes/counts, and independent oracle queries/assertions. Restrict the pilot to those IDs. Freeze exact success/error envelope fields, count meanings, proposed limits (30 seconds/call, one query/tab, 4 KiB input, 8 KiB output), and how limits are measured. State cleanup/reset semantics.
8. Freeze the PRD evaluation protocol: three task variants, five paired repetitions each, five-minute task budget, balanced order, identical agent/model configuration and fixture information, and proposed correctness/time/intervention thresholds. Record a protocol version. Run untimed baseline setup checks; do not tune acceptance thresholds to observed comparative outcomes.

**Fallback decision:** if native MCP discovery fails, capture the exact failure, versions, and a minimal reproduction. Check the documented debugging category and a suitable pinned upstream commit before proposing a workaround. Calling documented browser `getTools()`/`executeTool()` through evaluation can diagnose browser behavior, but is a separate transport result. A custom window global requires an explicit scope amendment and cannot pass H2 or silently replace the native experiment.

**Executed P0 findings:** native discovery works on the pinned setup, so no custom transport is justified for discovery. The regular and debugging routes have different JSON/error wrappers. Both failed to propagate MCP client cancellation; direct browser cancellation reached the handler after settling. Resolve that gap explicitly before promising end-to-end cancellation. Discover's data container exposes cancellation and terminal-state subjects, but no per-invocation ID on `DataMsg`; matching only the next terminal emission is not sufficient. Exact source trace and unverified work are recorded in [P0 results](./p0/RESULTS.md).

**Review findings on the P0 logs (Nov 2):**

- `document.modelContext` on the tested build exposes `ontoolchange`, `ontoolactivated`, and `ontoolcancel` in addition to `registerTool`/`getTools`/`executeTool`. `ontoolcancel` was not exercised. Probe it before choosing between an upstream MCP fix and a weakened R6.
- On a thrown handler error the regular route returned `status: "Error"` with a stack containing local filesystem paths; the debugging route returned a clean MCP `isError`. The leak originates in the MCP server. Pipeline rule: never throw; always return an authored envelope object (a `void` return serialized as the string `"undefined"`).
- Annotation keys differ by surface: the page reads back `readOnlyHint`/`untrustedContentHint`/`consequentialHint`/`debugging`; `list_webmcp_tools` prints `readOnly`/`untrustedContent`/`consequential`. V1 and V8 assertions must name the surface they read.
- The user-instance probe ran on `/login`, not Discover; its recorded headers are the login document's. Discover-document evidence on that instance is still open. The isolated run did cover a Discover document.
- The page reported the `tools` policy allowed while the `Permissions-Policy` header omitted it. No header kill switch exists; not registering is the only control.

**Remaining P0 order:** (a) ~~probe `ontoolcancel`~~ done: CDP cancellation reaches the handler signal; the gap is the MCP server not passing a signal ([G0 results](./p1/RESULTS.md)); (b) ~~seam~~ done: controller identity works, next-COMPLETE does not, no Discover change needed; (c) R6 contract proposed in the G0 results — tool-owned deadline as the guarantee, upstream one-line fix for client cancellation, reported as [chrome-devtools-mcp#3405](https://github.com/ChromeDevTools/chrome-devtools-mcp/issues/3405) on Nov 4; needs the PRD requirement text updated on acceptance; (d) ~~reach a Discover document on the user instance~~ done (solution picked in the UI); (e) ~~freeze catalog, envelope, limits, and protocol~~ done: [protocol v1](./protocol/PROTOCOL.md), [catalog v1](./protocol/catalog.json) with oracle counts from [`setup_fixture.ts`](./protocol/setup_fixture.ts).

**Exit G0:** evidence establishes native discovery/execution; selected limits, query path, fixtures/oracle, protocol, and remaining limitations are written down. Resolve mandatory unknowns or record a blocked/no-go spike. Plugin work may start in parallel with (a)–(d) because its contract does not depend on them; the Discover query tool may not.

## P1. `webmcp` plugin and two Discover tools

**Scope:** a `devOnly` `webmcp` plugin that owns the mechanism, plus `discover_get_experiment_state` and `discover_run_fixture_query` as defined in the PRD, consumed from Discover through a headless hook. No Home changes, Agent Builder migration, separate contract/mock package, navigation tools, automatic action bridge, or rendering of any kind.

**Plugin contract (`webmcp` start):**

- `defineTool<Ctx>(def)` — returns a plain definition: `name`, `description`, strict bounded `input`/`output` schemas, annotations (`readOnlyHint`, `consequentialHint`, `untrustedContentHint`, `debugging`), `availability(ctx)` returning `{status: 'available'} | {status: 'unavailable', reason}`, `handler(ctx, input, {signal, deadline})`, and `examples` (valid and invalid inputs with expected envelope shape or error code). `Ctx` is the adopter's own narrow interface, declared by the adopter and faked by the adopter in tests.
- `register(def, ctx, signal) → handle`, one tool per call; never rejects. The handle is the registration object itself with a live `status` and no identity field: the object is the identity, and `snapshot()` lists registrations in order. Each registration owns a controller and hands the browser `AbortSignal.any([callerSignal, own])`, so the caller's signal or `dispose()` removes it and disposing an older registration cannot remove a newer one. Batch registration was dropped: an adopter registers related tools in sequence and disposes the first if the second fails. No public registration observable: the browser's `getTools()` and `toolchange` event are the authoritative view, and the only other readers (V7 lifecycle tests, a tier-3 registry-vs-browser divergence check) use a `snapshot()` on the injectable adapter boundary. Tools stay registered when unavailable and answer with an authored `unavailable` error so the agent learns why, rather than being withdrawn. A public observable is a P3 addition if a second registrar or an activity UI ever needs one.
- The pipeline, owned by the plugin and runnable without a browser: validate → availability → authorize (no-op default) → execute with deadline and signal → normalize to the `ok`/`code`/`effect` envelope → output budget → privacy-safe lifecycle event. `executeDefinition(def, ctx, input)` runs it headlessly.
- `runToolConformance(def, {makeCtx})` — a Jest preset that drives every `example` plus generic cases (unknown keys, oversize input, aborted signal, handler throw → authored error, `void` return → authored error).
- `dumpCatalog(defs)` — `{tools: [{name, description, inputSchema}]}`, the `webmcp-evals` `schema.json` shape, producible from a script with no runtime.
- Activation follows the developer toolbar's config affordance: `webmcp.enabled` defaults to dev mode and accepts only `false` outside it, so nothing is passed to the dev server and `webmcp.enabled: false` turns the experiment off. The plugin does not depend on the toolbar. Signett ideas retained: status, trusted context vs untrusted input, authorize-before-confirm as a pipeline step, error taxonomy with repair hints, output budget, lifecycle events, injectable test boundary. Idempotency keys and journals are not adopted.

**Discover consumption:**

- `kibana.jsonc`: `optionalPlugins` gains `webmcp`. `DiscoverStartPlugins` and `DiscoverServices` gain `webmcp?: WebmcpStart` via `import type`, passed through `buildServices` like `agentBuilder`.
- `useDiscoverWebmcpTools()` is called from `MainApp` beside `DiscoverAgentBuilderConfig`. It reads `webmcp` from services, builds `DiscoverToolContext` from the same hooks the Agent Builder component uses (dispatch, current tab selectors, `useCurrentTabDataStateContainer`), and in an effect: `if (process.env.NODE_ENV === 'production' || !webmcp) return;` then `import('../../webmcp/register_discover_tools')` and `register(defs, ctx, effectSignal)`. The effect's abort is the registration's lifetime. It returns nothing and renders nothing.
- `discover/public/webmcp/` holds definitions as data, the `DiscoverToolContext` adapter, and the handlers. No React in that directory. Nothing outside the hook imports from it; a `no-restricted-imports` entry enforces that and forbids non-type imports of `@kbn/webmcp-plugin/*` anywhere in Discover. Discover's server never references the plugin.

**Implementation order**

1. Plugin skeleton with the start contract above, the headless pipeline, `runToolConformance`, `dumpCatalog`, and the `document.modelContext` adapter behind feature detection with the adapter boundary injectable for tests. The adapter handles the annotation-key rename on the listing side.
2. Use bounded strict schemas with plain JSON-compatible inputs/outputs. Reject unknown fields, oversize serialized arguments, unknown fixture IDs, and unsupported values before side effects. If deriving JSON Schema from Zod, fail on unrepresentable constructs and verify parity; do not silently widen to `any`. Do not pull platform pilot contracts from the x-pack Agent Builder helper.
3. Implement opaque target tokens bound to tab identity, mode, experiment fixture, and a relevant state revision. The state reader supplies the token. Query invocation validates it immediately before synchronous dispatch. User-driven changes invalidate it; tool-owned updates are correlated explicitly. No refs-based retargeting. Check call-time application eligibility/capabilities while preserving backend enforcement.
4. Observe the matching request's terminal state and return the fixed allowlisted summary. Dispatch is the UI-state commit boundary; track `effect: applied` after that point. Query errors are authored failures with the observed effect, not successful empty results. Transport/serialization errors after dispatch must preserve uncertainty in diagnostics.
5. Combine caller cancellation and the end-to-end deadline using the supported APIs recorded in P0. Cancel supported search work and release observers on terminal paths. Never use only `Promise.race` to abandon continuing work. Reject overlapping queries with `busy`. If completion/cancellation remains uncertain, quarantine the tab and require fixture reset rather than accepting another query. A late abort must not rewrite a known successful completion as effect-free cancellation.
6. Give each registration generation ownership of its disposal. Handle disposal before asynchronous registration resolves, StrictMode mount/unmount, partial registration failure, duplicate names, app departure, and hot reload. Old cleanup cannot unregister a replacement. Keep registration and execution signals separate; app departure also triggers the explicit invocation policy.
7. Guardrails for the production claim: the permanent optimizer integration test (guarded dynamic import and its chunk absent in dist), the Discover lint restriction, and a build-time check that greps the built Discover bundle for a marker exported only from `discover/public/webmcp/`. **Done in slice 4** (Nov 3): `rspack_compile.test.ts` case, the `.eslintrc.js` override for Discover, and the `AssertNoDevOnlyPlugins` build task.

**PR slices:** (1) the `webmcp` plugin alone, with pipeline, conformance, catalog export, adapter, and lifecycle tests — no consumer. (2) Discover wiring, the headless hook, and `discover_get_experiment_state`, which needs neither correlation nor cancellation and can clear V1–V4, V7, V8, V11 while the seam question is open. (3) `discover_run_fixture_query` with target, completion, and cancellation tests, after G0's seam and R6 decisions. (4) Guardrails from step 7 and the V2 production checks. Do not advertise the query workflow until both registrations can succeed; temporary state-reader-only development must be explicitly identified in evidence. Keep required gating and tests in the same slice as exposed behavior.

**Exit G1:** all V1–V8 and V11 checks pass for the final P1 revision, including native MCP execution and production inactivity evidence. Record test commands, artifacts, unresolved limitations, and code-owner review disposition (`@elastic/kibana-discover` for Discover; owner of the new plugin to be chosen). Do not begin benchmark runs on a partially validated tool set.

## Verification matrix

These are planned acceptance checks, not results. Prefer focused unit tests for deterministic invariants and a small browser integration suite for actual Discover/browser behavior. Use Scout for new automated Kibana browser tests; follow its applicable skill when implementation begins. A mocked browser boundary alone cannot prove V1 or production build behavior.

| Check | PRD requirements | Cases and required evidence | Gate | Status |
| --- | --- | --- | --- | --- |
| V1 Native path | R1 | Pinned environment/configuration; discover exact tool schemas and invoke both tools through the correct MCP category; capture transport and application results. Repeat after P1, not only the throwaway spike. | G0/G1 | P0 synthetic path passed; **P1 state tool passed natively** through the session's chrome-devtools MCP ([P1 results](./p1/RESULTS.md)); query tool not run |
| V2 Activation and production boundary | R2 | Dev registers by default; dev with `webmcp.enabled: false`, unsupported API, and plugin-absent paths register nothing and attach no pilot listeners. Per packaging layer: `webmcp` absent from the distributable's plugin list and from `node_modules`; Discover's built bundle contains no marker from `discover/public/webmcp/` and emits no chunk for it; a production-built artifact with opt-in forced on shows no tools in either MCP category and no proposed globals; the optimizer integration test and lint restriction are present. | G1 | **pass for the dist bundles and the production-mode runtime** (slice 4, [V2 record](./p1/v2_production_boundary.md)): optimizer test and lint restriction in place and proven to fire; dist build with devOnly excluded has no pilot marker and no pilot chunk; production-mode server refuses a forced `webmcp.enabled` (no plugin owns it), loads 211 plugins without `webmcp`, and `document.modelContext.getTools()` is `[]` on `/app/discover` with no pilot globals; build task `AssertNoDevOnlyPlugins` added and **passed inside a real `node scripts/build` on Dec 10** (plugin absent from the build tree and its `node_modules`, no pilot marker in 1719 bundle files). Not produced: the tar/zip archives themselves |
| V3 Validation | R3 | Unknown keys/IDs, oversized payload, malformed token, wrong types, and schema-conversion incompatibility; assert no dispatch/fetch. Verify advertised schema and runtime validation agree. Note: on the third-party MCP route the server validates `params` against the advertised schema with ajv before calling the page, so the advertised schema is the enforcement there. | G1 | unknown-key rejection observed at the MCP server for the state tool; rest not run |
| V4 Target identity | R4 | Switch tabs/change revision between discovery and invocation; close target or depart app during execution; no changes reach a replacement tab. | G1 | stale target rejected natively before dispatch (slice 3 check); close/depart during execution not run |
| V5 Completion | R5 | Slow success, empty success, query error, and unrelated/stale completion. Assert terminal state belongs to the call; compare UI/Discover state independently of returned success. | G1 | seam measured (G0 spike); native completion correlated and oracle-checked for fx_errors (33) and fx_by_host (5) in slice 3; query error and superseded cases unit-tested with a fake container |
| V6 Cancellation and limits | R6 | Pre-abort, abort before/after dispatch, deadline, overlapping invocation, unconfirmed cancellation, and late completion. Verify effect classification, no retry, observer cleanup, and quarantine/reset behavior. | G1 | CDP cancellation reaches the handler signal and fires `toolcancel` (G0 probe); the shipped MCP server does not pass a signal, so client cancellation stays blocked upstream; pipeline deadline/abort cases pass in unit tests; pilot checks not run |
| V7 Registration lifecycle | R7 | StrictMode, delayed registration after disposal, duplicate names, older-registration cleanup, unmount/remount, and hot reload. No leaked or incorrectly removed tools. | G1 | unmount/remount and same-document query change observed natively; unit cases pass with the fake adapter; StrictMode and hot reload not run |
| V8 Output/privacy | R8 | Only declared JSON fields; synthetic sensitive markers absent from outputs/errors; byte caps on multibyte data; no raw backend error or URL; serialization failure after effect is not reported as effect-free. | G1 | not run |
| V9 Comparative tasks | R9 | Frozen manifest; 15 runs/arm; all raw results, resets, failures, independent oracle outcomes, elapsed time, intervention counts, and per-variant aggregates. Apply the PRD rule unchanged. | G2 | not run |
| V10 Evidence and decision | R10 | Reproduction commands, revisions/diffs, artifact locations, deviations, engineering effort, reviewer disposition, and signed/dated decision. Attribute documentation claims separately from measurements. | G0/G1/G2 | P0 record added; human review and later decisions pending |
| V11 Evaluability | R11 | `dumpCatalog` output validates against the `webmcp-evals` schema shape and `webmcp-evals local`/`simulate` run on it; `runToolConformance` passes for both Discover definitions with a fake `DiscoverToolContext` in plain Jest with the plugin not activated; tier-3 output from the native route equals the headless pipeline output for the same example. | G1 | not run |

V2's required claim is runtime inactivity and no exposed pilot surface in production. Package-selection tests alone cannot establish that claim for code integrated into Discover. A production-built runtime check is required. Physical omission of pilot modules is an additional claim: make it only with asset/module-graph evidence. Reuse existing distribution tests where relevant, but test the integration-specific path too.

**Eval tiers behind V11** (plugin provides the left column; an adopter provides only a context fake, a page-setup step, and tasks):

| Tier | Checks | Runs on |
| --- | --- | --- |
| 1 Schema/description | Faithful schemas, description quality, tool selection | `dumpCatalog` → `webmcp-evals local`/`simulate`/`analyze`; no Kibana |
| 2 Handler conformance | Envelope, error taxonomy, budget, never-throw, deadline, stale target, availability | `runToolConformance` in Jest; no browser |
| 3 Native round-trip | Browser and MCP route agree with tier 2 | Scout against a **non-dist, dev-mode** Kibana (both the build guard and devOnly discovery require it); `list_3p_developer_tools`/`execute_3p_developer_tool` |
| 4 Agent task | Does the tool help an agent (the PRD's A/B)? | `@kbn/evals` suite with a task manifest and independent oracle |

## P2. Comparative evaluation and decision

Execute the frozen protocol (v2, [`protocol/protocol.json`](./protocol/protocol.json)) against the P1 revision that passed G1. Arm A uses existing browser tools; arm B adds only the four Discover WebMCP tools named in the manifest. Keep prompts, fixture knowledge, model/settings, task budgets, start/reset state, and allowed general browser tools equivalent. Use independent agent contexts and balance order. Capture discovery, navigation, failed attempts, recovery, and intervention time inside the task clock.

Have the independent fixture oracle check final query identity and observable terminal outcome. Do not use the tool's own `ok` as the oracle. Save every run, including transport failures and abandoned tasks. Assign unsuccessful runs the full five-minute budget for the all-run timing comparison and report actual durations separately. Report success counts and successful-run times alongside the penalized comparison.

Apply the PRD's frozen threshold: B at least 14/15 correct, no fewer correct completions or more human interventions than A, at least 20% lower median all-run elapsed time, and all V1–V8 invariants passing. Report per-variant results and small-sample limitations. Any protocol adjustment creates a new version and fresh runs; retain prior evidence. Record engineering effort and likely maintenance burden without treating them as measured production costs.

**Exit G2:** complete V9/V10 and record `go`, `no-go`, or `inconclusive`, with H1 and H2 assessed separately. A go permits considering P3. A failed or inconclusive result needs a specific bounded follow-up question, not an automatic larger catalog. No production release or Core promotion follows this decision.

## P3. Conditional reuse investigation

Start only after G2 passes and a named second application consumer has an actual workflow. Compare its validation, lifetime, output, target, and cancellation needs with Discover and adjust the `webmcp` contract only for demonstrated differences. Promotion of the plugin beyond `devOnly`, a separate contract package, or public hooks are P3 questions; choose ownership and validate module dependencies then. Preserve domain logic reuse without promising unchanged tool definitions across audiences/transports.

Separate proposals are required for a UI Actions bridge (including `isCompatible` at call time), Agent Builder integration (including result return and configuration ownership), and broader query input. Improvement noted for the developer toolbar: an item that lists the WebMCP tools currently registered on the page (name, annotations, registration status) through `developerToolbar.registerItem`, as a read-only view that leaves the registry headless; the toolbar stays an optional consumer, never a gate. Do not migrate `discover_run_query` before the relevant integration exists. Core promotion depends on demonstrated architectural need and ownership, not browser shipment.

Production work is separate: policy design and implemented safeguards precede any production adapter activation. Include server authorization, appropriate confirmation, privacy/output contracts, limits, disable behavior, deployment/browser compatibility, and embedding review. A metadata availability flag is not a production readiness gate.

## Implementation checks and evidence record

Use `.nvmrc` Node. Run bootstrap when required by repository guidance. For implementation slices, run scoped Jest, type checking for the affected project, lint, and the repository's `node scripts/check.js --scope=local|staged|branch` validation as appropriate to the change. Run the selected browser integration suite and V2 production verification before G1. Record exact commands and results; unavailable dependencies or build capacity leave checks blocked, not passed. This documentation revision itself does not claim those implementation checks ran.

For the new plugin, follow the current generator/manifest conventions, regenerate derived files (`node scripts/regenerate_moon_projects.js --update --filter <pkg>`), validate dependencies, and check owner and bundle-budget requirements. A devOnly plugin has no `pageLoadAssetSize` entry in production; Discover's own limit must not grow from the thin hook beyond noise. Tier-3 browser tests and the P0 probe both require a non-dist, dev-mode Kibana; a "no tools" result against a dist build is expected, not a failure. Do not add scaffold-only packages or mock packages for hypothetical consumers.

Copy this record for each gate/check; replace placeholders with observed values:

```text
Gate/check and protocol version:
Status: not run | pass | fail | blocked
Date, operator, reviewer disposition:
Kibana commit + local diff/artifact; ES/fixture revision:
Node, Chrome, MCP version/commit; agent/model/settings if applicable:
Configuration and exact reproduction commands (redacted):
Expected outcome:
Actual outcome, including failures and effect classification:
Artifact paths (logs, assertions, screenshots, build evidence):
Limitations/deviations and next action:
```

| Gate | Required record | Current status |
| --- | --- | --- |
| G0 | Native spike, frozen protocol/catalog/contracts/limits | **pass, with R6 carried open**: native path measured, packaging decided, R5 accepted and written into the PRD, protocol v1 and catalog v1 frozen; client cancellation remains blocked upstream and is tracked as an open requirement rather than a gate blocker |
| G1 | Final P1 revision with V1–V8, V11, and review disposition | in progress; both tools implemented and executed natively; V1/V2/V4/V5 observed (V2 at bundle, build-tree and production-runtime level), V3/V7 partial, V6/V8 not run |
| G2 | V9/V10, raw comparative results, separate H1/H2 decisions | not run |

Runtime results are in [P0 evidence](./p0/RESULTS.md). The next work is to resolve the listed G0 blockers on the user-provided instance. No full G0 pass is claimed.

```text
Gate/check and protocol version: P1 slice 1 (webmcp plugin, no consumer)
Status: implemented; unit checks pass; V1/V2 native and production checks not run
Date, operator, reviewer disposition: Nov 2, 2026; Claude (Fable 5.1) with Eyo Okon Eyo; review pending
Kibana commit + local diff/artifact: 654a9a47c082 + uncommitted src/platform/plugins/shared/webmcp (plus bootstrap-generated edits to package.json, pnpm-lock.yaml, pnpm-workspace.yaml, tsconfig.base.json, .github/CODEOWNERS)
Node, Chrome, MCP version/commit: Node v24.22.1; browser not exercised in this slice
Configuration and exact reproduction commands:
  node scripts/kbn bootstrap --no-validate
  node scripts/regenerate_moon_projects.js --update --filter @kbn/webmcp-plugin
  node scripts/generate codeowners
  node scripts/jest src/platform/plugins/shared/webmcp
  node scripts/type_check --project src/platform/plugins/shared/webmcp/tsconfig.json
  node scripts/eslint src/platform/plugins/shared/webmcp
Expected outcome: contract, headless pipeline, registry with generation ownership and batch rollback, strict catalog export, conformance preset, activation gates (dev + opt-in + API), all testable without a browser
Actual outcome: Jest 5 suites / 41 tests pass; tsc exit 0; eslint/oxlint clean. Opt-in config `webmcp.enabled` defaults to false and accepts only false outside dev.
Artifact paths: src/platform/plugins/shared/webmcp/{public,server}/**, public/*.test.ts
Limitations/deviations and next action: no native registration exercised (fake adapter only); no Discover consumer yet (slice 2); `ontoolcancel` and the Discover seam (G0) still open; permanent optimizer stripping test and Discover lint restriction belong to slice 4.
```

```text
Gate/check and protocol version: P1 slice 2 (Discover wiring, headless hook, discover_get_experiment_state)
Status: implemented; unit checks pass; V1 native, V2 production, V4 (target rejection) not run
Date, operator, reviewer disposition: Nov 3, 2026; Claude (Fable 5.1) with Eyo Okon Eyo; review pending
Kibana commit + local diff/artifact: on top of c0bbfb76b0cc (branch feat/webmcp-plugin); Discover manifest, types, build_services, tsconfig, main_app, single_tab_view/use_discover_webmcp_tools.ts, public/webmcp/**
Node, Chrome, MCP version/commit: Node v24.22.1; browser not exercised in this slice
Configuration and exact reproduction commands:
  node scripts/jest src/platform/plugins/shared/discover/public/webmcp
  node scripts/eslint src/platform/plugins/shared/discover/public/webmcp <changed Discover files>
  node scripts/type_check --project src/platform/plugins/shared/discover/tsconfig.json
  node scripts/plugin_check --dependencies discover
Expected outcome: `webmcp` reaches Discover as an optional start dep through DiscoverServices (type-only import); a headless hook in MainApp registers tools behind `process.env.NODE_ENV !== 'production' && webmcp` via dynamic import; the state tool returns {target, mode, timeRange?, fetchStatus} and never query text; definitions and registration are testable with a fake context and the plugin's fake adapter.
Actual outcome: Jest 3 suites / 21 tests pass (conformance preset on the real definition, target-token properties, registration through the real registry with the fake adapter); tsc exit 0 for the Discover project; eslint clean; plugin_check shows webmcp as a matching optional dependency.
Artifact paths: src/platform/plugins/shared/discover/public/webmcp/{tool_context,register_discover_tools}.ts, definitions/get_experiment_state.ts, *.test.ts; application/main/components/single_tab_view/use_discover_webmcp_tools.ts
Limitations/deviations and next action: the hook itself has no unit test (it only wires hooks to refs; covered by tier 3 later); the target token is produced but nothing validates it yet (slice 3); the state tool reports any tab's state rather than refusing outside an "experiment tab" (PRD wording to reconcile: a reader that refuses to say the mode is not useful to an agent trying to reach the right state); no lint restriction yet on value imports of the plugin (slice 4); native round-trip not run.
```

```text
Gate/check and protocol version: V1 native round-trip, P1 state tool
Status: pass for discover_get_experiment_state; V2/V4/V6 not run
Date, operator, reviewer disposition: Nov 3, 2026; Claude (Fable 5.1) through the session's chrome-devtools MCP, with Eyo Okon Eyo; review pending
Kibana commit + local diff/artifact: b150456b2697 running as the user's dev server with webmcp.enabled: true; default space solution set to classic in the UI
Node, Chrome, MCP version/commit: Node v24.22.1; Chrome 156.0.8078.76; chrome-devtools-mcp 1.12.0 with --categoryExperimentalWebmcp --categoryExperimentalThirdParty --chromeArg=--enable-features=WebMCP
Configuration and exact reproduction commands: interactive MCP calls recorded step by step in research/p1/RESULTS.md; scripted equivalent: WEBMCP_MCP_ENTRY=<pinned entry> node src/platform/plugins/shared/webmcp/research/p1/round_trip_probe.ts (writes outside the repo)
Expected outcome: tool registered by Discover appears only in list_3p_developer_tools; execute returns the bare envelope; invalid input rejected; target changes with the query; tool removed on app departure and restored on return
Actual outcome: all observed as expected. Invalid input was rejected by the MCP server's ajv check against the advertised schema, not by the pipeline. Re-registration after remount took ~300 ms.
Artifact paths: research/p1/RESULTS.md (observations), research/p1/round_trip_probe.ts
Limitations/deviations and next action: earlier scripted runs were invalidated by HMR reloads caused by the probe logging inside the plugin directory; the probe's default output now lives in the OS temp dir. Next: V2 production checks (slice 4) and the G0 seam/cancellation work before the query tool.
```

```text
Gate/check and protocol version: G0 exit, protocol v1
Status: pass (R6 carried as an open requirement)
Date, operator, reviewer disposition: Nov 3, 2026; Claude (Fable 5.1) with Eyo Okon Eyo; R5 accepted by Eyo, R6 explicitly left open by Eyo; fixture choice: synthetic index
Kibana commit + local diff/artifact: branch feat/webmcp-plugin at db7269e0c7b6 plus this record
Node, Chrome, MCP version/commit: Node v24.22.1; Elasticsearch at localhost:9200 (user's dev instance) for the oracle
Configuration and exact reproduction commands:
  node src/platform/plugins/shared/webmcp/research/protocol/setup_fixture.ts            # creates webmcp_fixture (200 docs, seed 20260101) and prints oracle counts
  WEBMCP_FIXTURE_CHECK=1 node src/platform/plugins/shared/webmcp/research/protocol/setup_fixture.ts   # oracle only; exit 2 on drift from catalog.json
Expected outcome: deterministic counts for the five catalog queries; protocol v1 frozen with three task variants, arms, run counts, decision rule and caveats
Actual outcome: fx_all 200, fx_errors 33, fx_by_host 5, fx_api_large 39, fx_none 0; check mode exit 0 against the frozen catalog
Artifact paths: research/protocol/PROTOCOL.md, research/protocol/catalog.json, research/protocol/setup_fixture.ts
Limitations/deviations and next action: the fixture lives on the user's dev Elasticsearch, not a disposable backend (PRD asks for disposable; acceptable for development, must be disposable for P2 runs); R6 open; next is P1 slice 3 (discover_run_fixture_query) against catalog v1.
```

```text
Gate/check and protocol version: P1 slice 3 (discover_run_fixture_query), protocol v1
Status: implemented; unit checks pass; V4/V5 observed natively; V2/V6/V8 not run
Date, operator, reviewer disposition: Nov 3, 2026; Claude (Fable 5.1) with Eyo Okon Eyo; review pending
Kibana commit + local diff/artifact: on top of 8b0036e53238 (branch feat/webmcp-plugin); discover/public/webmcp/{fixture_catalog,definitions/run_fixture_query}.ts, tool_context.ts (data/runEsql), register_discover_tools.ts, single_tab_view/use_discover_webmcp_tools.ts
Node, Chrome, MCP version/commit: Node v24.22.1; Chrome 156; chrome-devtools-mcp 1.12.0 (session server)
Configuration and exact reproduction commands:
  node scripts/jest src/platform/plugins/shared/discover/public/webmcp
  node scripts/eslint src/platform/plugins/shared/discover/public/webmcp
  node scripts/type_check --project src/platform/plugins/shared/discover/tsconfig.json
  interactive MCP calls as recorded in research/p1/RESULTS.md ("Slice 3")
Expected outcome: catalog query runs through Discover's own update+fetch path; completion correlated by controller identity; stale target rejected before dispatch; row counts equal the frozen oracle
Actual outcome: fx_errors rows 33, fx_by_host rows 5 (oracle match); stale target → stale_target/effect none; Discover URL shows the catalog ES|QL; 44/44 Jest; eslint clean
Artifact paths: research/p1/RESULTS.md (Slice 3 section); discover/public/webmcp/**
Limitations/deviations and next action: busy, query_failed, superseded and deadline paths are unit-tested only; residual hazard of a pre-existing in-flight request completing during the wait is documented, not detectable; next: slice 4 guardrails (V2), then P2.
```

```text
Gate/check and protocol version: P2 preparation — evaluation harness on @kbn/evals, protocol v1
Status: harness implemented; dry run executed end to end with a scripted model (no LLM); scored runs not started
Date, operator, reviewer disposition: Nov 3, 2026; Claude (Fable 5.1) with Eyo Okon Eyo; runtime choice (@kbn/evals) by Eyo
Kibana commit + local diff/artifact: branch feat/webmcp-plugin; new package src/platform/packages/shared/kbn-evals-suite-webmcp
Node, Chrome, MCP version/commit: Node v24.22.1; chrome-devtools-mcp 1.12.0 pinned via WEBMCP_MCP_ENTRY
Configuration and exact reproduction commands:
  EVAL_CONNECTOR_ID=<connector> WEBMCP_MCP_ENTRY=<entry> node scripts/playwright test --config src/platform/packages/shared/kbn-evals-suite-webmcp/playwright.config.ts --repetitions 5
  (needs xpack.evals.enabled: true, xpack.evals.mode: full, tracing exporters, a preconfigured .inference connector, and .scout/servers/local.json pointing at the target Kibana)
Expected outcome: one experiment, three datasets (T1–T3), examples A and B per dataset, repetitions from the CLI; CODE evaluators correct / charged_elapsed_ms / tool_calls / used_webmcp_tool; the protocol's aggregates written as JSON
Actual outcome: three dry runs on Scout (`node scripts/scout.js start-server --arch stateful --domain classic --serverConfigSet evals_tracing`, then `node scripts/evals run --suite webmcp --judge webmcp-dry-run --model webmcp-dry-run --repetitions 1` with `WEBMCP_DRY_RUN=1` and a dummy `.gen-ai` definition in `KIBANA_TESTING_AI_CONNECTORS`). Run 1: Scout tag missing on the describe block (fixed). Run 2: Kibana's inference route rejected raw MCP JSON Schemas (`$schema`) — fixed by reducing tool schemas to the inference subset (`src/tool_schema.ts`, unit-tested) — then rejected a tool call without the required `pageId`, and a timed-out proxy interceptor stranded later requests (both fixed: the system prompt names the page id for both arms; the responder clears stale interceptors). Run 3: 6/6 correct by the oracle (T2 → 33 rows, T3 → 5 hosts in a new tab), 3.2 min, summary in research/p2/dry_run/summary.json. The `webmcp` plugin loaded on the Scout Kibana with no flag passed (default-on in dev), and the evals UI recorded the experiment. Timings are those of a scripted policy and mean nothing for H1.
Artifact paths: src/platform/packages/shared/kbn-evals-suite-webmcp/{README.md,evals/webmcp_ab.spec.ts,src/*}
Limitations/deviations and next action: @kbn/evals has no agent loop or MCP support, so the suite owns both; order balancing is A,B per dataset per repetition rather than strict ABBA; human interventions are not measurable; the generator in src/fixture.ts duplicates setup_fixture.ts and verifyOracle guards the frozen counts on every reset; the EDOT collector needs Docker, which this machine lacks, so trace-based evaluators (latency, tokens) are unavailable here and tracing exports log ECONNREFUSED harmlessly. Finding for a real model: Kibana validates tool-call arguments against the advertised schema server-side, so the reduced schema must keep `required` faithful. Next: scored runs with a real connector (`node scripts/evals start --suite webmcp --model <id> --judge <id> --repetitions 5`), on a disposable stack, which Scout already is.
```

```text
Gate/check and protocol version: P1 addition — discover_open_new_tab (protocol v2 draft)
Status: implemented; unit checks pass; dry run 6/6 with the scripted model; frozen as part of protocol v2 on Nov 4, 2026
Date, operator, reviewer disposition: Nov 3, 2026; Claude (Fable 5.1) with Eyo Okon Eyo; tool requested by Eyo after the v1 dry run showed arm B spending its browser round-trips on snapshot + click to open a tab
Kibana commit + local diff/artifact: branch feat/webmcp-plugin; discover/public/webmcp/definitions/open_new_tab.ts, tool_context.ts (openEsqlTab), single_tab_view/use_discover_webmcp_tools.ts (store-based context)
Node, Chrome, MCP version/commit: Node v24.22.1; Scout stateful/classic with evals_tracing; chrome-devtools-mcp 1.12.0
Configuration and exact reproduction commands:
  node scripts/jest src/platform/plugins/shared/discover/public/webmcp            # 58 tests
  node scripts/type_check --project src/platform/plugins/shared/discover/tsconfig.json
  WEBMCP_DRY_RUN=1 … node scripts/evals run --suite webmcp --judge webmcp-dry-run --model webmcp-dry-run --repetitions 1
Expected outcome: arm B opens a tab with one call; the new tab is active, in ES|QL mode, on the fixture range; a query dispatched right after it completes normally
Actual outcome: first dry run with the tool: 5/6 — B/T3 got `stale_target` ("Another query replaced this one") because the new tab's own initialization fetch superseded the query dispatched immediately after; the tool now returns only once that fetch has settled (COMPLETE/ERROR). Second dry run: 6/6, B/T3 in 3 tool calls versus 5 for A. Also found and fixed on the way: the tab view is keyed by tab id, so the hook's context must read the store at call time rather than render-captured refs, or a tool that switches tabs goes stale mid-call.
Artifact paths: research/p2/dry_run/summary_v2_draft.json; research/protocol/PROTOCOL.md (v2 draft section)
Limitations/deviations and next action: scripted timings are not evidence for H1; a Scout bundle corruption cost one restart and is unrelated to this code (root cause found Nov 4: two --dev instances on one checkout share target/public/bundles; see p2/scout_stale_chunk_issue_draft.md); freeze protocol v2 before scored runs.
```

```text
Gate/check and protocol version: P1 additions — discover_set_time_range and query text in discover_get_experiment_state (protocol v2 draft)
Status: implemented; unit checks pass (76 Discover webmcp tests); native check and dry run 6/6; frozen as part of protocol v2 on Nov 4, 2026
Date, operator, reviewer disposition: Nov 3, 2026; Claude (Fable 5.1) with Eyo Okon Eyo; both changes requested by Eyo; slice 4 merged into the branch first (88adb2c13ab4)
Kibana commit + local diff/artifact: branch feat/webmcp-plugin; discover/public/webmcp/definitions/set_time_range.ts, request_correlation.ts (shared R5 helpers and the per-tab lock), get_experiment_state.ts (query field), tool_context.ts (setTimeRange), the headless hook (timefilter.setTime)
Node, Chrome, MCP version/commit: Node v24.22.1; Scout stateful/classic with evals_tracing; chrome-devtools-mcp 1.12.0 (session server for the native check)
Configuration and exact reproduction commands:
  node scripts/jest src/platform/plugins/shared/discover/public/webmcp
  node scripts/type_check --project src/platform/plugins/shared/discover/tsconfig.json
  native: execute_3p_developer_tool discover_set_time_range {target, from: 2026-01-01T00:00:00.000Z, to: 2026-01-01T12:00:00.000Z}
  WEBMCP_DRY_RUN=1 … node scripts/evals run --suite webmcp --judge webmcp-dry-run --model webmcp-dry-run --repetitions 1
Expected outcome: the time filter changes the way the time picker does, Discover's own refetch is followed to its end, the tab's URL shows the new range; a bad expression is rejected by the schema; the state tool reports the current query text
Actual outcome: native: new target returned with fetchStatus complete and the page URL shows the requested range; "last week" rejected at the MCP server by the advertised pattern; state tool returns query "FROM webmcp_fixture". Dry run 6/6 (policy unchanged; the new tool is available to arm B but no variant needs it). All four tools registered ~1.4 s after mount on the Scout page.
Artifact paths: research/p2/dry_run/ (summaries), evals UI experiment b06e37ec-65a7-5087-84a5-f59bbb603e77 on the Scout Kibana
Limitations/deviations and next action: the query text in the state tool reverses the PRD's earlier "no raw query text" wording, justified by synthetic data only (PRD updated); the time-range tool follows Discover's refetch rather than starting its own, so it shares the per-tab lock with the query tool; freeze v2 before scored runs.
```

```text
Gate/check and protocol version: P1 slice 4 (production guardrails, V2), protocol v1
Status: pass for V2's bundle, build-tree and production-runtime layers (build-tree layer added Dec 10, 2026)
Date, operator, reviewer disposition: Nov 3, 2026; Claude (Fable 5.1) with Eyo Okon Eyo; review pending
Kibana commit + local diff/artifact: on top of 6fcca9023a1c (branch feat/webmcp-plugin); .eslintrc.js (Discover override), packages/kbn-rspack-optimizer/src/integration_tests/rspack_compile.test.ts (new case), src/dev/build/tasks/assert_no_dev_only_plugins{,.test}.ts + tasks/index.ts + build_distributables.ts, research/p1/v2_production_boundary.md
Node, Chrome, MCP version/commit: Node v24.22.1; Rspack 2.1.8; Chrome 156 with WebMCP enabled; chrome-devtools MCP (session server)
Configuration and exact reproduction commands:
  node scripts/jest_integration packages/kbn-rspack-optimizer/src/integration_tests/rspack_compile.test.ts
  node scripts/eslint src/platform/plugins/shared/discover/public/webmcp src/platform/plugins/shared/discover/public/application/main/components/single_tab_view
  node scripts/build_kibana_platform_plugins --dist --no-dev-only --no-cache [--output-root <dir>]
  grep -rl --include='*.js' -e discover_get_experiment_state -e discover_run_fixture_query -e webmcp_fixture -e register_discover_tools target/public/bundles ; ls target/public/bundles/chunks | grep -i webmcp
  node scripts/jest src/dev/build/tasks/assert_no_dev_only_plugins.test.ts
  node scripts/kibana --config <own yml: server.port 5699, path.data scratch, repo dev-default ES credentials[, webmcp.enabled: true]>   (no --dev; serves target/public/bundles)
  Chrome (WebMCP on) → http://localhost:5699/app/discover → await document.modelContext.getTools()
  node scripts/type_check --project src/platform/plugins/shared/discover/tsconfig.json ; node scripts/type_check --project src/dev/tsconfig.json
Expected outcome: guarded import() and its chunk absent from dist and present in dev; lint errors on value imports of the plugin and static imports of discover/public/webmcp from elsewhere, clean on the real hook; no pilot marker or chunk in the dist bundles; production server without the plugin; getTools() empty with no pilot globals
Actual outcome: optimizer test 12/12 (new case passes both modes); lint clean on 24 real files, 3/3 injected value imports flagged; dist bundles: 0 files with any pilot marker, no *webmcp* or *register_discover_tools* chunk, only residue is the hook's empty useEffect and a type-only field pass-through; forced webmcp.enabled → FATAL "Unknown configuration key(s)"; without it 211 plugins start with no webmcp; getTools() → [] (ModelContext present), pilot globals none, 245 bundles loaded none mentioning webmcp; list_webmcp_tools → none; Discover type check and src/dev type check pass; build task unit test 4/4
Artifact paths (logs, assertions, screenshots, build evidence): research/p1/v2_production_boundary.md (full outputs); scratch (not committed): dist-build.log, bundle-check.txt, prod-run/runA.log, prod-run/runB.log
Limitations/deviations and next action: Dec 10 addendum — `node scripts/build` (archives, OS packages, Docker, CDN assets, FIPS, serverless skipped) ran the new task, which passed, and `build/kibana` was checked directly: no webmcp plugin, no pilot marker; tar/zip archives not produced; production run used the source checkout in non-dev mode, not an unpacked archive; dev-mode activation cases rely on slices 2–3 records. Next: V6/V8 pilot checks, then P2.
```

```text
Gate/check and protocol version: protocol v2 freeze (arm B = four Discover tools), catalog v1 unchanged
Status: frozen Nov 4, 2026; no scored runs yet
Date, operator, reviewer disposition: Nov 4, 2026; Claude (Fable 5.1); freeze requested by Eyo Okon Eyo ("Freeze v2")
Kibana commit + local diff/artifact: branch feat/webmcp-plugin; research/protocol/protocol.json (new manifest: version, frozenAt, catalogVersion, armBTools), PROTOCOL.md (v2 section on top, v1 retained), evals suite reads the manifest and refuses an arm-B run on a page whose registered set differs; Discover's registration test pins to the manifest
Node, Chrome, MCP version/commit: Node v24.22.1; chrome-devtools-mcp 1.12.0
Configuration and exact reproduction commands:
  node scripts/jest src/platform/plugins/shared/discover/public/webmcp
  node scripts/jest --config src/platform/packages/shared/kbn-evals-suite-webmcp/jest.config.js
  node scripts/type_check --project src/platform/packages/shared/kbn-evals-suite-webmcp/tsconfig.json
Expected outcome: v2 differs from v1 only in arm B's tool set and the T3 note; the manifest, the suite and Discover agree on the set; experiment names and metadata carry the protocol version
Actual outcome: tests, type check and lint pass; the live Scout Discover page (getTools) reports exactly the four manifest tools
Artifact paths: research/protocol/protocol.json, research/protocol/PROTOCOL.md
Limitations/deviations and next action: only dry runs exist under v1 and v2 (no scored results to retain); any further tool or variant change creates v3 and needs fresh runs. Next: scored runs with a real connector, then apply the decision rule and record go/no-go.
```

```text
Gate/check and protocol version: Scout-hosted developer path (prototype), protocol v1
Status: pass (prototype)
Date, operator, reviewer disposition: Dec 10, 2026; Claude (Fable 5.1) with Eyo Okon Eyo; review pending
Kibana commit + local diff/artifact: on top of 1ff0b8cddd51; kbn-scout create_config.ts (+test) and persistent_context.ts (SCOUT_WEBMCP gate: installed Chrome channel, --enable-features=WebMCP, --remote-debugging-port=9222), webmcp/test/scout/ui (spec + config), plugin README section
Node, Chrome, MCP version/commit: Node v24.22.1; Playwright 1.63.0 (bundled Chromium 153.0.8010.12: no document.modelContext even with the flag); Google Chrome 158.0.8127.108 via channel 'chrome': API present
Configuration and exact reproduction commands:
  SCOUT_WEBMCP=true node scripts/scout run-tests --arch stateful --domain classic --config src/platform/plugins/shared/webmcp/test/scout/ui/playwright.config.ts
  SCOUT_WEBMCP=true SCOUT_WEBMCP_HOLD_MS=240000 node scripts/scout run-tests ... (same config); meanwhile from another process:
  curl http://127.0.0.1:9222/json/version ; playwright chromium.connectOverCDP('http://127.0.0.1:9222') → page.evaluate(getTools / executeTool)
Expected outcome: Scout boots ES+Kibana (dev mode; the plugin is on by default there) and the installed Chrome with WebMCP; on /app/discover (ES|QL) getTools() lists both Discover tools; after leaving the app it lists none; while held, an external CDP client can list and execute the tools without logging in itself
Actual outcome: run-tests "1 passed (16.0s)"; the runner's own dev-mode Kibana registered the tools (at the time via an explicit --webmcp.enabled=true, since dropped: the plugin is on by default in dev); hold run: /json/version answered Chrome/158.0.8127.108 with the Discover page listed; external connectOverCDP: names = [discover_get_experiment_state, discover_run_fixture_query]; executeTool(state) → {ok:true, data:{mode:"esql", timeRange:{from:"now-15m",to:"now"}, fetchStatus:"complete"}}
Artifact paths (logs, assertions, screenshots, build evidence): webmcp/test/scout/ui/tests/discover_tools.spec.ts; plugin README "Driving it from Scout"; scratch (not committed): scout-run3.log, scout-hold.log
Limitations/deviations and next action: the external client was Playwright over CDP, not chrome-devtools-mcp itself (same attach mechanism as its --browserUrl, but the MCP server's own list/execute route was not re-run here); bundled Chromium cannot be used until it ships WebMCP, so the gate selects the installed Chrome; stateful classic only; the spec runs on the default Scout config set.
```

```text
Gate/check and protocol version: evals suite dry run on the rebuilt branch (feat/webmcp-plugin + main), protocol v2
Status: pass (dry run; no H1 claim)
Date, operator, reviewer disposition: Dec 11, 2026; Claude (Fable 5.1) with Eyo Okon Eyo; review pending
Kibana commit + local diff/artifact: branch claude/webmcp-slice4-guardrails-e6ac98 after the merge of upstream/main (5c3caef2d183) onto feat/webmcp-plugin; kbn-evals-suite-webmcp unchanged apart from oxfmt
Node, Chrome, MCP version/commit: Node v24.24.0; chrome-devtools-mcp 1.15.0 (npx cache; bin at out/Default/gen/src/bin/chrome-devtools-mcp.js, not the 1.12.0 build/ path) with WEBMCP_HEADLESS=1; Scout-started Kibana 9.7.0-SNAPSHOT on 5620
Configuration and exact reproduction commands:
  KIBANA_TESTING_AI_CONNECTORS=<dummy .gen-ai, see suite README> WEBMCP_DRY_RUN=1 WEBMCP_HEADLESS=1 WEBMCP_MCP_ENTRY=<entry> \
    node scripts/evals start --profile local --suite webmcp --model webmcp-dry-run --judge webmcp-dry-run --repetitions 1
  (start timed out at "Scout did not become ready within 180s" while the daemon kept booting; once Kibana was up:)
  ... node scripts/evals run --profile local --suite webmcp --model webmcp-dry-run --judge webmcp-dry-run --repetitions 1 \
    --evaluations-kbn-url http://elastic:changeme@localhost:5620 --trace-es-url http://elastic:changeme@localhost:9220
  (the local profile otherwise targets a dev server on 5601)
Expected outcome: the scripted policy completes all three variants in both arms; oracle marks every run correct; summary and evals UI link produced
Actual outcome: 1 passed (2.2m); A: 3/3 correct, median 1334 ms, median 2 tool calls; B: 3/3 correct, median 847 ms, median 2 tool calls; B used execute_3p_developer_tool only (T1: 1 call vs A's 1 evaluate_script; T3: 3 calls vs A's 5); decision inputs: bNoFewerCorrectThanA true, bMedianChargedAtLeast20pctLower true, 14-of-15 null (one repetition)
Artifact paths (logs, assertions, screenshots, build evidence): <tmpdir>/kibana-webmcp-evals/webmcp-ab-2026-12-11T08-45-55-583Z.json; Scout Kibana /app/management/ai/evals/experiments/f751df3a-e69f-530c-a941-5b4f94769d3a
Limitations/deviations and next action: dry run only (scripted policy, one repetition); nothing about H1; the suite README pins 1.12.0 but 1.15.0 ran unchanged; next: scored runs with a real connector and 5 repetitions.
```

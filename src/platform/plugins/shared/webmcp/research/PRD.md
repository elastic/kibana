# PRD: WebMCP in Kibana (research experiment)

Nov 2, 2026 · Eyo Okon Eyo

Companion: [ENGINEERING_PLAN.md](./ENGINEERING_PLAN.md), including the evidence ledger and verification matrix.

## Decision and current status

Run a small, developer-only experiment in Discover using actual WebMCP registration and chrome-devtools-mcp discovery and execution. Start with two tools and preinstalled synthetic fixtures. Decide whether the measured benefit warrants further investment before promoting the registration mechanism beyond a `devOnly` plugin.

P0 has runtime evidence: synthetic native tools were registered, discovered, and executed in an isolated Discover document and in the user-provided instance's login document. Chrome 156.0.8078.76 and chrome-devtools-mcp 1.12.0 returned JSON successfully. MCP cancellation did not reach either page handler. The user instance's default space redirected Discover to initial solution setup, which was left unchanged. See [P0 results and reproductions](./p0/RESULTS.md).

The full G0 gate remains **blocked** pending cancellation policy, Discover request-correlation proof, and a frozen fixture/evaluation protocol. No pilot implementation, benchmark, or production verification has been completed. The user-provided instance at `http://localhost:5601` is the current validation target; the earlier isolated services were stopped. Source/documentation claims and runtime results remain distinct.

**Scope revision, Nov 2 (after P0 review):** the registration mechanism is built as a `devOnly` Kibana plugin (`webmcp`) in P1 rather than deferred to P3. Two reasons: the native path is proven, so the remaining learning is in how Kibana should expose tools; and the evaluation harness is itself a second consumer of the registration contract, so building it inside Discover would have to be undone to run evals for any other adopter. The plugin is absent from the distributable by construction; Discover's consumption is stripped from the production bundle by a build-time guard. Both claims have evidence requirements (R2, V2).

The first milestone still does not require a custom window global, a separate contract package, a Home refactor, or an Agent Builder migration. A custom transport is a conditional fallback only after a reproducible native-integration failure.

## Problem and hypotheses

Developer agents can already inspect and execute JavaScript through browser tooling. The unresolved question is whether explicit Kibana operations make realistic tasks more reliable and faster, and whether WebMCP provides a workable discovery and invocation path.

| Hypothesis | Evidence needed | What would falsify it |
| --- | --- | --- |
| H1: Structured Discover operations improve developer-agent tasks. | Controlled comparison against the same agent using existing browser tools, with independent final-state checks. | No material time benefit, lower correctness, or increased intervention/recovery cost. |
| H2: WebMCP is a workable transport for this pilot. | A pinned Chrome/MCP combination discovers and executes actual registered tools, including lifecycle and failure cases. | No reproducible supported path, or unacceptable result, cancellation, or lifecycle behavior. |

A custom JavaScript surface could provide evidence for H1, but cannot establish H2. Report those outcomes separately. Developer-task results do not establish end-user value, arbitrary-query safety, or production readiness.

## Evidence available today

Evidence was reviewed on Nov 2, 2026. Exact browser, MCP release, and Kibana commit for the experiment remain to be recorded in P0.

- **Documented browser API:** Chrome describes `document.modelContext`, registration, discovery, execution, and separate registration/execution signals. Availability and behavior must be checked on the pinned build. [Imperative API](https://developer.chrome.com/docs/ai/webmcp/imperative-api).
- **Upstream MCP support:** upstream documents WebMCP discovery/execution categories, including a separate route for debugging tools. This corrects the earlier assumption that MCP cannot surface page tools. It does not verify an installed or published release. [Configuration](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/configuration.md), [tool reference](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/tool-reference.md).
- **Repository observation:** Discover's existing browser-tool handler dispatches an action; dispatch completion is not evidence that query results are ready. [Current consumer](../../../../../../src/platform/plugins/shared/discover/public/application/main/components/single_tab_view/discover_agent_builder_config.tsx), [state actions](../../../../../../src/platform/plugins/shared/discover/public/application/main/state_management/redux/actions/tab_state.ts).
- **Repository observation:** Agent Builder's browser handler returns `void | Promise<void>` and its metadata conversion allows unrepresentable schema constructs. Reusing that helper does not establish an equivalent result channel or faithful wire schema. [Definition and conversion](../../../../../../x-pack/platform/packages/shared/agent-builder/agent-builder-browser/tools/browser_api_tool.ts).
- **Boundary:** the current specification is a Community Group draft, not a W3C Standard. Browser shipment status is not a substitute for testing the selected build. [Specification](https://webmachinelearning.github.io/webmcp/).
- **Runtime evidence (P1, query tool):** `discover_run_fixture_query` ran catalog queries natively with row counts equal to the frozen oracle (33, 5) and rejected a stale target before dispatching. [P1 results](./p1/RESULTS.md).
- **Runtime evidence (P1):** a tool registered by Discover itself through the `webmcp` plugin was discovered and executed through the session's chrome-devtools MCP, including removal on app departure and re-registration on return. The MCP server validates inputs against the advertised schema before calling the page. [P1 results](./p1/RESULTS.md).
- **Runtime evidence:** both native MCP categories executed synthetic tools. Their result wrappers differ, and MCP request cancellation stopped the client wait while page work continued. Direct browser cancellation reached the handler after asynchronous delivery. [Measured behavior and raw logs](./p0/RESULTS.md).

The engineering plan records code evidence and how to replace mutable upstream links with commit-pinned evidence during P0.

## Pilot scope

Use a disposable local Kibana/Elasticsearch environment, a dedicated browser profile, synthetic data installed before timed tasks, and a fresh Discover tab already in ES|QL mode. Record fixture version, fixed time range, expected outputs, and reset procedure. A dev Kibana build alone does not establish that its backend is disposable.

| Tool | Input and effect | Completion evidence |
| --- | --- | --- |
| `discover_get_experiment_state` | No parameters. Reads the active tab. Returns an opaque target token and an allowlisted summary: mode, the current query text (added in protocol v2 at the owner's request; the pilot runs on synthetic data), time range, and fetch status. No document contents or full URL. | Summary comes from current Discover state; returns unavailable outside the prepared experiment tab. |
| `discover_open_new_tab` | Target token. Opens a new Discover tab in ES\|QL mode on the fixture index and time range and makes it active. Does not change the previous tab, install data, or save objects. | The active tab id changes; returns the new tab's target token. Added after the first dry run (protocol v2) so that tab creation does not cost a snapshot and a click. |
| `discover_set_time_range` | Target token, `from`, `to` (ISO-8601 instants or date math). Sets the time filter the way the time picker does and follows the refetch Discover triggers. Does not change the query, mode, or tabs. | The tab's time range equals the request and the refetch reached a terminal state; returns the new target. Added in protocol v2 so an agent can reach the fixture range without driving the time picker. |
| `discover_run_fixture_query` | Target token and a query ID from a fixed fixture catalog. Runs the corresponding read-only ES\|QL query through Discover's existing state/fetch logic. Does not change modes, create tabs, install data, or save objects. | The matching request reaches a terminal successful state and the captured target still matches. Returns target token, query ID, request correlation ID, and bounded status/count fields with documented meanings. |

The fixed query catalog bounds effects and provides an independent correctness oracle. It limits conclusions to fixture workflows; arbitrary ES|QL input requires a separate scope decision and validation design. Catalog definitions and exact count semantics must be frozen in P0 before implementation.

Use existing browser tools for navigation and inspection; tab creation is covered by `discover_open_new_tab` since protocol v2. These actions remain part of timed tasks where applicable. Keep `discover_run_query` in Agent Builder unchanged.

**Headless principle.** The WebMCP integration renders nothing. It registers definitions, reads state through existing selectors and the tab's data container, dispatches existing Discover actions, and returns JSON. Any visible change is Discover's ordinary reaction to the same action a click would dispatch. No toasts, activity UI, or DOM ownership are part of the pilot. The integration lives inside the mounted Discover app only because the store, runtime state manager, and per-tab data container are created there on mount; `plugin.start()` cannot reach them.

## Requirements and acceptance evidence

The engineering plan maps each requirement to checks V1–V11 and a phase exit. Missing evidence prevents the corresponding gate from passing.

| ID | Requirement | Verification |
| --- | --- | --- |
| R1 | Discover and execute both tools through actual WebMCP in a pinned Chrome/MCP setup. Record which category handles `debugging: true`. | V1 |
| R2 | Register only in dev mode with the plugin enabled; `webmcp.enabled` follows the developer toolbar's affordance (on by default in dev, only `false` accepted elsewhere, `webmcp.enabled: false` turns the experiment off). Disabled, unsupported, and production paths expose no callable pilot tools or custom global. | V2 |
| R3 | Validate strict bounded object inputs before handler work; reject unknown fields and unrecognized query IDs. Use JSON-compatible, faithfully representable schemas. | V3 |
| R4 | Bind each effect to an opaque target token representing the tab and state revision. Reject stale targets before dispatch; never silently retarget to a newly active tab. | V4 |
| R5 | Report success only after the matching query completes successfully. A state update, dispatch, or unrelated request completion is insufficient. Matching is by the per-fetch `AbortController` identity captured after dispatch: completion counts only while that controller is still the live, unaborted one; a superseded completion is `stale_target`, a lost one `unknown_outcome`. | V5 |
| R6 | Bound execution time and concurrency, honour the per-invocation `signal`, and distinguish definite failure from unknown outcome. Never automatically retry an effect. The tool-owned deadline and effect classification are the guarantee; client-initiated cancellation arrives when chrome-devtools-mcp forwards the request signal (the browser already honours it). A cancelled call yields no response to the agent by protocol, so the agent re-reads state instead of inferring an effect. | V6 |
| R7 | Registration disposal is idempotent, survives React StrictMode, and cannot remove a newer registration. Registration cleanup and invocation cancellation are separate mechanisms. | V7 |
| R8 | Return only allowlisted JSON fields, with bounded sizes and authored error messages. Never emit raw server errors, results, credentials, or URLs. | V8 |
| R9 | Compare task outcomes against a fixed baseline, using independent assertions and a protocol frozen before implementation. | V9 |
| R10 | Record exact commands, revisions, results, failures, limitations, and reviewer disposition for every gate. No fabricated pass or inferred runtime support. | V10 |
| R11 | Tool definitions are plain data over an adopter-declared context interface, so schema and handler evaluation run without a browser or a running Kibana. An adopter supplies a context fake and an examples list; the plugin supplies the pipeline, conformance runner, and catalog export. | V11 |

## Execution semantics

The application result is a discriminated envelope, normalized through the browser adapter only after P0 verifies the transport representation:

- Success: `ok: true`, bounded `data`, and a call correlation ID. Query success means the matching fetch completed, not merely that execution started.
- Failure: `ok: false`, an authored error `code`, correlation ID, and `effect: none | applied | unknown`. Codes cover invalid input, unavailable/stale context, denied, busy, cancellation before dispatch, query failure, deadline exceeded, and unknown outcome. Final wire names are frozen in P0.

There is no `pending` response, operation-status API, generic undo, or automatic retry. A transport failure is recorded separately from an application error; a lost response is not evidence of no effect.

Two rules follow from P0 measurements. Handlers **never throw**: the regular MCP route serializes a thrown error with a stack containing local filesystem paths, and that comes from the MCP server, so no page-side sanitizer can remove it. Handlers **always return an object**: a `void` return was serialized as the string `"undefined"`. Pilot tools set `debugging: true` and are invoked through the third-party route, which returns the bare application envelope rather than a `{status, output}` wrapper.

Proposed pilot limits are a 30-second end-to-end call deadline, one query invocation at a time per experiment tab, 4 KiB maximum serialized input, and 8 KiB maximum serialized output. These are experiment settings, not measured browser limits. P0 must check compatibility and freeze them before implementation. Deadline covers validation, dispatch, and waiting; an outer timeout alone is insufficient.

Check mode, plugin activation, current application eligibility, target revision, and abort state before dispatch. At the synchronous dispatch boundary, mark that UI state may have changed; the request identity (the per-fetch `AbortController`) appears asynchronously after dispatch, so capture it once it changes from its pre-dispatch value, bounded by the deadline. A later abort cannot claim that state was rolled back. Cancel supported search work and detach observers; if backend cancellation is unconfirmed, report that limitation and an unknown outcome. Release the query slot only when completion or safe cancellation is established; otherwise quarantine the tab until reset.

**Cancellation, decided (Nov 3):** CDP `WebMCP.cancelInvocation` aborts the handler's signal and fires `toolcancel`; chrome-devtools-mcp 1.12.0 never sends it because its execute routes pass no signal (upstream #2934 is the server-side half; the page-side report is filed as [chrome-devtools-mcp#3405](https://github.com/ChromeDevTools/chrome-devtools-mcp/issues/3405), draft in [research/p1](./p1/upstream_issue_draft.md)). The pilot therefore relies on the tool-owned deadline plus `markApplied` effect classification, and gains client cancellation with no Kibana change once the server forwards the signal. Per the MCP cancellation pattern a cancelled request gets no response, so the agent must call `discover_get_experiment_state` afterwards rather than infer the effect.

If the user switches tabs, closes the target, changes its state, or leaves Discover during the call, stop waiting, attempt supported cancellation, and return the observed effect classification. Do not apply subsequent changes to another tab. Registration disposal removes discovery access; in-flight calls follow this invocation policy explicitly.

Output limits apply to bounded data constructed by the tool, not arbitrary truncation after serializing a large payload. An output/transport failure after dispatch must not be labeled as an effect-free failure. State inspection may help recovery but does not authorize a blind retry.

## Safety and production boundary

Server authorization remains authoritative. Client capabilities and target checks preserve application eligibility; they do not authenticate an independent agent against a caller with arbitrary page-script access. Annotations are descriptive hints, not security enforcement.

The pilot changes transient Discover state and submits fixture searches. No saved-object mutations, persistent-setting changes, or arbitrary network requests are exposed. Mode switching is excluded because existing handlers reset filters/columns and persist a mode preference. Sample-data installation is excluded because it mutates backend state and may update `defaultIndex`.

Do not set `exposedTo`; P0 records the relevant Permissions-Policy and top-level-frame behavior. Embedding and cross-origin support are out of scope. Set debugging and trust annotations according to the tested browser shape, without relying on them to enforce dev-only availability. Use synthetic data even for read-only operations: read access can disclose sensitive content.

The required production guarantee is **no registered or callable pilot tools, no pilot browser listeners, and no custom execution global**. A source-level dev guard alone is not proof. If the implementation also claims pilot code is omitted from distributed assets, verify that separately. Do not describe runtime inactivity as physical bundle exclusion.

The chosen packaging makes the physical claim as well as the runtime claim, through independent layers: the `webmcp` plugin is `devOnly` (excluded from the distributable and not discovered outside dev mode); Discover lists it under `optionalPlugins` (production startup unaffected by its absence); Discover's tool module sits behind a `process.env.NODE_ENV !== 'production'` dynamic import (dropped from the production bundle, chunk not emitted); and the hook is a no-op when the plugin is absent. Each layer has its own check in V2. P0 also found that the page reported the `tools` permissions policy as allowed although Kibana's `Permissions-Policy` header does not mention it: there is no header kill switch today, so not registering is the only control.

Production exposure requires a separate reviewed design and implementation of policy, authorization, applicable confirmation, output/privacy controls, limits, disable behavior, supported browser/deployment handling, and security verification before exposure. It cannot be enabled by changing per-tool metadata. General browser availability alone does not authorize rollout.

## Evaluation and decision rule

P0 freezes a task manifest, exact prompts, fixtures, correctness assertions, reset steps, agent/model settings, limits, and the decision rule. Threshold changes after observing results require a new protocol version and new runs; retain previous results.

Compare **A: existing browser tools** with **B: the same browser tools plus the two WebMCP tools**. Keep agent/model versions, starting state, fixture, browser, limits, and task prompts identical. Balance execution order and use separate agent contexts to avoid carryover. Both arms receive equivalent fixture/query information; B alone receives tool descriptions. Neither arm may use a hidden fixture-runner shortcut.

Run three task variants with five paired repetitions each (15 runs per arm). Include identifying current state, selecting/running a fixture query, and a follow-up query with independently checked final state. Include navigation via existing browser tools in at least one variant. Separate this performance sample from negative-case tests for cancellation, stale context, query failure, and unsupported environments.

Record independent task correctness, wall-clock time including discovery/navigation/recovery, tool calls, timeouts, human interventions, and failures. Report successful-run timing alongside completion counts and a fixed task time budget of five minutes; failed runs must not disappear from comparisons. Report implementation and maintenance effort as context. This is a directional pilot, not a statistically conclusive benchmark.

**Proposed gate, to freeze in P0:** B completes at least 14/15 tasks correctly, has no fewer correct completions or more human interventions than A, and reduces median all-run elapsed time by at least 20% when unsuccessful runs are charged the full five-minute budget. All V1–V8 invariants must pass with no wrong-target execution or exposure violation. Report per-variant results so one workflow cannot hide a regression. Passing permits consideration of a second consumer, not production or Core promotion.

If A is already near the timing floor, integration is unreliable, or the sample is inconclusive, record no-go or a bounded follow-up question. Do not keep adding tools to manufacture a favorable comparison.

## Phases and deferred work

| Phase | Deliverable | Gate |
| --- | --- | --- |
| P0 | Reproducible native spike and frozen protocol. | H2 has runtime evidence; limits, task oracle, packaging approach, and remaining unknowns are recorded. |
| P1 | `devOnly` `webmcp` plugin (registry, adapter, pipeline, conformance runner) and two Discover tools consumed through a headless in-app hook. | V1–V8 and V11 pass; production exposure checks have evidence. |
| P2 | Controlled evaluation and decision record. | V9–V10 complete; apply the frozen rule and record go/no-go/inconclusive. |
| P3, conditional | Evaluate a second consumer and extract only demonstrated reuse. | P2 passes and a concrete second consumer justifies shared infrastructure. |

Detailed work and evidence: [ENGINEERING_PLAN.md](./ENGINEERING_PLAN.md).

Deferred: UI Actions bridge, Agent Builder result transport/migration, promotion of the registry beyond `devOnly`, activity UI (first candidate: a developer-toolbar item listing the WebMCP tools currently registered on the page), telemetry productization, arbitrary query input, sample-data tools, generic undo/journals, and production rollout. Authentication impersonation tools and automatic UI-action exposure are excluded. No Signett dependency or WebMCP polyfill is planned. A future bridge must preserve action compatibility checks; a future Agent Builder integration must address result delivery and configuration ownership separately.

## Open verification questions

- Resolved for the measured setup: Chrome 156.0.8078.76 with cached MCP 1.12.0 supports both native categories. Other builds and browser-without-flag behavior remain unverified. [Environment records](./p0/RESULTS.md).
- How will client cancellation reach a running tool on the tested MCP route? The current transport failed this check; record the chosen resolution before P1.
- Complete the user instance's initial solution setup before claiming Discover validation on that instance. The native login-document result does not prove Discover readiness.
- Resolved by measurement: per-fetch `AbortController` identity detects replacement and `cancel()` reaches the request; a superseded completion still drives `main$` to COMPLETE, so the waiter must key on controller identity rather than the next COMPLETE. No Discover refactor needed for the pilot. See [G0 results](./p1/RESULTS.md).
- Resolved by design, pending V2 evidence: packaging is a `devOnly` plugin consumed through `optionalPlugins`, a type-only import, and a `NODE_ENV`-guarded dynamic import. The build-time stripping was measured on the rspack harness; the Discover-specific bundle check has not run.
- Resolved by measurement: CDP `WebMCP.cancelInvocation` aborts the handler's signal and fires `toolcancel`; chrome-devtools-mcp 1.12.0 simply never sends it because its execute routes pass no signal. Proposed R6 contract: tool-owned deadline and effect classification as the guarantee now; client cancellation arrives with an upstream one-line fix. See [G0 results](./p1/RESULTS.md).
- Do the proposed limits and task variants exercise useful developer workflows? Freeze their disposition before P1.

These questions are P0 work with explicit evidence requirements, not assumed implementation facts.

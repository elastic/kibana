# P1 evidence: native round-trip of a Discover-registered tool

Nov 3, 2026. Operator: Claude (Fable 5.1) driving the session's own chrome-devtools MCP, with Eyo Okon Eyo. Human review disposition: pending.

## Finding

**`discover_get_experiment_state`, registered by Discover's headless hook through the `webmcp` plugin, is discovered and executed natively through chrome-devtools-mcp.** No probe code registered anything; the MCP client was the same one a developer's agent uses. Evidence below is from one interactive session; the scripted probe (`round_trip_probe.ts`) reproduced the same observations earlier but its logs, written inside the plugin directory, triggered dev-mode HMR reloads that reset Puppeteer's per-frame tool cache mid-run (see "Probe lesson").

V1 (native path) passes for the state tool. V2 (production boundary), V4 (target rejection) and V6 (cancellation) are not exercised here.

## Environment

| Item | Value |
| --- | --- |
| Kibana | dev server from branch `feat/webmcp-plugin` at b150456b2697 (`node scripts/kibana --dev --run-examples`), `webmcp.enabled: true` in `config/kibana.dev.yml`, default space with solution `classic` chosen in the UI |
| Browser | Chrome 156.0.8078.76 launched by chrome-devtools-mcp with `--categoryExperimentalWebmcp --categoryExperimentalThirdParty --chromeArg=--enable-features=WebMCP` |
| MCP | chrome-devtools-mcp 1.12.0, the session's configured server (no script) |
| Plugin status | `/api/status` reported plugin `webmcp` available |

## Observed sequence

| Step | MCP call | Observation |
| --- | --- | --- |
| Support | `evaluate_script` on `/app/home` | `document.modelContext` present with `ontoolchange`, `ontoolactivated`, `ontoolcancel`, `executeTool`, `getTools`, `registerTool`; secure context |
| Mount | `navigate_page` to `/app/discover#/?_a=(query:(esql:'ROW p1 = 1'))`, `wait_for` "Discover" | Discover mounted; URL rewritten with `_tab` and `_g` |
| Registered by the app | `evaluate_script` polling `getTools()` | `[{ name: 'discover_get_experiment_state', annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: false, debugging: true } }]` |
| Category routing | `list_3p_developer_tools` / `list_webmcp_tools` | Listed under third-party with the strict `inputSchema` (`additionalProperties: false`); absent from the regular list, as intended for `debugging: true` |
| Execute | `execute_3p_developer_tool` `{}` | `{ ok: true, callId, data: { target: '2879cfd4-….21ob3p', mode: 'esql', timeRange: { from: 'now-15m', to: 'now' }, fetchStatus: 'complete' } }` — the bare envelope, no wrapper |
| Invalid input | `execute_3p_developer_tool` `{"bogus":1}` | MCP server error `Invalid parameters for tool …: data should NOT have additional properties`; the page was not called |
| Query change | in-page `location.hash` change to `ROW p1 = 2`, then execute | Same tab id, new revision: target `….1f47mgm`; tool stayed registered (no remount on a same-document change) |
| Unmount | `navigate_page` to `/app/home`, `getTools()`, `list_3p_developer_tools` | Page list empty; MCP list empty |
| Remount | `navigate_page` to Discover (`ROW p1 = 3`), poll `getTools()` | Tool back after ~300 ms; MCP list shows it; execute returns a new tab id and target `0d98aa63-….t5mvuf` |

## Implications for the plan

- **R3 on this route is enforced by the transport.** `execute_3p_developer_tool` validates `params` against the advertised `inputSchema` with ajv before invoking the page. A strict schema is therefore rejected at the MCP server and the pipeline's own `invalid_input` is unreachable through it. The advertised schema is the validation; schema parity (V3) is what matters, and the pipeline's check remains the guard for other routes.
- **Annotation keys differ by surface, as predicted.** The page reports `readOnlyHint` etc.; the MCP listing for third-party tools prints only name, description and `inputSchema`, so annotations are not visible to the agent on this route.
- **Registration lifetime equals the tab view's mount.** Removal on app departure and re-registration on return were both observed; a full navigation creates a new tab id. A same-document hash change does not remount and keeps the registration.
- **Tool identity is per frame in Puppeteer.** The MCP server's view (`page.webmcp.tools()`) is populated by CDP `WebMCP.toolsAdded` and cleared when the frame's execution context is disposed. Any page reload (including dev-mode HMR) empties it until the page registers again.

## Probe lesson

The scripted probe wrote `results.jsonl` and `mcp.stderr.log` under this plugin's directory on every call. The dev optimizer watched those writes and pushed HMR updates ("HMR: Updated" visible in the page), destroying execution contexts between calls; symptoms were "Execution context was destroyed", "Tool … not found" right after the page reported the tool, and `DOMDebugger.getEventListeners` context errors. The probe now defaults its output to the OS temp directory; copy artifacts into the research folder only after a run.

## Not run

Production build inactivity (V2), stale-target rejection (V4, needs the query tool), cancellation through this route (V6), StrictMode/partial-registration cases (V7), output-limit boundaries (V8), comparative evaluation (V9).

---

# G0 probes: cancellation (R6) and the Discover request seam (R5)

Nov 3, 2026. Operator: Claude (Fable 5.1) with Eyo Okon Eyo. Human review disposition: pending.

## Cancellation: the browser honours it; the MCP server never asks

[`cancel_probe.ts`](./cancel_probe.ts) drives the repository's Puppeteer (25.12.0, which has `page.webmcp`) against Chrome 156.0.8078.80 with `--enable-features=WebMCP`, registers a 5-second tool on a loopback page, invokes it through CDP and aborts after 200 ms. Raw record: [`cancel/cancel_probe.json`](./cancel/cancel_probe.json).

| Observation | Value |
| --- | --- |
| CDP response to the cancelled invocation | `status: "Canceled"` after 202 ms |
| Handler's `signal` | `aborted: true`, reason `AbortError`, `completed: false` |
| Events on `document.modelContext` | `toolchange`, `toolactivated`, then **`toolcancel`** |
| Control invocation (no abort) | `Completed` after 5015 ms, handler `completed: true` |

So `WebMCP.cancelInvocation` reaches the page: the handler's signal aborts and `toolcancel` fires. The P0 gap is entirely in chrome-devtools-mcp 1.12.0, whose two execute routes call `tool.execute(input)` without passing the MCP request's abort signal (`tools/webmcp.js`, `McpPage.executeThirdPartyDeveloperTool`), while Puppeteer's `WebMCPTool.execute(input, { signal })` already maps a signal to `cancelInvocation`.

**R6 decision (proposed):** keep the end-to-end requirement, satisfy it in two layers. (1) The pipeline's tool-owned deadline and `markApplied` effect classification are the guarantee the pilot relies on today, since the shipped MCP server cannot deliver client cancellation. (2) Propose a one-line upstream change passing the request signal through; once a release includes it, V6 gains the client-cancellation case with no change on the Kibana side, because the handler already honours its signal. `ontoolcancel` is not needed by the pipeline: the per-invocation signal is the contract.

## Request seam: controller identity works, "next COMPLETE" does not

[`data_state_seam.test.ts`](../../../discover/public/webmcp/data_state_seam.test.ts) runs the real `discover_data_state_container` with a deferred `fetchEsql` mock (4 tests, pass):

- The per-fetch `AbortController` is created **asynchronously** after `fetch()`; synchronously at the dispatch boundary `getAbortController()` is still the previous value (or `undefined`). A waiter must capture the controller after it appears, not at dispatch.
- The controller's signal is the one handed to `fetchEsql`; `cancel()` aborts it.
- A second `fetch()` creates a new controller and **aborts the superseded one**; identity change detects replacement.
- A superseded request that completes **still drives `main$` to COMPLETE** while the live request is pending, and the live request's later completion emits nothing new. "Wait for the next COMPLETE" is therefore wrong; the waiter must check `getAbortController() === captured` at the moment of completion and treat a mismatch as `stale_target`/replaced.

**R5 decision (proposed):** no Discover change is needed for the pilot. The query tool: dispatch, poll until `getAbortController()` changes from its pre-dispatch value (bounded by the deadline), capture it, then wait for `main$` to leave LOADING **and** for the captured controller to still be live and unaborted; otherwise report `unknown_outcome` or `stale_target` with `effect: applied`. Add a small local completion-correlation helper if the polling proves fragile in tier 3.

## Not run

Client cancellation through the shipped MCP server (blocked upstream); the query tool itself; the hazard above under real backend timing.

---

# Slice 3: `discover_run_fixture_query` native check

Nov 3, 2026. Operator: Claude (Fable 5.1) through the session's chrome-devtools MCP, with Eyo Okon Eyo. Fixture: catalog v1 on the user's dev Elasticsearch (`webmcp_fixture`, 200 docs). Human review disposition: pending.

| Step | Call | Result |
| --- | --- | --- |
| Setup | `navigate_page` to Discover with `FROM webmcp_fixture` and the fixture `_g` time range | Both tools registered ~1.2 s after mount |
| Discovery | `list_3p_developer_tools` | `discover_run_fixture_query` listed with the strict schema: `target` (min 1) and `queryId` enum of the five catalog IDs |
| State | `execute_3p_developer_tool discover_get_experiment_state {}` | `target 9f499406-….1n5rw7f`, `mode esql`, fixture range, `complete` |
| Query | `discover_run_fixture_query { target, queryId: fx_errors }` | `{ ok: true, data: { target: ….18hx9bq, queryId: fx_errors, fetchStatus: complete, rows: 33, totalHits: 33 } }` — matches the oracle (33) |
| Stale target (R4) | same call again with the *old* target, `queryId: fx_by_host` | `{ ok: false, code: stale_target, effect: none, hint: "Call discover_get_experiment_state again…" }`; nothing dispatched |
| Query with the new target | `{ target: ….18hx9bq, queryId: fx_by_host }` | `{ ok: true, rows: 5, totalHits: 5 }` — matches the oracle (5); new target `….1ow0845` |
| Independent check | page URL `_a.query.esql` | `FROM webmcp_fixture \| STATS c = COUNT(*) BY host \| SORT host`, columns `c, host` — Discover's own state agrees |

V4 (target rejection before dispatch) and V5 (completion correlated to the invocation, oracle-checked) are observed natively for the two queries above. Not run natively: `busy`, `query_failed`, superseding user query, deadline; those are covered by the unit tests with a fake container that reproduces the measured seam (`run_fixture_query.test.ts`, 44 tests across the Discover `webmcp/` folder).

Design notes recorded:
- The query runs through the same path as the search bar (`updateESQLQuery` then `dataStateContainer.fetch()`), so Discover's URL and grid update as if the user had submitted.
- Completion is accepted only while the captured per-fetch controller is still the live one; on a controller abort the tool waits 50 ms for a replacement before classifying `stale_target` (superseded) versus `unknown_outcome` (cancelled).
- The tool refuses to change state it does not own: not in ES|QL mode or off the fixture range → `unavailable` with a hint to use the browser tools.
- Residual hazard (from the G0 spike): a request that was already in flight *before* the tool dispatched can complete during the wait and drive `main$` to COMPLETE; protocol resets (fresh tab, idle) avoid it and `busy` prevents the tool's own overlaps, but it is not detectable from `DataMsg`.

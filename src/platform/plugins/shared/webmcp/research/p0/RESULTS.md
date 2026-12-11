# P0 evidence: native WebMCP feasibility

Nov 2, 2026. Operator: Codex. Human review disposition: pending.

## Finding and gate disposition

**Native registration, discovery, and JSON execution are possible in Kibana with Chrome 156.0.8078.76 and chrome-devtools-mcp 1.12.0.** A custom execution global was not needed. This is evidence for the synthetic native path, not a completed Discover tool implementation or benchmark.

**Full G0 remains blocked.** MCP request cancellation did not reach either page handler in the tested routes. Discover's per-invocation request correlation is not validated, and the fixture catalog/evaluation protocol has not been frozen. Do not start P1 on the assumption that these checks passed.

The user-provided instance at `http://localhost:5601` is the current validation target. Native results there came from its existing login document. Its default space redirected Discover to initial solution setup, which was left unchanged. A separate earlier run succeeded in an authenticated Discover document on an isolated instance. Keep these observations distinct.

## Environments and artifacts

The [Chrome/MCP launch artifact](./chrome_mcp_launch.md) records the exact tested server arguments, how the server launched Chrome, the native tool-call sequence, and the distinction between the scripted P0 client and the intended developer agent.

| Run | Target | Result and evidence |
| --- | --- | --- |
| Browser baseline | Synthetic loopback page | Native tools and both MCP categories worked. [Raw results](./browser_baseline/results.jsonl). |
| Extended browser baseline | Synthetic loopback page | Cancellation gap, disposal, replacement, and navigation observed. [Raw results](./browser_extended/results.jsonl). |
| First isolated Kibana attempt | `127.0.0.1:15601` | Failed: dev SAML redirects destroyed the execution context. Later tool-not-found errors in this run are not negative evidence about WebMCP support. [Raw results](./kibana_native/results.jsonl). |
| Second isolated attempt | Same instance, explicit basic login | Login worked; Discover redirected to initial space setup. [Raw results](./kibana_space_redirect/results.jsonl). |
| Isolated Discover | Dedicated `webmcp-p0` space on the isolated backend | Native synthetic tools worked in `/s/webmcp-p0/app/discover`. [Raw results](./kibana_discover/results.jsonl), [verification](./kibana_discover/verification.json), [environment](./kibana_discover/environment.json), [executed source](./kibana_discover/native_probe.executed.ts). |
| User-instance Discover attempt | `localhost:5601`, existing default space | Basic login worked; initial solution setup prevented Discover readiness. No space was created or reconfigured. [Raw results](./user_discover_redirect/results.jsonl). |
| User-instance native probe | `localhost:5601/login?auth_provider_hint=basic` | Native synthetic tools worked without authentication setup or space/data/configuration changes. [Raw results](./user_instance/results.jsonl), [verification](./user_instance/verification.json), [environment](./user_instance/environment.json), [executed source](./user_instance/native_probe.executed.ts). |

Node was v24.22.1, matching `.nvmrc`; the MCP client SDK was 1.32.1. Repository source was reviewed at `654a9a47c08230ceb0129a9d64348fbbae617ab1`. The user server reported Kibana 9.7.0 with a placeholder build hash, so its exact source commit was not established. Environment files contain source/result fingerprints and reported versions; they do not claim binary provenance for that server.

All browser sessions used an isolated Chrome profile, enabled the WebMCP feature and both experimental MCP categories, and disabled MCP usage statistics/CrUX. No extension, polyfill, production plugin, or Agent Builder change was added. `window.__webmcpP0Fixture` was temporary test state for registration controllers and cancellation observations; it was not a custom list/execute transport.

## Observed behavior

| Check | Observation | Implication |
| --- | --- | --- |
| API | `document.modelContext` exposed `registerTool`, `getTools`, and `executeTool`. The document was a secure context despite loopback HTTP. | The API exists on this tested build/configuration. This does not establish browser support without the flag. |
| Category routing | Regular tools appeared in `list_webmcp_tools`; `debugging: true` tools appeared in `list_3p_developer_tools`. Both executed through their corresponding MCP tools. | Use the debugging category for this developer experiment. |
| JSON success | Nested objects survived the round trip. Regular execution returned JSON text wrapping `{status: "Completed", output: ...}`; debugging execution returned JSON text for the application value directly. | Consumers need category-aware normalization. MCP text containing JSON is not a guarantee of MCP `structuredContent`. |
| Authored failure | An application `{ok: false, code: ..., effect: "none"}` returned intact. The regular outer status was still `Completed`. | Transport completion is not application success. |
| Exception | Regular execution reported `status: "Error"`; debugging execution returned an MCP tool error with `isError: true`. Stack details included local paths. | Catch and sanitize tool errors; do not expose raw exceptions as the application contract. |
| Registration lifecycle | Aborting the registration controller removed both tools. Reusing the same name afterward returned a generation-2 marker. | Basic disposal/re-registration works. StrictMode, overlapping generations, and partial batch failure are still untested. |
| MCP cancellation | Abort at about 150 ms stopped the client wait, but both one-second handlers completed with `aborted: false`. This reproduced on the isolated Discover document and the user-instance login document. | Do not equate an MCP timeout/cancellation with stopping page work. |
| Browser cancellation control | Calling browser `executeTool` with a signal rejected with `AbortError`. After allowing asynchronous delivery to settle, the handler had `aborted: true`, `completed: false`. | The browser signal path works in this control; the MCP routes did not propagate cancellation equivalently. |
| Navigation | The synthetic navigation tool returned `Completed` with output string `"undefined"`; a subsequent evaluation lost its context and the old tools disappeared. | No `navigated` result contract or reliable navigation acknowledgement is established. Do not infer navigation success from that output. |
| User-document policy | Same-origin GET of the login document returned 200, without redirect, with matching path. The document reported `tools` allowed; its Permissions-Policy did not mention `tools`. CSP was recorded. | These headers did not prevent this top-level native probe. No iframe/cross-origin/production claim follows. |

The JSONL logs include the catalog returned by the installed MCP server, actual schemas, observations, category results, cancellation times, and errors. `verification.json` summarizes assertions checked against those logs. Script exit zero alone is not a pass: expected exception/navigation tests produce error results, and older failed runs also contain later diagnostic calls.

The cancellation result is consistent with the installed MCP execution handlers: regular execution calls `tool.execute(input)` without forwarding the MCP request's cancellation signal; the third-party route likewise does not pass that signal through its execution call. This source observation supports, but does not replace, the runtime evidence. No upstream fix was attempted.

## Discover source trace and remaining seam

Sources below refer to the reviewed repository revision, not a proof of the user server's exact build.

- [Tab selectors](../../../../../../../src/platform/plugins/shared/discover/public/application/main/state_management/redux/selectors/tabs.ts) identify tabs by ID. The existing [Agent Builder consumer](../../../../../../../src/platform/plugins/shared/discover/public/application/main/components/single_tab_view/discover_agent_builder_config.tsx) already lives beside current-tab state. A pilot registration can be local to Discover; no shared plugin is necessary to test it.
- [Tab-state actions](../../../../../../../src/platform/plugins/shared/discover/public/application/main/state_management/redux/actions/tab_state.ts) separate query updates from submission/fetch behavior. An action dispatch is not an awaitable query result.
- [Data-state container](../../../../../../../src/platform/plugins/shared/discover/public/application/main/state_management/discover_data_state_container.ts) exposes `data$.main$`, `documents$`, `totalHits$`, `cancel()`, and `getAbortController()`. It creates controllers and awaits `fetchAll` internally. Its `numberOfFetches` counter is private, and `DataMsg` does not expose a per-invocation sequence ID.
- [ES|QL fetching](../../../../../../../src/platform/plugins/shared/discover/public/application/main/data_fetching/fetch_esql.ts) connects the abort signal to expression cancellation. [Inspector requests](../../../../../../../src/platform/plugins/shared/inspector/common/adapters/request/request_adapter.ts) have IDs and change events, but mapping those events reliably to a specific pilot invocation has not been demonstrated.

**Required next proof:** establish a tab-scoped request identity that follows one invocation through start, completion/error, replacement, and cancellation. Matching only query text or the next `COMPLETE` emission is insufficient. Propose a small local lifecycle seam if the existing public data does not provide it; validate that unrelated/late completions cannot satisfy the waiter before P1.

**Cancellation decision remains open:** fix/extend the MCP transport, add a tested explicit cancellation path, or revise the contract to promise only tool-owned deadlines when client cancellation cannot be delivered. Each option needs an explicit requirements update and tests. A signal parameter in the handler alone does not meet the current end-to-end requirement.

## Reproduction on the user-provided instance

The current cached executable was verified as version 1.12.0. These commands reuse it without downloading a floating release. Run from the Kibana repository with the pinned Node version. The output directory below is separate from retained evidence.

```bash
export WEBMCP_MCP_ENTRY=/Users/eyo.eyo/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/bin/chrome-devtools-mcp.js
WEBMCP_OUTPUT=/private/tmp/webmcp-p0-reproduction \
WEBMCP_TARGET_URL='http://localhost:5601/login?auth_provider_hint=basic' \
node src/platform/plugins/shared/webmcp/research/p0/native_probe.ts
```

The [probe](./native_probe.ts) logs the exact MCP launch arguments. It creates a loopback fixture server even when targeting Kibana, launches an isolated profile, registers synthetic tools through `evaluate_script`, and invokes them through native MCP category tools. It closes its MCP client and fixture server afterward. It does not change the user's running server.

The optional `WEBMCP_EXISTING_KIBANA=1` path logs in using local development defaults and reads existing spaces, without creating one. That path did not reach Discover on the current user instance because initial solution setup is incomplete. `WEBMCP_LOCAL_KIBANA_LOGIN=1` is restricted to the earlier disposable origin on port 15601 and may create its fixture space; do not use that mode against the user instance.

Before the user provided a server, the isolated services were started with:

```bash
node scripts/es snapshot --use-cached \
  --install-path /private/tmp/kibana-webmcp-p0-es-install --port 19200 \
  -E path.data=/private/tmp/kibana-webmcp-p0-es-data \
  -E cluster.name=kibana-webmcp-p0

node scripts/kibana --dev --no-base-path --no-dev-config --no-watch \
  --port 15601 --host 127.0.0.1 --elasticsearch http://127.0.0.1:19200 \
  --path.data=/private/tmp/kibana-webmcp-p0-kbn-data --telemetry.enabled=false \
  --elastic.apm.active=false --elastic.apm.contextPropagationOnly=false
```

Startup required execution outside the sandbox: Elasticsearch's JVM attach failed inside it, and Kibana could not bind its port. An initial default-install snapshot launch was interrupted after it began refreshing `.es/9.7.0`; subsequent work used the separate installation/data paths above. The isolated services were stopped when the user-provided instance became the target. No cleanup deleted the user's server or data; the temporary fixture data remains under `/private/tmp`.

## Checks and next actions

- Existing Discover data-container Jest suite: **24/24 passed**, using `node scripts/jest src/platform/plugins/shared/discover/public/application/main/state_management/discover_data_state_container.test.ts --runInBand`. This does not test the proposed pilot's request correlation.
- Probe-only TypeScript check passed with `node node_modules/typescript/bin/tsc --ignoreConfig --noEmit --skipLibCheck --module esnext --moduleResolution bundler --target es2022 --types node src/platform/plugins/shared/webmcp/research/p0/native_probe.ts`. This is a standalone research-script check, not a product project typecheck.
- Native result assertions passed for the isolated Discover and user-instance runs, including assertions that cancellation propagation **failed**. See the verification JSON files. Expected negative outcomes are retained.
- Not run: P1 tools, production inactivity checks, browser-without-feature behavior, StrictMode/partial-registration cases, cross-origin embedding, output-limit boundaries, comparative evaluation, or the frozen fixture protocol. The initial `ROW p0 = 1` URL was setup only; no result count or query completion was asserted.

Next: resolve default-space setup outside this probe to reach Discover on the user instance; decide the cancellation contract; prove the Discover request-identity seam; then freeze the fixture/task protocol and re-evaluate G0. No shared framework or production rollout is justified by this connectivity result alone.

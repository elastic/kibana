# Draft: chrome-devtools-mcp issue

Status: filed Nov 4, 2026 as https://github.com/ChromeDevTools/chrome-devtools-mcp/issues/3405. Target repo: ChromeDevTools/chrome-devtools-mcp. The text below is the draft as filed.

---

## Title

`execute_webmcp_tool` / `execute_3p_developer_tool` never forward MCP cancellation to the page, although WebMCP invocations are cancellable

### Description of the bug

When a client cancels an in-flight `execute_webmcp_tool` or `execute_3p_developer_tool` request with `notifications/cancelled`, the page-side WebMCP tool keeps running to completion. Its `execute` handler never sees its `signal` abort and no `toolcancel` event fires on `document.modelContext`.

The browser supports cancelling an invocation: the CDP `WebMCP` domain has `cancelInvocation`, and Puppeteer's `WebMCPTool.execute(input, options)` already sends it when `options.signal` aborts. The server never passes a signal: both execute routes call `tool.execute(input)` bare (`src/tools/webmcp.ts:73`, `src/McpPage.ts:907` in `executeThirdPartyDeveloperTool`), and the SDK's per-request `extra.signal` is dropped at registration (`args => handler.handle(args)`, `src/index.ts:425`).

This is the page-side half of #2934. #3079 releases the task queue on cancellation and abandons the late result, which fixes the server blocking, but it stops at the handler boundary (`tool.handler({params}, …)` is unchanged) and notes that cancellation "cannot interrupt browser work that lacks cancellation support". WebMCP invocations do have cancellation support; this issue asks for the server to use it.

**Actual behavior** (1.12.0, Chrome 156.0.8078.76, a tool whose `execute` waits 1 s and records whether its `signal` aborted; cancel sent 150 ms after the call, through both routes):

```text
execute_webmcp_tool        -> client wait ended at 150 ms (MCP error -32001 AbortError)
                              page handler 1 s later: { started: true, aborted: false, completed: true }
execute_3p_developer_tool  -> same: { started: true, aborted: false, completed: true }
```

Control through CDP directly (Puppeteer 25.12, `tool.execute({}, {signal})`, abort at 200 ms, a 5 s tool):

```text
invocation status: "Canceled" at 202 ms
page handler:      { started: true, aborted: true, abortReason: "AbortError: …", completed: false }
events on document.modelContext: toolchange, toolactivated, toolcancel
```

So the browser cancels when asked; the server never asks.

### Reproduction

1. Serve this page from a loopback HTTP server on port `PORT`:

```html
<!doctype html><title>WebMCP cancel</title><script>
window.__probe = {};
document.modelContext.registerTool({
  name: 'slow',
  description: 'Waits 5 s and records whether its signal aborted.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
  execute: async (_input, { signal }) => {
    const state = (window.__probe.slow = { aborted: false, completed: false });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 5000);
      signal.addEventListener('abort', () => { state.aborted = true; clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
    });
    state.completed = true;
    return { ok: true };
  },
});
</script>
```

2. Start the server with `--isolated --categoryExperimentalWebmcp --chromeArg=--enable-features=WebMCP` and drive it over stdio. The call with request id `N` is cancelled 200 ms after it is sent with `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":N,"reason":"probe cancel"}}`.

```json
{"name":"navigate_page","arguments":{"pageId":1,"url":"http://127.0.0.1:PORT/"}}
{"name":"execute_webmcp_tool","arguments":{"pageId":1,"toolName":"slow"}}
{"name":"evaluate_script","arguments":{"pageId":1,"function":"async () => { await new Promise(r => setTimeout(r, 1500)); return window.__probe.slow; }"}}
```

3. For the third-party route, register the same tool with `annotations: { readOnlyHint: true, debugging: true }`, start with `--categoryExperimentalThirdParty` as well, and call `execute_3p_developer_tool` instead.

Observed: `evaluate_script` returns `{ "aborted": false, "completed": false }` at 1.5 s and `{ "aborted": false, "completed": true }` after 5 s.

### Expectation

The MCP cancellation pattern (2026-07-28, Basic → Patterns → Cancellation) says a server receiving `notifications/cancelled` SHOULD stop processing the cancelled request and free associated resources, and MAY ignore it only if the request is unknown, already completed, or cannot be cancelled. A WebMCP invocation can be cancelled, so the server should forward the request's abort signal to `tool.execute(input, { signal })`. Expected after the cancel: `evaluate_script` returns `{ "aborted": true, "completed": false }`, the invocation reports `Canceled`, and the page queue is free for the next call (which #3079 provides).

### Proposed change

Building on #3079, which already brings the signal into `ToolHandler.handle()`:

- add `signal: AbortSignal` to the tool `Request` type and pass it from `#runBrowserTool` / `#runBrowserlessTool` into `tool.handler(...)`;
- `src/tools/webmcp.ts`: `tool.execute(input, { signal: request.signal })`;
- `src/McpPage.ts` `executeThirdPartyDeveloperTool(toolName, params, response, signal)`: `webmcpTool.execute(params, { signal })`, with the call site in `src/tools/thirdPartyDeveloper.ts` passing `request.signal`.

A cancelled invocation resolves with `status: "Canceled"`; the existing non-`Completed` branch already turns that into an error result, which the SDK then drops for the cancelled request. A cancel that arrives after completion is a no-op (`cancelInvocation` rejects and Puppeteer logs it).

### MCP configuration

`--isolated --categoryExperimentalWebmcp --categoryExperimentalThirdParty --chromeArg=--enable-features=WebMCP --no-usage-statistics --no-performance-crux`

### Chrome DevTools MCP version

1.12.0 (npm). Source references above are to `main` at aade3be.

### Chrome version

156.0.8078.76 (stable); 156.0.8078.80 for the direct-CDP control.

### Node version

v24.22.1

### Operating system

macOS (Darwin 25.6.0)

### Environment details

Scripted stdio MCP client (`@modelcontextprotocol/sdk` 1.32.1) that passes an `AbortSignal` to `callTool`, which sends `notifications/cancelled`. The direct-CDP control used Puppeteer 25.12.0 with the same Chrome.

### Evidence

- Expected source: MCP specification 2026-07-28, cancellation pattern.
- Failure source: scripted runs of both execute routes on 1.12.0 (above); `src/tools/webmcp.ts:73` and `src/McpPage.ts:907` call `execute` without a signal; `src/index.ts:425` drops the SDK's `extra`.
- Cancellability source: Puppeteer `WebMCPTool.execute(input, { signal })` → `WebMCP.cancelInvocation`; direct-CDP control run (above) shows the page handler's signal aborting and `toolcancel` firing.
- Evidence provenance: observed.
- Local verification: reproduced.
- Reproduction completeness: complete.

### Fix check

After the cancel, `evaluate_script` returns `{ "aborted": true, "completed": false }` within a second; the invocation's CDP status is `Canceled`; a control call without cancellation still returns `{ ok: true }`; cancelling an already-finished call changes nothing.

### Additional context

Found while registering debugging tools in a Kibana development build and driving them with chrome-devtools-mcp. The page tools honour their `signal`, so no page-side change is needed once the server forwards it. Related: #2934 (server-side blocking, same root cause), #3079 (fix for the blocking; does not forward the signal to page tools).

# P0 artifact: Chrome launch and MCP interaction

Nov 2, 2026. This records the launch path used for the P0 tests, rather than a proposed configuration.

## How Chrome was started

The probe connected a scripted MCP client to chrome-devtools-mcp over stdio. The MCP server launched Chrome in an isolated profile with WebMCP enabled. The probe did not launch Chrome directly or bypass the server for tool discovery/execution.

The tested versions were Chrome **156.0.8078.76**, chrome-devtools-mcp **1.12.0**, Node **v24.22.1**, and MCP client SDK **1.32.1**. The cached MCP executable was launched through Node with these arguments:

```bash
node /Users/eyo.eyo/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/bin/chrome-devtools-mcp.js \
  --executablePath="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --isolated \
  --categoryExperimentalWebmcp \
  --categoryExperimentalThirdParty \
  --chromeArg=--enable-features=WebMCP \
  --no-usage-statistics \
  --no-performance-crux
```

The actual process was spawned by `StdioClientTransport` using the running Node executable (`process.execPath`); the command above expresses the same arguments in shell form. The server starts the browser when a browser operation is requested. No manual Chrome launch, pre-existing user profile, or remote-debugging-port connection was used.

| Argument | Purpose in this test |
| --- | --- |
| `--chromeArg=--enable-features=WebMCP` | Enables the browser's native WebMCP API. |
| `--categoryExperimentalWebmcp` | Enables MCP discovery/execution for regular WebMCP tools. |
| `--categoryExperimentalThirdParty` | Enables the separate MCP route used for tools marked `debugging: true`. |
| `--executablePath=...` | Selects the installed Chrome binary whose version was recorded. |
| `--isolated` | Uses a temporary browser profile rather than the user's existing profile/session. |
| `--no-usage-statistics`, `--no-performance-crux` | Disables those MCP integrations for the probe. |

The browser feature flag and MCP category flags perform separate jobs. Enabling an MCP category alone does not establish that the browser API is enabled or supported.

## Interaction sequence

1. The scripted MCP client connected over stdio and called `listTools` to record the installed server's actual tool catalog and schemas.
2. MCP's `new_page` opened the target Kibana document in the server-managed Chrome instance.
3. MCP's `evaluate_script` registered throwaway synthetic tools on `document.modelContext`. This was test setup; it did not provide a custom execution transport.
4. `list_webmcp_tools` discovered the regular tool; `list_3p_developer_tools` discovered the tool annotated `debugging: true`.
5. `execute_webmcp_tool` and `execute_3p_developer_tool` invoked those tools through the server and returned results to the MCP client.
6. Follow-up calls checked authored failures, exceptions, cancellation, disposal, re-registration, and navigation/context loss. The client and loopback fixture server were closed afterward.

The direct `document.modelContext.executeTool(..., { signal })` call was a separate cancellation control, executed through MCP's `evaluate_script`. It was not the execution path used to establish native MCP discovery and invocation.

## Relationship to the intended developer experience

The tested transport matches the intended path: **developer agent → chrome-devtools-mcp → server-managed Chrome with WebMCP enabled → page-registered Kibana tool**.

For P0, a deterministic scripted client occupied the developer agent's position. An agent did not autonomously discover, select, or sequence tools, so this is not an agent-task evaluation. In the intended integration, Kibana would register tools itself and the developer's configured agent would discover/invoke them through the same MCP server categories. The registration injection would no longer be needed.

This configuration does not resolve the observed cancellation gap: both MCP execution routes stopped the client wait on cancellation while their page handlers continued. The separate browser control eventually delivered cancellation to its handler. See [P0 findings](./RESULTS.md) for that limitation and the remaining G0 blockers.

## Evidence and reproduction

- [Executed source snapshot](./user_instance/native_probe.executed.ts): `StdioClientTransport`, launch arguments, registration setup, and native MCP calls.
- [Raw user_instance results](./user_instance/results.jsonl): the `configuration` and `mcp.server` records, tool catalog, and invocation results.
- [Environment fingerprint](./user_instance/environment.json) and [verification summary](./user_instance/verification.json).
- [Reproduction instructions](./RESULTS.md#reproduction-on-the-user-provided-instance): run the probe to connect a client, launch the server/browser, and perform the calls. Running the server command alone starts a stdio server; it does not perform the probe.

The user_instance native test ran on its login document; Discover on that instance was blocked by initial solution setup. The earlier isolated Discover test used the same launch flags. Neither result establishes support without the WebMCP flag, production readiness, or successful completion of the full P0 gate.

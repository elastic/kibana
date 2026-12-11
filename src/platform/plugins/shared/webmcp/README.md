# webmcp (dev-only)

Development-only registry that exposes application tool definitions through the
browser's imperative WebMCP API (`document.modelContext`) so a developer's agent,
driving Chrome through `chrome-devtools-mcp`, can discover and invoke them.

This plugin is `devOnly`: it is never part of the distributable and is not
discovered outside dev mode. It renders nothing. Research context, evidence and
the phased plan live in [`research/`](./research/PRD.md) inside this plugin.

## Activation

Same affordance as the developer toolbar: the plugin is on by default in dev
mode and off everywhere else, so nothing has to be passed to the dev server.
`start().activation` says why tools will or will not register:

1. Kibana runs in dev mode (the plugin is `devOnly`; it is never loaded otherwise).
2. `webmcp.enabled` is not set to `false` in `kibana.dev.yml` (outside dev only
   `false` is accepted).
3. The page exposes `document.modelContext` (Chrome 150+ with
   `--enable-features=WebMCP`; the debugging annotation needs 156+).

## Consuming it

List `webmcp` under `optionalPlugins`, import **types only**, and keep every
value reference on the start contract:

```ts
import type { WebmcpStart } from '@kbn/webmcp-plugin/public';

// inside an effect that owns the registration lifetime
if (process.env.NODE_ENV !== 'production' && webmcp) {
  const { registerMyTools } = await import('./my_tools'); // stripped from dist
  registerMyTools(webmcp, ctx, effectSignal);
}
```

`register(def, ctx, signal)` registers one tool for the lifetime of `signal`
(the effect's abort signal, typically) and resolves a live handle whose
`status` you can read at any time; it never rejects. Register related tools one
after another and dispose the first if the second fails.

A definition is plain data over a context interface you declare:

```ts
const getState = webmcp.defineTool<MyCtx, { id: string }, { mode: string }>({
  name: 'my_get_state',
  description: 'Read the current mode.',
  input: z.object({ id: z.string() }).strict(),
  output: z.object({ mode: z.string() }).strict(),
  annotations: { readOnlyHint: true },
  availability: (ctx) => (ctx.hasTab() ? { status: 'available' } : { status: 'unavailable', reason: 'no tab' }),
  handler: async (ctx, input, { signal, markApplied }) => ({ ok: true, data: { mode: ctx.mode() } }),
  examples: [{ name: 'ok', input: { id: 'a' }, expect: { ok: true } }],
});
```

## Driving it from Scout (Playwright) or an agent

Scout can host the whole server side so nobody configures a browser by hand.
`SCOUT_WEBMCP=true` makes Scout launch the installed Google Chrome (Playwright's
bundled Chromium has no WebMCP implementation) with `--enable-features=WebMCP`
and a CDP port on `9222`. Nothing WebMCP-specific is needed at boot: Scout starts
Kibana from source with `--dev`, where the plugin is on by default.

```bash
# run-tests boots its own servers (default config set):
SCOUT_WEBMCP=true node scripts/scout run-tests --arch stateful --domain classic \
  --config src/platform/plugins/shared/webmcp/test/scout/ui/playwright.config.ts
```

The spec in `test/scout/ui/tests/discover_tools.spec.ts` logs in, opens Discover
in ES|QL mode, asserts both Discover tools appear in `document.modelContext.getTools()`,
and asserts they are gone after leaving the app. Any Scout test can use the same
`page.evaluate` pattern to list or execute tools.

To hand the logged-in page to an agent, run the spec with
`SCOUT_WEBMCP_HOLD_MS=<ms>`: it keeps the Discover page open for that long and
prints the CDP address. Point `chrome-devtools-mcp` at the browser Scout owns
instead of letting it launch one:

```json
{
  "mcpServers": {
    "chrome-devtools": {
      "command": "npx",
      "args": [
        "chrome-devtools-mcp@latest",
        "--browserUrl=http://127.0.0.1:9222",
        "--categoryExperimentalWebmcp",
        "--categoryExperimentalThirdParty"
      ]
    }
  }
}
```

`list_webmcp_tools` then shows the Discover tools and `execute_webmcp_tool` runs
them, with Scout having done the login. The agent must not type credentials.

## Evaluating tools

- **Schema** – `dumpCatalog(defs)` emits the `webmcp-evals` `schema.json` shape with no runtime.
- **Handler** – `runToolConformance(def, { makeCtx })` in any Jest file drives the headless pipeline through your examples plus the generic cases (unknown key, oversize input, pre-abort, throw, void return).
- **Native** – Scout against a non-dist, dev-mode Kibana using `list_3p_developer_tools` / `execute_3p_developer_tool`.

## Envelope rules (measured in P0)

Handlers never throw and always return an object. Failures carry an authored
`code`, `message`, optional `hint`, and `effect: none | applied | unknown`. Call
`markApplied()` at the dispatch boundary so a later cancellation or deadline is
reported as `unknown` rather than `none`.

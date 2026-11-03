# @kbn/evals-suite-webmcp

The P2 comparative evaluation for the dev-only WebMCP Discover tools, as
frozen in `src/platform/plugins/shared/webmcp/research/protocol/PROTOCOL.md`
(protocol v1). It runs a developer agent against Kibana Discover through
chrome-devtools-mcp in two arms:

- **A** — browser tools only (`navigate_page`, `take_snapshot`, `click`, `fill`, `evaluate_script`, …).
- **B** — the same, plus `list_3p_developer_tools` / `execute_3p_developer_tool`, through which the
  two WebMCP tools registered by Discover are reachable.

Three task variants (state read, fixture query, new tab + follow-up), each example repeated
`--repetitions` times (protocol: 5 → 15 runs per arm). Correctness is judged deterministically from
Discover's own URL state and the answer text, never from the tools' `ok`. Failed runs are charged
the full five-minute budget in the all-run timing.

`@kbn/evals` provides the executor, repetitions, score storage and `compare`; it has no agent loop
and no MCP support, so this suite owns both (`src/agent_loop.ts`, `src/mcp_session.ts`).

## Prerequisites

1. A Kibana in **dev mode** with `webmcp.enabled: true` and the two Discover tools registering
   (dist builds strip them). The default space must have a solution set.
2. An LLM connector that `@kbn/evals` can use (a preconfigured `.inference` connector in
   `config/kibana.dev.yml`, or EIS via `node scripts/evals init`), and `EVAL_CONNECTOR_ID` set to
   a connector id for the judge (no LLM judge is used here, but the config requires it).
3. The pinned chrome-devtools-mcp with WebMCP support: `WEBMCP_MCP_ENTRY=<path to chrome-devtools-mcp.js>`
   (1.12.0 was validated), Chrome 156+. Optional: `WEBMCP_CHROME=<executable>`, `WEBMCP_HEADLESS=1`.
4. To target an already running Kibana instead of a Scout-started one, write
   `.scout/servers/local.json` with its hosts and basic-auth credentials (see the `@kbn/evals` README).

## Run

```bash
EVAL_CONNECTOR_ID=<judge> WEBMCP_MCP_ENTRY=<entry> node scripts/playwright test --config src/platform/packages/shared/kbn-evals-suite-webmcp/playwright.config.ts --repetitions 5
```

Scores land in the evals UI; the protocol's own aggregates (per-arm correctness, median charged
and successful times, per-variant table, decision-rule inputs) are printed and written as JSON to
`$EVAL_OUTPUT_DIR` (default: the OS temp dir under `kibana-webmcp-evals/`).

## Deviations from protocol v1 to note in the record

- Order balancing: each dataset lists the A example before the B example; repetitions interleave
  arms per variant but do not produce a strict ABBA sequence.
- Human interventions are not measured: the harness cannot intervene.
- The fixture is recreated before every run on whatever Elasticsearch Scout points at; use a
  disposable stack for scored runs.

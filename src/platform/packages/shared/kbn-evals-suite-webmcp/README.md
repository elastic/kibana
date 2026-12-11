# @kbn/evals-suite-webmcp

The P2 comparative evaluation for the dev-only WebMCP Discover tools, as
frozen in `src/platform/plugins/shared/webmcp/research/protocol/PROTOCOL.md`
(protocol v2; the manifest in `protocol.json` beside it names the version and arm B's tool set,
and the suite refuses an arm-B run on a page that registers a different set). It runs a developer agent against Kibana Discover through
chrome-devtools-mcp in two arms:

- **A** — browser tools only (`navigate_page`, `take_snapshot`, `click`, `fill`, `evaluate_script`, …).
- **B** — the same, plus `list_3p_developer_tools` / `execute_3p_developer_tool`, through which the
  WebMCP tools registered by Discover are reachable (`discover_get_experiment_state`,
  `discover_run_fixture_query`, `discover_open_new_tab`, `discover_set_time_range`).

Three task variants (state read, fixture query, new tab + follow-up), each example repeated
`--repetitions` times (protocol: 5 → 15 runs per arm). Correctness is judged deterministically from
Discover's own URL state and the answer text, never from the tools' `ok`. Failed runs are charged
the full five-minute budget in the all-run timing.

`@kbn/evals` provides the executor, repetitions, score storage and `compare`; it has no agent loop
and no MCP support, so this suite owns both (`src/agent_loop.ts`, `src/mcp_session.ts`).

## Running

The suite is registered in `.buildkite/pipelines/evals/evals.suites.json` as `webmcp` on the
standard `evals_tracing` config set (evals plugin, tracing). Nothing WebMCP-specific is needed at
boot: Scout starts Kibana from source with `--dev`, the `webmcp` plugin is `devOnly` and on by
default in dev mode (the same affordance as the developer toolbar), and Discover's guarded tool
module is in the dev bundle. A dist build strips both, by design.

1. Put an LLM connector in `config/kibana.dev.yml` (Scout does not read that file for Kibana config,
   but `@kbn/evals` reads its `xpack.actions.preconfigured` block to provision connectors on the
   Scout-started Kibana), or use EIS via `node scripts/evals init`. A preconfigured `.inference`
   connector example is in the `@kbn/evals` README.
2. Point the suite at the pinned chrome-devtools-mcp: `WEBMCP_MCP_ENTRY=<path to chrome-devtools-mcp.js>`
   (1.12.0 validated; needs Chrome 156+). Optional: `WEBMCP_CHROME=<executable>`, `WEBMCP_HEADLESS=1`.
3. Start everything through the standard CLI, which boots the EDOT collector and Scout with the
   config set, then runs Playwright:

```bash
WEBMCP_MCP_ENTRY=<entry> node scripts/evals start --suite webmcp --model <connector-id> --judge <connector-id> --repetitions 5
```

`node scripts/evals run --suite webmcp` re-runs Playwright against servers that are already up.

Do not combine `evals start` with a Scout you started by hand (`node scripts/scout.js start-server …`).
`evals start` only recognises the Scout it manages itself (`target/evals/services.json`); it will start
a second one, and that one's install step removes `.es/cluster-scout` underneath the running
Elasticsearch, which breaks its node lock and leaves the first stack with unassigned system indices.
Either let `evals start` own the servers, or start Scout by hand and use `evals run`.

The entry must be the package's bin script, `build/src/bin/chrome-devtools-mcp.js`; its library
module `build/src/index.js` exits silently and the suite then reports "MCP error -32000: Connection closed".

Scores land in the evals UI of the Scout Kibana; the protocol's own aggregates (per-arm correctness,
median charged and successful times, per-variant table, decision-rule inputs) are printed and written
as JSON to `$EVAL_OUTPUT_DIR` (default: the OS temp dir under `kibana-webmcp-evals/`).

## Dry run without an LLM

`WEBMCP_DRY_RUN=1` replaces the model with a scripted policy behind `@kbn/ftr-llm-proxy`
(`src/dry_run.ts`): the spec starts the proxy, creates a `.gen-ai` connector pointing at it, and
rebinds the inference client to that connector, so every other part of the pipeline (Scout boot,
connector provisioning, the inference path, the MCP session, fixture reset, the oracle and scoring)
runs for real. The policy plays each variant in each arm the way a competent agent would; its
results say nothing about H1 and the run is tagged `dryRun: true` in the experiment metadata.

`@kbn/evals` still needs one connector definition to build its Playwright project. A dummy
`.gen-ai` definition that is never called is enough:

```bash
export KIBANA_TESTING_AI_CONNECTORS=$(printf '%s' '{"webmcp-dry-run":{"name":"WebMCP dry run","actionTypeId":".gen-ai","config":{"apiProvider":"OpenAI","apiUrl":"http://localhost:1","defaultModel":"gpt-4"},"secrets":{"apiKey":"dry-run"}}}' | base64)
WEBMCP_DRY_RUN=1 WEBMCP_MCP_ENTRY=<entry> node scripts/evals start --suite webmcp --model webmcp-dry-run --judge webmcp-dry-run --repetitions 1
```

## Deviations from the protocol to note in the record

- Order balancing: each dataset lists the A example before the B example; repetitions interleave
  arms per variant but do not produce a strict ABBA sequence.
- Human interventions are not measured: the harness cannot intervene.
- The fixture is recreated before every run on whatever Elasticsearch Scout points at; use a
  disposable stack for scored runs.

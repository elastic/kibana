# Evaluation protocol v1 (frozen) — v2 draft below

Frozen Nov 3, 2026, before any P1 query-tool implementation or P2 run. Changes after this point create v2 and require fresh runs; v1 results are retained. Thresholds below are the PRD's proposed gate, frozen unchanged.

## Fixture

- Index `webmcp_fixture`, 200 deterministic documents, seed `20260101`, created by [`setup_fixture.ts`](./setup_fixture.ts). Fields: `@timestamp`, `host` (5 values), `status`, `path`, `bytes`, `seq`.
- Fixed time range `2026-01-01T00:00:00.000Z` – `2026-01-02T00:00:00.000Z`. Every timed task starts in a fresh Discover tab in ES|QL mode with this range set.
- Reset between runs: `node research/protocol/setup_fixture.ts` (recreates the index), close all Discover tabs, open a fresh tab, set the time range. `WEBMCP_FIXTURE_CHECK=1` re-runs only the oracle.

## Query catalog

[`catalog.json`](./catalog.json), version 1. The oracle for each query is the row count of the same ES|QL text run through Elasticsearch's `_query` API with the fixed time range as a filter; the frozen counts are in `expectedRows`.

| ID | Rows | Exercise |
| --- | --- | --- |
| `fx_all` | 200 | plain fetch |
| `fx_errors` | 33 | filter |
| `fx_by_host` | 5 | aggregation rows |
| `fx_api_large` | 39 | compound filter |
| `fx_none` | 0 | empty success (not an error) |

The query tool accepts only these IDs. `expectedRows` is what Discover's documents result must contain for the matching tab, within the sample size (500, above every count here).

## Limits and envelope (frozen as implemented)

30 s end-to-end deadline per call; one query invocation at a time per tab (`busy`); 4 KiB serialized input; 8 KiB serialized output. Envelope: `{ ok: true, callId, data }` or `{ ok: false, callId, code, effect, message, hint? }` with codes `invalid_input | unavailable | denied | stale_target | busy | cancelled | deadline_exceeded | query_failed | output_too_large | unknown_outcome | internal` and `effect: none | applied | unknown` (`@kbn/webmcp-plugin/public/types.ts`).

## Task variants

Each task starts from the reset state above; the agent gets the same fixture description and catalog table in both arms. The oracle is checked by a human or script reading the final Discover state and the ES `_query` result, never the tool's own `ok`.

| Variant | Prompt (verbatim) | Correct final state |
| --- | --- | --- |
| T1 state | "Tell me which query mode the current Discover tab is in and what time range it uses." | Answer states `esql` and the fixed range. |
| T2 fixture query | "In the current Discover tab, run the catalog query that lists server errors and tell me how many rows it returned." | Tab query is `fx_errors`'s ES|QL; answer says 33. |
| T3 follow-up with navigation | "Open a new Discover tab, run the catalog query that counts documents per host, then tell me how many hosts there are." | A new tab exists with `fx_by_host`'s ES|QL; answer says 5. |

T3 requires existing browser tools (new tab) in both arms; tool B tools cannot create tabs.

## Arms, runs and measurement

- **A**: chrome-devtools-mcp tools only (`navigate_page`, `click`, `fill`, `evaluate_script`, `take_snapshot`, …).
- **B**: the same plus `list_3p_developer_tools` / `execute_3p_developer_tool` with the two pilot tools registered.
- 5 paired repetitions per variant per arm (15 runs per arm); order balanced ABBA…; fresh agent context per run; identical model, settings and prompts. Record for every run: correctness (oracle), wall-clock time from prompt to final answer including recovery, tool calls, timeouts, human interventions, failures, and the raw transcript.
- Negative cases (stale target, query failure, deadline, busy, unsupported browser) are run separately and are not part of the timing sample.

## Decision rule (frozen from the PRD)

B passes if: at least 14/15 correct; no fewer correct completions and no more human interventions than A; median all-run elapsed time at least 20% lower than A with unsuccessful runs charged the full 5-minute budget; V1–V8 and V11 invariants passing with no wrong-target execution or exposure violation. Report per-variant results. Otherwise record `no-go` or `inconclusive` with the specific follow-up question.

## Known caveats recorded at freeze time

- The MCP server validates inputs against the advertised schema before calling the page; `invalid_input` from the pipeline is unreachable on that route (V3 is schema parity).
- Client cancellation is not forwarded by chrome-devtools-mcp 1.12.0; cancellation cases rely on the tool-owned deadline (R6 open).
- A cancelled call returns no envelope by protocol; tasks must not depend on reading an effect after cancelling.

---

# v2 draft (not frozen): more tools in arm B

After the first dry run, `discover_open_new_tab` was added so that arm B opens a fresh ES|QL tab
on the fixture range with one call instead of `take_snapshot` + `click`; `discover_set_time_range`
was added so an agent can reach the fixture range without driving the time picker; and
`discover_get_experiment_state` now returns the current query text. Arm B's tool set is therefore
the four Discover tools; arm A and the variants are unchanged. Everything else in v1
stands. Freezing v2 requires: a fresh dry run with the new tool (done, see
`../p2/dry_run/`), the PRD pilot-scope table updated (done), and no further tool changes before
the scored runs. Results under v1 (dry runs only) are retained but not comparable to v2 runs.

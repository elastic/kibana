---
name: kibana-concurrency-check
description: Check Kibana HTTP routes for check-then-write races by sending concurrent requests to a test stack and reading the final state. Use when reviewing a search that decides a write, such as a claim, deduplication, read-modify-write, cleanup, or read-after-create.
---

# Kibana concurrency check

A search that decides a write can use stale state. Elasticsearch search is near real-time, with a default refresh interval of 1s on stateful and 5s on serverless. The refresh interval only changes how often the bug shows up. Treat every finding as a correctness bug. Look for `StorageIndexAdapter.get` or `delete` implementations that search, saved objects `find`, and hand-written `_search` calls on `_id`. [Background and examples](https://github.com/elastic/kibana/issues/313025)

Classify the operation before choosing what to measure.

| Class | Operation | Failure to look for |
| --- | --- | --- |
| A | Read, then versioned write | 409 or retry exhaustion |
| B | Read, then unversioned write | Lost update |
| C | Check for absence, then create | Duplicate records or failed create |
| D | Read your own write | Not found after a successful create |

## Stack and configuration

Run `pnpm es snapshot` and `pnpm start --no-base-path` in separate terminals from the Kibana checkout. Use Bash, curl, jq, and Perl. Set overrides through the environment.

| Variable | Default or use |
| --- | --- |
| `KIBANA_URL` | `http://localhost:5601` |
| `KIBANA_AUTH` | `elastic:changeme` in `user:password` format |
| `ES_URL` | `http://localhost:9200` |
| `ES_AUTH` | Same as `KIBANA_AUTH` |
| `SPACE` | Optional space ID for scoped routes |
| `SETTLE_SECONDS` | 10 seconds for search-based reads in untouched mode. Increase it if the recorded refresh interval needs more time. |
| `ALLOW_REFRESH_CHANGE` | Set to `1` for refresh changes on a disposable stateful test stack only. |

For a serverless stack, see `AGENTS.md` for `pnpm es serverless --projectType <type>` and `pnpm serverless-<type>`. Use `--mode untouched` on serverless and shared stacks. A restricted index may require a test role with `allow_restricted_indices: true`. To tune `.chat-agents` on a disposable stateful test stack, set `ES_AUTH` to a test user with `manage` on that index and its backing indices. The default `elastic` user gets a 403 when updating those settings.

## Run a scenario

Copy the closest example. Define `INDEX`, `setup` (once before setting refresh), `round_init R` (fixture data), `fire R K` (request number K), and `check R` (final state). Use `request` in `fire` to record the HTTP status. `$ROUND_OUT` contains the round's request lines. Print exactly one `RESULT: OK` or `RESULT: FAIL (...)` line from `check`. Add optional `cleanup` to remove fixtures via Kibana. Send writes through the feature's HTTP API.

Read final state with a realtime `es_get INDEX ID` or a realtime read API. Before using a search-based read, call `settle INDEX`. It waits in untouched mode and refreshes the test index in tuned modes.

Run at least three rounds per comparison. Request 1 starts immediately and the rest start after `--delay`. The harness prints the Kibana version and build hash, records refresh settings, and redacts both passwords from output and logs. Exit codes are 0 for passing rounds, 1 for failed rounds, and 2 for harness or setup errors.

```bash
race=.agents/skills/kibana-concurrency-check/scripts/race.sh
"$race" ./scenario.sh --mode untouched --delay 0 --log together.log
"$race" ./scenario.sh --mode untouched --delay 2 --log apart.log
# Disposable stateful test stack only. Reset the setting after a tuned run.
ALLOW_REFRESH_CHANGE=1 "$race" ./scenario.sh --mode 5s --delay 0 --log refresh-5s.log
ALLOW_REFRESH_CHANGE=1 "$race" ./scenario.sh --mode 30s --delay 0 --log refresh-30s.log
ALLOW_REFRESH_CHANGE=1 "$race" ./scenario.sh --mode default --rounds 1
```

## Examples

Pass `.agents/skills/kibana-concurrency-check/scripts/examples/<file>` as the scenario path. Use a disposable stack for these examples and discard its test data when done. The examples delete their dashboards, custom agents, spaces, or conversations through Kibana. Plugin-managed documents can outlive their space or conversation.

- `streams_dashboard_link.sh` reproduces a lost link when two streams attach the same dashboard. Setup enables wired Streams, using `logs.otel` and `logs.ecs`. Use `--parallel 2`. The stale read is fixed by [open PR #313186](https://github.com/elastic/kibana/pull/313186). The unversioned write still allows simultaneous requests to lose a link even with realtime reads.
- `investigation_impact_attach.sh` reproduces a 409 after retries and an omitted entity. Requires `xpack.agenticInvestigations.enabled: true` and `xpack.agentBuilder.enabled: true` (both default on with stateful Kibana). Fixed by [open PR #313197](https://github.com/elastic/kibana/pull/313197), stacked on #313186.
- `agent_builder_default_agent.sh` reproduces a 404 right after default-agent creation. Requires `xpack.agentBuilder.enabled: true` (the default). Use `--parallel 5`. Fixed by [open PR #313198](https://github.com/elastic/kibana/pull/313198), stacked on #313186.
- `agent_builder_duplicate_create.sh` reproduces multiple custom agents with one logical ID. Requires `xpack.agentBuilder.enabled: true` (the default). No fix yet. #313186 and #313198 leave the custom-agent uniqueness check unchanged.

The investigation and default-agent scenarios should report `OK` once their fixes are on the branch. The Streams scenario should report `OK` on the adapter fix when requests overlap the refresh window but the second read follows the first write.

## Interpret and report

- Failure with simultaneous requests at default refresh may require a versioned or create-only write as well as a realtime read.
- Failure only when refresh exceeds the retry budget points to search visibility. A realtime GET by known ID removes that dependency.
- Failure with requests two seconds apart at 5s refresh shows that separate callers or a retry can overlap the stale window.
- Report every round, including passes. Passing runs show that the race did not reproduce under those conditions.

Give a table per scenario with mode, delay, failed rounds / total, HTTP statuses, and final state. Include the refresh evidence, Kibana version and build hash, and a link to the root-cause line at a full commit SHA. Share redacted output.

## Fix patterns

- Read by ID through the alias with a realtime GET and use the returned sequence number and primary term.
- Derive `_id` from the natural key and use `op_type: create` to make uniqueness atomic.
- Version updates and deletes with `if_seq_no` and `if_primary_term`. On a 409, retry from a fresh realtime GET.
- Keep the IDs of held records on the holder's document when ownership decisions need current state.
- Use backoff to manage load. Correctness should hold independently of the refresh and retry schedules.

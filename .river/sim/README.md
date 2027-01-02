# Live observability data in River

Start the Elasticsearch and Kibana River services before starting a recipe. Recipes
wait for both APIs to respond and run on demand.

| Recipe | Data |
| --- | --- |
| `fake-stack` | DataForge backfills six hours the first time, then generates live traffic for nginx, the admin console, MongoDB, the message processor, and heartbeat. Use `kbn-data-forge-fake_stack.*` in Discover. The runner waits for fresh data for up to 15 minutes, then creates four SLOs and their burn rate rules with fixed IDs. |
| `claims` | Synthtrace generates logs for five services in an insurance claims pipeline. Use `logs-synth-default` in Discover. Incidents temporarily replace the healthy pipeline. |
| `apm` | Synthtrace generates traces and logs for three APM services at a 2% baseline error rate, plus host metrics. The live error spike raises the configured rate to 40%. Other incidents replay SRE scenarios over the specified time window. |

```sh
river service start sim-claims
node .river/sim/runner.mjs list
node .river/sim/runner.mjs status
node .river/sim/runner.mjs trigger claims/postgres-timeout --minutes 10
node .river/sim/runner.mjs trigger random
river service stop sim-claims
```

The other recipe services are `sim-fake-stack` and `sim-apm`. Trigger commands
require a running recipe. Random triggers pick a free incident from the running
recipes. The optional `--minutes` sets the duration of a live incident or the
lookback of a replay.

```sh
node .river/sim/runner.mjs chaos on
node .river/sim/runner.mjs chaos on --every 1-2
node .river/sim/runner.mjs chaos off
```

Chaos starts `sim-chaos` and defaults to a random incident every 30–90 minutes.
The running service reads range changes on its next tick. Turning chaos off
stops scheduling. Incidents it already triggered run until they expire.

The runner uses `http://localhost:9200` and `http://localhost:5601` with
`elastic:changeme`. Set `RIVER_SIM_ES_URL`, `RIVER_SIM_ES_USER`,
`RIVER_SIM_ES_PASSWORD`, `RIVER_SIM_KIBANA_URL`, `RIVER_SIM_KIBANA_USER`,
or `RIVER_SIM_KIBANA_PASSWORD` in the service environment to override these
values. The generators accept a self-signed HTTPS Elasticsearch endpoint.

Runtime files live in the ignored `.river/sim/state/<recipe>/` directory.
`state.json` describes the running processes and is removed on shutdown.
`control/` holds pending triggers. Chaos keeps its config and state under
`.river/sim/state/chaos/`.
A status update older than 30 seconds is reported as stopped. During image
preparation, the runners serve their readiness ports without running generators
or writing state.

Before starting a baseline, the runner refreshes its checkpoint indices and
asks Elasticsearch for the newest timestamp in that writer's data. It passes
the next epoch-aligned interval boundary as `--lookback` for DataForge or
`--from` for synthtrace, with a six-hour lookback cap. An empty result uses
the recipe's aligned initial window (six hours for fake-stack and one minute
for claims and APM). If Elasticsearch cannot supply a checkpoint, the runner
retries before spawning. It also waits until a complete interval is available.

Fake-stack and the APM services use 10-second intervals. DataForge uses
`--concurrency 1` to keep bulk writes ordered for its checkpoint. Claims and
APM hosts use one-minute live buckets, matching the scenarios' one-minute
generation intervals. A swap incident with `resumeFrom` starts at the next
interval boundary after the baseline checkpoint. Its `--minutes` count starts
when the process launches. The baseline continues that sequence when the
incident ends.

Checkpoints use the claims service names and the APM writers' respective
`service.environment` values. Matching seeded documents can supply the
first checkpoint. APM replays have separate environments. Parallel fake-stack
incidents use a separate DataForge scenario label, which keeps their timestamps
out of the baseline checkpoint and the SLO freshness gate.

## Limits

- Recipe arguments beginning with `--clean` are rejected because synthtrace
  cleanup deletes data streams shared with seeded data and other generators.
- Migrating from the earlier unaligned cadence can leave a partial interval
  at the transition. Claims and APM hosts may take a minute to produce their
  first bucket when they start or swap.
- DataForge emits 107 fake-stack startup records on each launch. They can
  raise the restart bucket's count alongside its regular traffic.
- The checkpoint is an event timestamp. A partially accepted bulk or several
  streams indexing at different speeds can leave missing events below the
  newest indexed timestamp. Elasticsearch time-series streams also reject
  data outside their writable timestamp ranges, which can be shorter than the
  configured backfill.
- If fresh fake-stack data is unavailable after 15 minutes, the runner logs
  the timeout and creates the SLOs anyway. They may miss part of the backfill.
- Run the native ESM tests with `node --test '.river/sim/*.test.mjs'`. They use
  Node's built-in test runner and launch the shipped entry point in a separate
  Node process, without Kibana's Jest transforms or dependency bootstrap.

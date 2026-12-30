# Live observability data in River

Start the Elasticsearch and Kibana River services before starting a recipe. Recipes
wait for both APIs to respond and run on demand.

| Recipe | Data |
| --- | --- |
| `fake-stack` | DataForge backfills six hours the first time, then generates live traffic for nginx, the admin console, MongoDB, the message processor, and heartbeat. Use `kbn-data-forge-fake_stack.*` in Discover. When the backfill is fresh, the runner creates four SLOs and their burn rate rules with fixed IDs. |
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
`state.json` describes the running processes, and `control/` holds pending
triggers. Chaos keeps its config and state under `.river/sim/state/chaos/`.
A status update older than 30 seconds is reported as stopped. During image
preparation, the runners serve their readiness ports without running generators
or writing state.

Before starting a baseline, the runner refreshes its checkpoint indices and
asks Elasticsearch for the newest timestamp in that writer's data. It passes
the next millisecond as `--lookback` for DataForge or `--from` for synthtrace,
with a six-hour lookback cap. An empty result uses the recipe's initial
window (six hours for fake-stack and one minute for claims and APM). The runner
retries when Elasticsearch cannot supply a checkpoint. Swap incidents use
the same source label as their baseline, so recovery continues from their data.
Parallel fake-stack incidents use a separate label so they cannot advance
the baseline checkpoint or make the SLO setup treat a running backfill as fresh.
If the newest event is ahead of the wall clock, synthtrace waits for the first
complete live bucket.

## Limits

- Recipe arguments beginning with `--clean` are rejected because synthtrace
  cleanup deletes data streams shared with seeded data and other generators.
- Earlier simulation data without the new source labels stays available in
  the same indices. Each writer gets an initial backfill when it first runs
  with its source label.
- The checkpoint is an event timestamp. A partially accepted bulk or several
  streams indexing at different speeds can leave missing events below the
  newest indexed timestamp. Elasticsearch time-series streams also reject
  data outside their writable timestamp ranges, which can be shorter than the
  configured backfill.
- If fresh fake-stack data is unavailable after 15 minutes, SLO setup reports
  failure. Restart the service to retry setup.
- Run the native ESM tests with `node --test '.river/sim/*.test.mjs'`. They use
  Node's built-in test runner and launch the shipped entry point in a separate
  Node process, without Kibana's Jest transforms or dependency bootstrap.

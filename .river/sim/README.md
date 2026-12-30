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
`state.json` describes the running processes, `progress.json` records baseline
heartbeats for restarts, and `control/` holds pending triggers. Chaos keeps
its config and state under `.river/sim/state/chaos/`. Keep the progress files
to avoid repeating the initial backfill. A heartbeat older than 30 seconds
is reported as stopped. During image preparation, the runners serve their
readiness ports without running generators or writing state.

## Limits

- Recipe arguments beginning with `--clean` are rejected because synthtrace
  cleanup deletes data streams shared with seeded data and other generators.
- DataForge uses `--lookback` and synthtrace live mode uses `--from` to cover
  downtime, with a six-hour cap. Both use the last process heartbeat rounded
  to a minute. A heartbeat is an estimate of indexing progress, so boundary
  buckets can overlap or be incomplete on restart.
- If fresh fake-stack data is unavailable after 15 minutes, SLO setup reports
  failure. Restart the service to retry setup.
- Run the native ESM tests with `node --test '.river/sim/*.test.mjs'`. They use
  Node's built-in test runner and launch the shipped entry point in a separate
  Node process, without Kibana's Jest transforms or dependency bootstrap.

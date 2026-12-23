# @kbn/streams-recordings

Record a real local Streams stack once. Replay it in tests, with no stack.

A test that calls the real stats route needs two things from the stack. It needs a stored unit, and it needs the metrics that the unit's collector wrote. A test cluster has neither. This package holds recordings of both, and the helpers that put them back in a test cluster. `streams_dev record` (in `@kbn/streams-dev-cli`) makes the recordings.

This is a `test-helper` package. Tests and tooling can import it. Production code cannot.

## What a recording holds

A recording is a folder in `recordings/<name>/`.

| File                                | What it is                                                                                                                                                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `distributor.json`                  | What streams-config-distributor answered when Kibana validated and published the unit.                                                                                                                                                  |
| `unit.json`                         | The unit that the recording replays.                                                                                                                                                                                                    |
| `metrics/data.json.gz`              | The documents of `metrics-streams.otel-default` in `es_archiver` format.                                                                                                                                                                |
| `metrics/mappings.json`             | The mappings of that stream when it was recorded.                                                                                                                                                                                       |
| `expected_stats.json`               | The answer of the real stats route for the same metrics, for a request with no options.                                                                                                                                                 |
| `expected_stats_with_includes.json` | The answer for the same window to a request that names every component and sets every `include` option (the delivery series of destinations and the requests series of sources). `componentsWithAllIncludes(unit)` builds that request. |
| `manifest.json`                     | One sentence that says what state the recording holds, how the run was set up, and where each part came from.                                                                                                                           |

## The recordings

Name a recording for the state it holds. One state, one recording, one Jest integration test file.

| Recording                               | State                                                                                          | The traffic                                                                           |
| --------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `all_components_successful_traffic`     | Every request succeeds, so every failure rate is 0.                                            | Valid traffic only.                                                                   |
| `source_rejecting_malformed_requests`   | The source answers HTTP 400 to about a quarter of the requests. The destinations stay healthy. | Valid traffic mixed with bodies that are not valid OTLP JSON.                         |
| `destinations_rejecting_authentication` | Both destinations deliver, then every item is rejected with 401.                               | Valid traffic, then the shared destination API key is invalidated, then more traffic. |

## How replay works

1. The test starts a mock distributor. It serves `distributor.json` and nothing else.
2. The test rebases the metrics. One shift moves the newest document to just before now, and a run-unique unit id replaces the recorded one.
3. The test saves the unit through the real `PUT /internal/streams/unit/{id}` route. Kibana validates and publishes it against the mock.
4. The test calls the real `_stats` route and compares the answer with `expected_stats.json`.

The mock is strict. A request with no recorded answer fails with a message that names the request key. It never answers with a made-up success.

## Where the code is

Everything is exported from the package entry, `@kbn/streams-recordings`.

| Path                                                  | Role                                                                                                 |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `src/distributor/recording.ts`                        | The recording format and the request matching. It has no I/O.                                        |
| `src/distributor/replay_handlers.ts`                  | Answers requests from a recording.                                                                   |
| `src/distributor/distributor_mock.ts`                 | Starts and stops the mock on port 9100. It loads msw when it starts, so importing the package is cheap. |
| `src/distributor/load_recording.ts`                   | `RECORDINGS_DIR` and the loader of `distributor.json`.                                               |
| `src/metrics/rebase_recorded_metrics.ts`              | Shifts timestamps and stamps the unit id.                                                            |
| `src/metrics/read_archive.ts`, `load_recorded_metrics.ts` | Read an archive and load it into the data stream.                                                |
| `src/metrics/stats_paths.ts`                          | Flattens stats to one line per value, moves series buckets in time, and reads series for checks.     |
| `src/recordings.ts`                                   | Reads the files of a recording.                                                                      |
| `src/replay_metrics.ts`                               | One call that loads a recording's metrics into Elasticsearch and returns the unit id and the window. |
| `src/stats_requests.ts`                               | Builds the request that names every component and sets every `include` option.                       |
| `src/unit_secrets.ts`                                 | Dummy secret values for the credential names of a recorded unit.                                     |

The recorder is not here. The capture proxy, the archive writer and the `record` command are in `@kbn/streams-dev-cli`, which depends on this package. This package depends only on `@kbn/streams-schema`.

## Use a recording in a test

Every test type follows one pattern. The test loads a recording's metrics with `replayRecordedMetrics`, asks the real code for stats over the returned window, and compares the answer with `expectedStats`. It removes the metrics in `afterAll`.

```ts
import { flattenStats, replayRecordedMetrics } from '@kbn/streams-recordings';

const replayed = await replayRecordedMetrics({
  esClient,
  recording: 'all_components_successful_traffic',
});

const stats = await statsClient.getStats({
  unitId: replayed.unitId,
  unit: replayed.unit,
  request: { filter: { time_range: replayed.window } },
});

expect(flattenStats(stats.components)).toStrictEqual(
  flattenStats(replayed.expectedStats.components)
);
// afterAll:
await replayed.remove();
```

`expectedStatsWithIncludes` holds the second answer, with its series moved the same way. Send `{ filter, components: componentsWithAllIncludes(replayed.unit) }` to get the matching request. `expectedStats` includes the series. Replay rounds its time shift to the bucket width of the recorded series, so every document lands in the bucket where it was recorded, and `expectedStats` has its bucket starts moved by the same shift. Series compare bucket by bucket. Pass `exactShift: true` to put the newest document exactly on the anchor. The series buckets then differ from the recording, so only totals and rules apply.

### What a failure looks like

`flattenStats` writes one entry per value, so a failed comparison lists only the paths that differ:

```
- "destinations.es-dev.latency.average.value": 0.1754090732195122
+ "destinations.es-dev.latency.average.value": null
- "destinations.es-prod.events.incoming.series.points.3.value": 150
+ "destinations.es-prod.events.incoming.series.points.3.value": 140
```

A recording holds what the real stack answered when it was recorded. A difference means one of two things. The stats code changed behaviour, or the recording is stale. If the change is wanted, record again (`record --force`), so the new answer still comes from the real stack and not from the code under test.

### Three ways to check, from weakest to strongest

1. **Against the recorded stats.** This catches regressions. It cannot tell if the recorded answer is right.
2. **Against numbers checked by hand.** A person sums the raw documents once, and the test holds the result as static values. Each state has its own numbers. See `VERIFIED` in `x-pack/platform/plugins/shared/streams/server/integration_tests/unit_destinations_rejecting_authentication.test.ts`. The numbers must come from the raw documents and never from the stats code. For a failure state, check that delivered plus failed items equal the incoming total.
3. **Against rules that hold for any recording.** A destination that received items has a positive latency. Percentages stay between 0 and 100. The buckets of a series add up to its total. These need no recorded number, so they apply to every new recording.

A test that stores the unit through Kibana also starts the mock with `await startDistributorMock({ recording: loadDistributorRecording('all_components_successful_traffic') })` and sends `{ unit, secrets: dummySecretsFor(unit) }`. Name the recording once, in a constant, so a new recording is one change.

### Jest unit tests

These cover the helpers. They need no stack.

```sh
node scripts/jest x-pack/platform/packages/private/kbn-streams-recordings
```

### Jest integration test

This runs the real `UnitStatsClient` against a real Elasticsearch that the test starts. It needs no Kibana and no Docker. Each state has one test file, named for the state: `unit_all_components_successful_traffic.test.ts`, `unit_source_rejecting_malformed_requests.test.ts` and `unit_destinations_rejecting_authentication.test.ts`. Each file checks its recording three ways (see above). The shared step and the rules for any recording are in `server/integration_tests/replay_unit_stats.ts` of the streams plugin.

To add a state:

1. Record it.
2. Copy the test file of the closest state.
3. Replace the recording name and the hand-verified numbers.

```sh
node scripts/jest_integration --config x-pack/platform/plugins/shared/streams/jest.integration.config.js
```

### Scout

For Scout tests we leverage being able to load the UI with this data and unit state and test expected behaviors there.

The node stats specs are in `streams_app/test/scout_streams_v2/ui/tests/`, one file per state:

- `canvas_node_stats_successful_traffic.spec.ts` checks the rate, the latency and the missing failure badge.
- `canvas_node_stats_destination_failures.spec.ts` checks the failure badge, and the failure cause and delivery chart in the flyout.
- `canvas_node_stats_source_failures.spec.ts` checks the failed requests in the source flyout.

The helper `ui/fixtures/unit_traffic.ts` starts the mock distributor, loads the recorded metrics and stores the recorded unit through the real route. The `streams_v2` Scout config set gives Kibana the mock distributor URL, the mock encryption key and the canvas flag. To run the specs:

```sh
node scripts/scout run-tests --arch serverless --domain observability_complete --testFiles <spec path>
```

A Scout run stops local dev Elasticsearch containers with the same names as FTR.

### FTR test

FTR tests are organized by endpoint. `apis/streams/unit_stats.ts` tests `POST /internal/streams/unit/{id}/_stats`, and a later `unit_health.ts` would test `_health` with the same setup. The recording is setup. `helpers/replayed_unit.ts` stores the recorded unit through the real `PUT` route and a mock distributor, and loads the metrics. It asserts nothing. The config `oblt.streams_unit.feature_flag.serverless.config.ts` sets the distributor URL and the mock encryption key, and it is registered in `.buildkite/ftr-manifests/ftr_base_serverless_configs.yml`.

The tests check what only real data shows, through the whole route:

- The answer equals the one the real stack gave, for a request with no options and for one with every `include` option.
- A narrower window counts fewer items, and a window before the recording reports no data.

The status codes and the privileges have their own tests, and the per-state numbers stay in the Jest integration tests. An FTR serverless run stops local dev Elasticsearch containers, like Scout.

```sh
node scripts/functional_tests \
  --config x-pack/platform/test/api_integration_deployment_agnostic/configs/serverless/oblt.streams_unit.feature_flag.serverless.config.ts
```

## Record a new one

Use `streams_dev record`. It needs the local stack from the README of `@kbn/streams-dev-cli`.

1. Point Kibana at the capture proxy that `record` starts on port 18444, and restart Kibana. Either set `xpack.streams.distributor.url: "http://localhost:18444"` in `config/kibana.dev.yml` (`status` shows a warning while the file holds the proxy URL), or start Kibana with `--xpack.streams.distributor.url=http://localhost:18444`.
2. Run `record`. It takes the flags of `publish` and `traffic`:

   ```sh
   node x-pack/scripts/streams_dev record all_components_successful_traffic \
     --duration 150 --error-rate 0 --failure-store-rate 0 --seed 1 \
     --description "Every request succeeds, so every failure rate is 0."
   ```

3. Set the distributor URL back to `https://localhost:18443`, and restart Kibana.
4. Read the recording by hand for credentials before you commit it.

`record` does these steps:

- It checks that `kibana.dev.yml` sets the client certificate, which the proxy presents to the distributor.
- It starts the capture proxy, and has Kibana validate the unit. Validation calls the distributor and stores nothing. If the proxy did not see that call, Kibana does not reach it, and `record` stops before it publishes anything. This works however the URL was set.
- It publishes the unit and sends traffic, as `up` does.
- The run ends after `--duration`. Without `--duration`, it ends when you press Enter, or when something calls `POST http://localhost:18444/_record/stop`. Ctrl-C stops it and writes nothing.
- It waits for the last metrics to reach Elasticsearch (`--flush-seconds`, default 45).
- It writes `distributor.json`, and reads `unit.json` from the unit that the proxy saw.
- It writes `metrics/` for the unit in the run window, rounded to 10 seconds.
- It writes `expected_stats.json` and `expected_stats_with_includes.json` from the real stats route for the same window. It asks the route twice, once with no options and once with `componentsWithAllIncludes(unit)`.
- It writes `manifest.json` with the `--description` you give, a summary of the run, and each `--note` you add.
- It refuses to replace a recording unless you pass `--force`.

Kibana republishes every stored unit to the distributor every 30 minutes. The proxy keeps only the PUTs of the recorded unit, so those PUTs for other units never enter a recording.

Run `node x-pack/scripts/streams_dev record --help` to see every option.

### Record a failure state

Run `fault` from a second terminal while `record` runs, and write down what you did with `--note`.

- **Source rejects requests.** Add `--rejected-rate 0.25` to `record`. The ingest collector refuses that share of the requests with HTTP 401.
- **Destinations reject authentication.** Start `record` without `--duration`. After about a minute of healthy traffic, run `streams_dev fault revoke-destination-keys`. After a couple of minutes more, stop the recording. Run `streams_dev fault restore` afterwards, which publishes the unit again with new keys.
- **The unit is down.** Run `streams_dev fault stop-collector`, and `restore` afterwards.

Check that the failure appears in `expected_stats.json` before you keep the recording. Then sum the raw documents by hand for the test.

## Known limits

- A recorded unit keeps its credential names and never their values. The Scout config set `streams_v2` points Kibana at a mock encryption key, so a test stores the unit with dummy secret values. The mock distributor ignores the sealed credentials.
- The distributor writes the sealed credential into the compiled config it answers with. `record` replaces every `sealed: v1.…` value with `sealed: v1.REDACTED` before it writes `distributor.json`, and a test fails on any other sealed value. Replay never reads it. While `record` runs, sealed credentials cross the loopback interface in plain text, between Kibana and the proxy.
- A recording that publishes a new unit through the real distributor creates that unit there. Recording a save of an existing unit updates it.
- `es_archiver save` cannot read this data stream, because its template lists `metrics@custom`, which does not exist on serverless. `saveArchive` reads the documents itself.
- A capture holds at most 10000 documents.
- The `streams_v2` Scout config set runs Kibana with `--no-optimizer`, so Kibana serves pre-built bundles. The UI specs pass with it locally. CI behavior is not verified.
- The proxy filters the PUTs by unit id. A `validate` call has no unit id, so a validate for another unit during a run would still be captured.
- The stats have delivery and request series only when the request asks for them with the `include` options. A test sees when the failures started through those series.

## Names

A recording here is data captured from a stack. A scenario in `@kbn/streams-dev-cli` is the fictional application that `traffic` simulates. A recording needs a traffic generator, and that is `traffic`, which `record` runs.

# Recorded fixtures for Streams

Record a real local Streams stack once. Replay it in tests, with no stack.

A test that calls the real stats route needs two things from the stack. It needs a stored unit, and it needs the metrics that the unit's collector wrote. A test cluster has neither. These tools record both from a stack you run locally, and put them back in a test cluster.

## What a recording holds

A recording is a folder in `test/fixtures/recordings/<name>/`.

| File | What it is |
| --- | --- |
| `distributor.json` | What streams-config-distributor answered when Kibana validated and published the unit. |
| `unit.json` | The unit that the recording replays. |
| `metrics/data.json.gz` | The documents of `metrics-streams.otel-default` in `es_archiver` format. |
| `metrics/mappings.json` | The mappings of that stream when it was recorded. |
| `expected_stats.json` | The answer of the real stats route for the same metrics, without series. |
| `manifest.json` | Where each part came from. |

## How replay works

1. The test starts a mock distributor. It serves `distributor.json` and nothing else.
2. The test rebases the metrics. One shift moves the newest document to just before now, and a run-unique unit id replaces the recorded one.
3. The test saves the unit through the real `PUT /internal/streams/unit/{id}` route. Kibana validates and publishes it against the mock.
4. The test calls the real `_stats` route and compares the answer with `expected_stats.json`.

The mock is strict. A request with no recorded answer fails with a message that names the request key. It never answers with a made-up success.

## Where the code is

| Path | Role |
| --- | --- |
| `distributor/recording.ts` | The recording format and the request matching. It has no I/O. |
| `distributor/replay_handlers.ts` | Answers requests from a recording. |
| `distributor/distributor_mock.ts` | Starts and stops the mock on port 9100. |
| `distributor/recording_proxy.ts` | Records the real distributor. |
| `metrics/rebase_recorded_metrics.ts` | Shifts timestamps and stamps the unit id. |
| `metrics/read_archive.ts`, `load_recorded_metrics.ts` | Read an archive and load it into the data stream. |
| `metrics/save_archive.ts` | Writes an archive from a running stack. |
| `recordings.ts` | Reads the files of a recording. |
| `cli/` | The `streams_fixtures` command. |

## Run the tests

```sh
node scripts/jest x-pack/platform/plugins/shared/streams/test/fixtures_support

node scripts/scout run-tests --arch serverless --domain observability_complete \
  --config x-pack/platform/plugins/shared/streams/test/scout_streams_v2/api/playwright.config.ts
```

## Record a new one

You need the local stack from `dev/full_dev_flow/README.md`.

1. Start the proxy with `node scripts/streams_fixtures.js proxy`.
2. Set `xpack.streams.distributor.url: http://localhost:18444` in `config/kibana.dev.yml`, and restart Kibana.
3. Run `record` with a command that publishes the unit and sends traffic.
4. Read the recording by hand for credentials before you commit it.

```sh
node scripts/streams_fixtures.js record demo_run \
  --run "<publish the unit> && <send traffic and exit>"
```

The `--run` command is yours. It can be `streams_full_dev.sh traffic --count 30`, or a publish and traffic command from the Streams dev CLI. It must publish the unit through Kibana, so the proxy sees the save. It must also exit when the traffic ends.

`record` does these steps:
- It starts capture on the proxy, and runs your command.
- It waits for the last metrics to reach Elasticsearch (`--flush-seconds`, default 45).
- It stops capture and writes `distributor.json`. It reads `unit.json` from the unit that the proxy saw.
- It writes `metrics/` for the unit (`--unit-id`, default `default`) in the run window, rounded to 10 seconds.
- It writes `expected_stats.json` from the real stats route for the same window.
- It refuses to replace a recording unless you pass `--force`.

Run `node scripts/streams_fixtures.js` to see every option.

## Known limits

- A recorded unit keeps its credential names and never their values. The Scout config set `streams_v2` points Kibana at a mock encryption key, so a test stores the unit with dummy secret values. The mock distributor ignores the sealed credentials.
- A recording that publishes a new unit through the real distributor creates that unit there. Recording a save of an existing unit updates it.
- `es_archiver save` cannot read this data stream, because its template lists `metrics@custom`, which does not exist on serverless. `saveArchive` reads the documents itself.
- A capture holds at most 10000 documents.
- Only API specs use the `streams_v2` Scout config set, and it runs Kibana without the UI optimizer.

## Names

A recording here is data captured from a stack. A scenario in the local Streams CLI work is a generator of traffic. A recording needs a traffic generator, and today that is `streams_full_dev.sh traffic`.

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
| `metrics/rebase_corpus.ts` | Shifts timestamps and stamps the unit id. |
| `metrics/read_archive.ts`, `load_corpus.ts` | Read an archive and load it into the data stream. |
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
3. Start capture with `curl -X POST http://localhost:18444/_record/start`.
4. Save the unit, then send traffic. For example, run `streams_full_dev.sh seed` and then `streams_full_dev.sh traffic`.
5. Stop capture with `curl -X POST http://localhost:18444/_record/stop`, and save the answer as `distributor.json`.
6. Capture the metrics with `saveArchive` for a fixed window of the unit, and save the stats route's answer for the same window as `expected_stats.json`.
7. Read the recording by hand for credentials before you commit it.

Steps 5 and 6 are manual today. A `record` command is the next step.

## Known limits

- The recorded unit has no secrets. A Scout stack has no encryption key and no distributor client certificate, so it cannot store a unit with secrets. `unit.json` is the default unit without its two `api_key` entries. The component ids, and so the stats, are the same.
- The `PUT` answer is the answer of a real save of the default unit. Publishing the secret-less unit would create a second unit on the real distributor.
- `es_archiver save` cannot read this data stream, because its template lists `metrics@custom`, which does not exist on serverless. `saveArchive` reads the documents itself.
- A capture holds at most 10000 documents.
- Only API specs use the `streams_v2` Scout config set, and it runs Kibana without the UI optimizer.

## Names

A recording here is data captured from a stack. A scenario in the local Streams CLI work is a generator of traffic. A recording needs a traffic generator, and today that is `streams_full_dev.sh traffic`.

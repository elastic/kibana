# @kbn/streams-dev-cli

A local development environment for the Streams UI that runs on the real backend
services: [streams-config-distributor](https://github.com/elastic/streams-config-distributor),
[streams-controller](https://github.com/elastic/streams-controller) and
[hosted-otel-collector](https://github.com/elastic/hosted-otel-collector).

```sh
node x-pack/scripts/streams_dev <command> [options]
```

Nothing is mocked and nothing takes a shortcut. A unit is published through Kibana, compiled
by the distributor, deployed by the controller, and fed through the ingest collector over
OTLP, the bulk API or Prometheus remote write, with the same authentication, routing and
metrics as on ECP. What differs from
ECP is listed under [What is local](#what-is-local).

## The path data takes

```
streams_dev traffic                    OTLP/HTTP, _bulk or Prometheus remote write,
        │                              "Authorization: ApiKey <source key>"
        │
        ▼
ingest collector  (localhost:14318)    validates the source against the distributor,
        │                              authorizes the key against Elasticsearch
        ▼
WarpStream (Kafka)                     mi.raw.<logs|metrics|traces>.<project>.<unit>
        │
        ▼
unit collector  (streams-default)      the unit Kibana published: routes, processors
        │
        ▼
Elasticsearch                          the destinations' data streams, and their failure stores

ingest collector + unit collector ──▶ Kafka motel.events.metrics.<project>
        ──▶ index collector ──▶ metrics-streams.otel-default   (the statistics on the map)
```

## Quick start

You need the three backend repositories next to the Kibana checkout (or see
[Configuration](#configuration)), Docker Desktop with at least 16 GB of memory, and:

```sh
brew install kind tilt kubectl helm
docker login docker.elastic.co
```

Start four long-running processes, each in its own terminal:

```sh
# 1. The kind cluster (once), then the distributor. Port 18443 is required: local
#    serverless Elasticsearch takes the distributor's default port.
cd ../streams-controller && make kind
cd ../streams-config-distributor && tilt up --context kind-streams -- --port 18443

# 2. The controller, with WarpStream.
cd ../streams-controller && tilt up --context kind-streams --port 10351

# 3. Elasticsearch.
pnpm es serverless --projectType=observability

# 4. Kibana.
pnpm serverless-oblt
```

Then, from the Kibana checkout:

```sh
node x-pack/scripts/streams_dev status     # what is running, what is missing, how to fix it
node x-pack/scripts/streams_dev setup      # add what the cluster lacks (see below)
```

`setup` ends by printing the settings `config/kibana.dev.yml` needs. Add them and restart
Kibana; the CLI never edits that file. Then:

```sh
node x-pack/scripts/streams_dev up         # setup + publish a unit + keep traffic flowing
```

Open the map at http://localhost:5601/app/streams/v2/unit/default/map and log in as
`elastic_serverless` / `changeme`.

## Commands

| Command | What it does |
| --- | --- |
| `status` | Checks every part of the deployment and prints the fix for whatever is missing. `--verbose` adds where each part runs: URLs, ports, namespaces, paths. |
| `setup` | Adds to the cluster what the backend services expect from the platform. Safe to re-run; it only changes what differs. |
| `templates` | Lists the unit templates, the traffic scenarios and the example fields files. |
| `publish` | Publishes a unit through Kibana and waits until the controller has deployed it. |
| `traffic` | Runs a simulated application and sends its logs, metrics, traces and documents to the unit's sources until stopped. |
| `up` | `setup`, `publish` and `traffic` in one go. Takes the flags of all three. |
| `record` | Records a run (the metrics, the distributor exchanges and the stats) for tests to replay with no stack. See [Recording fixtures for tests](#recording-fixtures-for-tests). |
| `fault` | Breaks or repairs one part of the deployment while traffic flows: `revoke-destination-keys`, `stop-collector` or `restore`. See [Faults](#faults). |
| `reset` | Back to an empty map: clears the unit, revokes its keys, deletes the data streams of the unit that is published now (those of units published before it stay). `--platform` also removes what `setup` added. |

`node x-pack/scripts/streams_dev <command> --help` lists every flag.

### Publishing a unit

```sh
node x-pack/scripts/streams_dev publish                              # the default template
node x-pack/scripts/streams_dev publish --template processing_chain
node x-pack/scripts/streams_dev publish --config ./my_unit.yaml
```

Publishing sends the same `PUT /internal/streams/unit/default` the map's Save button
sends, so the unit shows up in the map and can be edited there.

The templates live in [`assets/units`](./assets/units) and are plain unit files:

| Template | Scenario |
| --- | --- |
| `single_destination` | One OTLP source written unchanged to one data stream. |
| `environment_routing` (default) | Production and staging routed to their own data streams; staging drops debug logs. |
| `processing_chain` | Filter, add fields, delete fields and transform in a row. |
| `error_fan_out` | Two sources into two destinations: everything to one, errors copied to a second. |
| `remote_elasticsearch` | This project plus a second Elasticsearch cluster. |
| `s3_archive` | This project plus an archive in an S3 bucket. |
| `all_signals` | One OTLP source for logs, metrics and traces, each written to its own data stream. |
| `prometheus_metrics` | A Prometheus remote write source into a metrics data stream. |
| `managed_bulk` | A bulk source for documents, routed by outcome into two data streams. |
| `all_sources` | All three source types and all four signals in one unit. |
| `field_routing` | Routes on custom fields from `traffic --fields`: VIP and audit records get their own data streams. |

A file passed with `--config` is YAML or JSON, either a bare unit or the `{ "unit": … }`
envelope of the Kibana API. `${env:NAME}` inside any string is replaced from the
environment, and publishing fails by naming the variables that are not set.

### Credentials

A unit refers to credentials by name (`value: { credential: <name> }`), and the plaintext
is sent alongside it for Kibana to seal with the project's encryption key.

- **This project's Elasticsearch.** Nothing is sent. Kibana mints the key when it saves the
  unit, scoped to exactly the indices the destination writes to, as it does when you save
  the map. No superuser key is involved. A destination that is published again with the
  same targets keeps its key; Kibana revokes the key of a destination a publish removes.
- **Anything else** comes from the environment, because only you have it:

  | Destination | Field | Variable |
  | --- | --- | --- |
  | `s3` | `access_key_id` | `AWS_ACCESS_KEY_ID` |
  | `s3` | `secret_access_key` | `AWS_SECRET_ACCESS_KEY` |
  | `remote_elasticsearch` | `api_key` | `STREAMS_REMOTE_ES_API_KEY` |
  | any | any | `STREAMS_CREDENTIAL_<NAME>`, the credential name in upper case with `_` for other characters |

  The remote templates also read `STREAMS_REMOTE_ES_ENDPOINT`, `STREAMS_S3_BUCKET` and
  `AWS_REGION`.

The encryption key is the one in the cluster's `streams-encryption-key` Secret, which the
unit collectors mount. `setup` copies it to `data/streams_dev/encryption_key` for
`xpack.streams.encryptionKey.path`, and never writes to the Secret.

### Traffic

```sh
node x-pack/scripts/streams_dev traffic                       # until Ctrl-C
node x-pack/scripts/streams_dev traffic --rate 20 --error-rate 0.3
node x-pack/scripts/streams_dev traffic --once
```

`traffic` runs a fictional application and sends everything it produces, each kind of data
to the sources that declare it. The application runs twice, as `production` and as a
quieter `staging`.

| Source type | Signal | What is sent | Counted in the summary as |
| --- | --- | --- | --- |
| `otlp` | logs | What the services log while they answer a request, in the format of their language: pino JSON for Node.js, logfmt for Go, the Spring Boot pattern with stack traces for Java, `logging` lines with tracebacks for Python. Each record names the span it was logged in. Between requests the runtimes add their own chatter (health checks, garbage collection, pool statistics), much of it at debug level. Exported as an OpenTelemetry SDK does: resource attributes for the service, pod and node, a severity, the line as the body and its structured fields as attributes. | log records |
| `otlp` | traces | One trace per user request, walked through the service graph: HTTP and gRPC client and server spans, Kafka producer and consumer spans, database calls, with semantic-convention attributes. | spans |
| `otlp` | metrics | What an SDK's metric reader exports each interval: delta histograms of request durations (`http.server.request.duration`, `rpc.server.duration`, `db.client.operation.duration`, …) and process CPU and memory gauges. | metric data points |
| `prometheus_remote_write` | metrics | What a Prometheus server forwards after scraping the same services: cumulative `_bucket`, `_count` and `_sum` series, `up`, and process gauges, as snappy-framed protobuf. | metric data points (samples) |
| `async_bulk` | docs | The business record of a finished request (an order, a claim) as an application writes it with the bulk API: `create` actions with flat, dotted fields such as `event.outcome` and `order.status`. | documents |

Logs, traces, metrics and documents describe the same simulated requests, so a failed
checkout is an error span, a 500 in the duration histogram, an order with
`event.outcome: failure`, and error records in every service on the way back to the user,
each carrying the trace id and the id of its span. The service where it went wrong logs the
exception with its stack trace; its callers log that the call failed.

The backend's other source types (`bulk`, `es_otlp`, `es_prometheus_remote_write`,
`syslog`, `esql_query`) have no ingest endpoint yet, and `profiles` has no generator here,
so sources of those kinds are skipped.

Where data lands is the unit's decision. A destination's `index` can be set per signal
(see `all_signals.yaml`); Prometheus metrics written to `metrics-<dataset>.otel-<namespace>`
arrive in `metrics-<dataset>.prometheus-<namespace>`.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--scenario` | `ecommerce` | The application: `ecommerce` (six services, four runtimes) or `claims`. `none` generates only what `--fields` describes. |
| `--fields` | | A file of custom fields and cases to merge into the scenario's data, or to generate on their own. See [Custom fields](#custom-fields). |
| `--field` | | A `name=value` constant to put on everything sent. Repeat for several. |
| `--rate` | 5 | Simulated user requests per interval. Each one is a trace through several services, which log and measure it. |
| `--interval` | 5 | Seconds between intervals. |
| `--error-rate` | 0.05 | Share of requests that fail inside the application. A request that reaches the scenario's faulty service (`payment` in `ecommerce`, `fraud-check` in `claims`) fails there; any other fails in the last service it calls. The error cascades to the callers. |
| `--failure-store-rate` | 0.02 | Share of log records and documents Elasticsearch cannot index. They pass through the whole pipeline and land in the destination's failure store. |
| `--rejected-rate` | 0 | Share of requests to sources sent with an unknown API key. The ingest collector refuses them with 401, which shows as source failures. |
| `--batch-size` | 200 | Most log records, spans or documents per request. |
| `--duration` | | Stop after this many seconds. |
| `--once` | | Send one interval and stop. |
| `--seed` | | Makes the generated telemetry repeatable. |
| `--source` | every source of the unit | Source to send to. Repeat for several. |
| `--signal` | every signal a source declares | `logs`, `metrics`, `traces` or `docs`. Repeat for several. |

With several sources for the same kind of data, the application's entry service ships to
the first and the services behind it share the rest. Several bulk sources take turns.

Collectors report metrics every 10 to 30 seconds and only while records flow, so the
statistics on the map follow the traffic with a short delay and stop when it stops.

`traffic` can be left running while you `publish`, `reset` or `setup` in another terminal.
It mints a new key when Kibana revokes one, restarts the port-forward when the ingest
collector's pod is replaced, and reports what a source refuses or leaves unanswered in its
summary rather than stopping. It reads the unit's sources once, when it starts: after
publishing a unit with different sources, restart it.

### Faults

`traffic` makes application errors, and `--rejected-rate` makes source failures. `fault`
breaks what the map's statistics measure on the destination side. Run it from a second
terminal while `traffic` runs:

```sh
node x-pack/scripts/streams_dev fault revoke-destination-keys                       # every local Elasticsearch destination
node x-pack/scripts/streams_dev fault revoke-destination-keys --destination es-staging
node x-pack/scripts/streams_dev fault stop-collector
node x-pack/scripts/streams_dev fault restore
```

| Fault | What happens |
| --- | --- |
| `revoke-destination-keys` | The `streams-destination-<id>` keys that Kibana minted are invalidated in Elasticsearch. The destinations then reject every write with 401, and the map shows the failures. |
| `stop-collector` | The controller and the unit's collector Deployment are scaled to none. The controller goes first, because it owns the collector and would start it again. The collector's heartbeat stops, so the unit shows as down after a few minutes. While the controller is stopped, nothing you publish is deployed. |
| `restore` | Starts the controller and the collector if they are stopped, clears the unit in Kibana and publishes it again. Kibana mints a key only for a destination that has none stored, so publishing alone keeps the revoked keys. |

`restore` also resets the layout the map saved for the unit. Before it clears anything, it has
Kibana validate the unit. If Kibana is down, cannot reach the distributor (for example while
`xpack.streams.distributor.url` still names the recording proxy), or the unit is not valid,
`restore` stops and changes nothing. If the publish still fails after the unit was cleared, the
error says so, and `publish` puts the unit back.

### Recording fixtures for tests

`record` captures a run so that Jest and Scout tests can replay it with no stack. The
recordings and the helpers that replay them are in
[`@kbn/streams-recordings`](../kbn-streams-recordings/README.md), which has the file format
and the test patterns.

```sh
node x-pack/scripts/streams_dev record all_components_successful_traffic \
  --duration 150 --error-rate 0 --failure-store-rate 0 --seed 1 \
  --description "Every request succeeds, so every failure rate is 0."
```

`record` takes the flags of `publish` and `traffic`, and does what `up` does after `setup`. It
also runs a capture proxy in front of the distributor, and writes the recording in
`x-pack/platform/packages/private/kbn-streams-recordings/recordings/<name>`.

Kibana must send its distributor calls to the proxy, which listens on port 18444. Set
`xpack.streams.distributor.url: "http://localhost:18444"` in `config/kibana.dev.yml`, or start
Kibana with `--xpack.streams.distributor.url=http://localhost:18444`, and restart it. Set it
back to `https://localhost:18443` when you are done. While the file holds the proxy URL,
`status` shows a warning.

Before it publishes anything, `record` has Kibana validate the unit, which calls the
distributor and stores nothing. If the proxy did not see that call, `record` stops and says
how to point Kibana at it.

| Flag | Meaning |
| --- | --- |
| `--duration` | Stop after this many seconds. Without it, `record` runs until you press Enter, or until something calls `POST http://localhost:18444/_record/stop`. Ctrl-C stops it and writes nothing. |
| `--description` | One sentence for the manifest that says what state the recording holds. |
| `--note` | What you did during the run, such as a fault and when. Repeat for several. |
| `--flush-seconds` | Wait after the run for the last metrics to reach Elasticsearch (default 45). |
| `--force` | Replace an existing recording. |

To record a failure state, break something while it runs. Add `--rejected-rate` for source
failures, or run `fault` from a second terminal for destination failures and a stopped
collector. `--once` and `--endpoint` do not apply, because a recording needs the managed
sources of the unit it publishes.

### Custom fields

To test a routing or processing condition you need data with known fields in known
proportions. A fields file describes them:

```sh
node x-pack/scripts/streams_dev traffic --fields ./my_fields.yaml
node x-pack/scripts/streams_dev traffic --field tenant=acme --field build=42   # constants only
```

```yaml
base: ecommerce            # the scenario to merge onto; `none` generates only this file
fields:
  - name: customer.tier
    values: [free, { value: pro, weight: 0.3 }]   # one of these; weights default to 1
  - name: customer.id
    type: string
    prefix: cus-
    cardinality: 500       # cus-000 to cus-499
  - name: client.ip
    type: ip
  - name: cart.items
    type: int
    min: 1
    max: 12
    presence: 0.8          # one item in five has no such field
  - name: cloud.region
    scope: resource        # drawn once per pod, reported with all of its signals
    values: [eu-west-1, us-east-1]
cases:
  - name: vip_declined
    weight: 0.05           # 5% of the items that match `when`
    when: { service.name: payment }
    set: { customer.tier: vip, payment.declined: true }
    level: error
    body: 'payment declined for {{customer.id}} from {{client.ip}}'
```

Two complete examples are in `assets/fields`: `routing_cases.yaml` merges onto a scenario,
`custom_schema.yaml` stands alone. The `field_routing` template routes on the cases of the
first:

```sh
node x-pack/scripts/streams_dev publish --template field_routing
node x-pack/scripts/streams_dev traffic --fields x-pack/platform/packages/private/kbn-streams-dev-cli/assets/fields/routing_cases.yaml
```

**Fields.** Each needs a `value` (a constant), `values` (one of a list) or a `type` to
generate:

| `type` | Generates | Options |
| --- | --- | --- |
| `string` | Random letters and digits, or one of a fixed population | `length`, `prefix`, `cardinality` (`prefix: user-`, `cardinality: 500` gives `user-000` to `user-499`) |
| `int`, `double` | A number in a range | `min`, `max` |
| `bool` | `true` or `false` | |
| `ip` | An IPv4 address | |
| `uuid` | A version 4 UUID | |
| `timestamp` | The time of the item | `format`: `iso` (default), `epoch_millis`, `epoch_seconds` |
| `array` | A list | `of` (what it holds), `length` (default: one to three items) |
| `object` | A nested object | `fields` (its members) |

`presence` leaves the field out of a share of the items. `values` may mix types, such as
`[200, 503, 'n/a', null]`, to see what a processor makes of a number that is sometimes text
or missing. `type` describes what is sent, not how Elasticsearch maps it: an `ip` is sent as
a string, as an application would send it.

**Where a field ends up.** Fields travel the way an instrumented application would send
them, so a condition addresses them differently per source type:

| Sent as | Field in a condition | Field in Elasticsearch |
| --- | --- | --- |
| OTLP log record, span or data point | `attributes["customer.tier"]` | `attributes.customer.tier` |
| the same, with `scope: resource` | `resource.attributes["cloud.region"]` | `resource.attributes.cloud.region` |
| bulk document (either scope) | `body["customer.tier"]` | `customer.tier` |
| Prometheus sample | | `labels.customer_tier` |

A field replaces one of the same name that the scenario already sets.

By signal:

- **Logs** get every field on each record, with the values of the request the record was
  logged for, so a trace's log records and spans agree. A case can also set the message
  (`body`) and the `level`. Runtime chatter, which belongs to no request, draws its own.
- **Traces** get one set of values per trace, on every span, as if the entry service had
  put them in baggage.
- **Documents** get the values of the trace they record.
- **Metrics** get only fields with few values (`value`, `values` or `bool`) as dimensions
  of the duration histograms, because a generated address or id would start a new time
  series with every data point. `signals: [logs, traces]` on a field overrides which
  signals carry it, in either direction. Resource fields go with every signal.

**Cases** are named slices of the traffic with fixed content. `weight` is the share of the
items matching `when` that become the case; the weights of all cases add up to at most 1.
`when` tests fields by name, from the item's own attributes, its resource and the fields of
this file; a list matches any of its values. Spans can also be matched on `span.name` and
`span.kind`, log records on `log.level`. The summary counts what was accepted per case,
leaving out records bound for the failure store, so the numbers can be compared with what
a route delivered:

```
shop-telemetry log records: 574 accepted (200)
shop-telemetry log records by case: vip_declined 4, audit 52
```

`body` (on the file or on a case) is the log message, with `{{field.name}}` placeholders
for any field `when` could test. Give it a fixed layout to test a grok or dissect
processor.

**Standalone.** With `base: none`, nothing comes from a scenario. One service handles
`--rate` events per interval, and for each event writes a log record, ends a span, records
its duration in a histogram and indexes a document, all carrying the event's fields and
the same trace id. Beyond the fields of the file they carry only what identifies the
service. `service` names it:

```yaml
base: none
service:
  name: auth-gateway                # default custom-app
  version: 2.4.1
  operation: authenticate           # the span name
  index: logs-auth.events-default   # what bulk actions name; the unit decides the real index
body: '{{client.ip}} - {{user.name}} "POST /login" {{http.response.status_code}}'
```

Without a `body`, the message is the fields as `key=value` pairs. An event whose level is
`error` or `fatal` is a failed span. `--scenario` on the command line wins over `base`, so
a file can be tried on another scenario.

### Feeding a source you created in the UI

Add a source in the map, connect it to a destination and save. Open the source's flyout,
copy its endpoint and generate an API key, then:

```sh
node x-pack/scripts/streams_dev traffic \
  --endpoint http://localhost:14318/sources/otlp/<source id> \
  --api-key <the generated key>
```

Any endpoint the flyout shows works. An OTLP base URL sends logs, metrics and traces, and
one signal's URL (`…/v1/traces`) only that signal; a bulk URL
(`…/sources/elasticsearch/<source id>/_bulk`) sends documents; a remote write URL
(`…/sources/prometheus-remote-write/<source id>/api/v1/write`) sends metrics.
`STREAMS_SOURCE_API_KEY` works in place of `--api-key`. All the traffic flags apply.
Without `--endpoint`, `traffic` discovers the sources of whatever unit is published,
including one saved from the map, and has Kibana mint a key for each.

## Configuration

Every setting is a flag, an environment variable, or a default, in that order.

| Flag | Variable | Default |
| --- | --- | --- |
| `--controller-repo` | `STREAMS_CONTROLLER_REPO` | `../streams-controller` |
| `--distributor-repo` | `STREAMS_CONFIG_DISTRIBUTOR_REPO` | `../streams-config-distributor` |
| `--collector-repo` | `STREAMS_HOSTED_OTEL_COLLECTOR_REPO` | `../hosted-otel-collector` |
| `--kube-context` | `STREAMS_KUBE_CONTEXT` | `kind-streams` |
| `--state-dir` | `STREAMS_DEV_STATE_DIR` | `data/streams_dev` |
| `--ingest-port` | `STREAMS_INGEST_PORT` | `14318` |
| `--es-url` | `ELASTICSEARCH_URL` | `https://localhost:9200` |
| `--kibana-url` | `KIBANA_URL` | `http://localhost:5601` |
| `--username`, `--password` | `STREAMS_DEV_USERNAME`, `STREAMS_DEV_PASSWORD` | `elastic_serverless`, `changeme` |
| `--target-id` | `STREAMS_TARGET_ID` | read from the client certificate the distributor issues for Kibana |
| `--collector-image-tag` | `STREAMS_COLLECTOR_IMAGE_TAG` | `git-<HEAD of the hosted-otel-collector checkout>` |

The state directory holds cached source API keys and the copy of the encryption key, readable by
you only. It is under `data/`, which git ignores.

## What is local

A kind cluster is not ECP. `setup` provides the pieces of the platform the backend
services expect, and these are all the places where the local deployment differs:

| On ECP | Locally | Why |
| --- | --- | --- |
| `<project>.es.svc` is a Service in front of the project's Elasticsearch | An nginx proxy under that name forwards to Elasticsearch on the host | Elasticsearch runs outside the cluster with a development certificate. The proxy lets collectors run their compiled configuration unchanged. |
| An ingress proxy terminates TLS, resolves the project from the hostname and sets `X-Elastic-Project-Id` | The ingest collector listens on plain HTTP behind a port-forward, and the client sets the header | kind has no ingress proxy. Everything after it (source validation, API key authorization, routing to Kafka) is the real chart. |
| The index collector authenticates to Elasticsearch with a platform JWT | It uses the development user | Local Elasticsearch cannot verify that JWT. Image, Kafka topic, encoding and exporter are the same. It is the one collector not deployed from its chart. |
| The controller's values come from the platform | Two values are set in `streams-controller/dev/values.yaml`: the Elasticsearch URL format and a Kafka ACL for the index collector | Tilt deploys the controller from that file. Do not commit the change; `reset --platform` undoes it. |
| Load shedding and operator telemetry use platform services | Off | Those services do not exist on kind. User-facing metrics do not depend on them. |
| Kibana mounts the encryption key Secret | `setup` copies the Secret to a directory | Kibana runs on the host. |
| A unit's Kafka topics are deleted only with the project | `reset` deletes them, with the ingest collector stopped for that moment | The one local project is reused. A running ingest collector asks the broker for the topics it wrote to, which brings them back right after the controller deleted them, and the next unit's collector cannot read such leftovers. |

The ingest collector's chart is rendered from the hosted-otel-collector checkout at the
commit of the image it runs, with the overrides documented in
[`assets/helm/ingest_values.yaml`](./assets/helm/ingest_values.yaml), so its configuration
always matches its binary.

`setup` also deletes StreamUnits in the project's namespace that the distributor did not
write, such as the sample the controller's Tilt setup creates. The distributor refuses to
answer for a project while one exists, and the ingest collector then rejects every request.

## How the package is organised

```
index.ts                  the CLI entry point
src/cli/                  commands, their flags, and the tasks they run
src/config/               settings (flags, environment, defaults), fixed facts, kibana.dev.yml checks
src/lib/platform/         one module per piece `setup` provides, each with ensure/check/remove
src/lib/units/            templates, unit files, credentials, publishing
src/lib/traffic/          scenarios, the request simulation, what is sent where, fault injection
  simulation/             requests walked through the service graph, and what services log and measure
  fields/                 fields files: their format, value generators, cases, the standalone service
  otlp/ prometheus/ bulk/ the wire format of each source type
src/lib/recording/        the capture proxy, the archive writer and the `record` logic
src/lib/faults/           the faults of `fault`, with the Kubernetes and Elasticsearch calls injected
src/lib/status/           the checks behind `status`
src/lib/clients/          the Kibana routes and Elasticsearch calls the CLI makes
src/lib/kubernetes/       kubectl, manifest rendering, port-forwarding
assets/                   unit templates, example fields files, Kubernetes manifests, Helm values
```

To add a template, add a unit file to `assets/units` and an entry to
`src/lib/units/unit_templates.ts`. To add a scenario, add a service graph under
`src/lib/traffic/scenarios`.

```sh
node scripts/jest x-pack/platform/packages/private/kbn-streams-dev-cli
node scripts/type_check --project x-pack/platform/packages/private/kbn-streams-dev-cli/tsconfig.json
```

## Troubleshooting

Start with `node x-pack/scripts/streams_dev status --verbose`.

| Symptom | Cause and fix |
| --- | --- |
| `publish` fails with 404 | The unit APIs are off. Add the settings `status` prints to `config/kibana.dev.yml` and restart Kibana. |
| `publish` fails with 502 or 503 | Kibana cannot reach the distributor, or its client certificate was reissued. Check the distributor's Tilt and the `xpack.streams.distributor.ssl.*` paths. |
| Traffic gets 403 | The ingest collector does not know the source yet (it refreshes about every ten seconds), or the key belongs to another source. |
| Traffic gets 503 on every request | A StreamUnit in the project namespace was not written by the distributor. Run `setup`. |
| Traffic times out and the ingest collector logs `UNKNOWN_TOPIC_ID` | WarpStream restarted and lost its topics; it runs in memory and is the first pod to go when Docker is short of memory or the laptop slept. `status` reports it as "Collectors connected to the running Kafka broker". Run `setup`, which restarts the collectors that were connected before. |
| Sources accept data but nothing reaches Elasticsearch, and the unit collector logs `UNKNOWN_TOPIC_ID` | The in-memory broker lists a topic it cannot serve. This happens now and then after the broker restarts, and has been seen once after a teardown; and restarting the collector does not clear it. `status` reports it as "Unit collector reading its Kafka topics", and `setup` and `traffic` stop with the same message rather than send data that would be lost. Run `reset`, then `publish` again, so that the topics are recreated. |
| Traffic warns "The sources do not answer; reconnecting…" | The port-forward to the ingest collector died with its pod, which `setup` and `reset` replace. `traffic` starts a new one and carries on; nothing to do. |
| The map shows no statistics | Collectors only report while records flow. Run `traffic` and allow half a minute. |
| Records are accepted but never indexed, and the unit collector logs 401 | A destination's API key was invalidated outside Kibana's unit, so Kibana still stores the dead key. Run `fault restore`, or `reset` and then `publish`: every key is minted again. |
| `record` stops with "Kibana did not send its distributor validation through the recording proxy" | Kibana still sends its distributor calls elsewhere. Set `xpack.streams.distributor.url` to `http://localhost:18444` in `config/kibana.dev.yml`, or start Kibana with `--xpack.streams.distributor.url=http://localhost:18444`, and restart it. |
| `record` fails with `EADDRINUSE` on port 18444 | Another recording proxy is still running. Stop it. |
| The unit collector logs `x509` errors | It is not using the Elasticsearch proxy. Run `setup`, which redeploys the controller with the local URL format. |
| The ingest collector's image cannot be pulled | CI has not published an image for the checkout's HEAD. Pass `--collector-image-tag git-<a published commit>`. |
| `es serverless` cannot bind 8443 | The distributor must be started with `-- --port 18443`. |
| The kind API server times out | Docker Desktop is out of memory. Give it 16 GB. |
| Tilt reports `containerd image snapshotter is disabled` | Tilt is pointed at Docker Desktop's own Kubernetes. Pass `--context kind-streams`. |

## Teardown

```sh
node x-pack/scripts/streams_dev reset --platform
# Stop Elasticsearch, Kibana and both Tilts, then:
cd ../streams-config-distributor && tilt down --context kind-streams
cd ../streams-controller && tilt down --context kind-streams && make kind-delete
```

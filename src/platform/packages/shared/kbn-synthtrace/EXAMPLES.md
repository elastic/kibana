# Examples

This document contains all usage examples for `@kbn/synthtrace`. See the [README.md](./README.md) for general documentation.

## Table of Contents

- [Node.js Module Examples](#nodejs-module-examples)
- [CLI Examples](#cli-examples)
- [Scenario Examples](#scenario-examples)
  - [APM Scenarios](#apm-scenarios)
  - [Log Scenarios](#log-scenarios)
  - [Infrastructure Scenarios](#infrastructure-scenarios)
  - [Combined Scenarios](#combined-scenarios)
  - [Specialized Scenarios](#specialized-scenarios)
  - [Digital Experience Scenarios](#digital-experience-scenarios)
  - [Synthetics Scenarios](#synthetics-scenarios)
  - [SRE Incident Scenarios](#sre-incident-scenarios)
- [Advanced Usage Examples](#advanced-usage-examples)

## Node.js Module Examples

### Basic Example

```ts
import { service, timerange, toElasticsearchOutput } from '@kbn/synthtrace';

const instance = service({ name: 'synth-go', environment: 'production', agentName: 'go' }).instance(
  'instance-a'
);

const from = new Date('2021-01-01T12:00:00.000Z').getTime();
const to = new Date('2021-01-01T12:00:00.000Z').getTime();

const traceEvents = timerange(from, to)
  .interval('1m')
  .rate(10)
  .flatMap((timestamp) =>
    instance
      .transaction({ transactionName: 'GET /api/product/list' })
      .timestamp(timestamp)
      .duration(1000)
      .success()
      .children(
        instance
          .span('GET apm-*/_search', 'db', 'elasticsearch')
          .timestamp(timestamp + 50)
          .duration(900)
          .destination('elasticsearch')
          .success()
      )
      .serialize()
  );

const metricsets = timerange(from, to)
  .interval('30s')
  .rate(1)
  .flatMap((timestamp) =>
    instance
      .appMetrics({
        'system.memory.actual.free': 800,
        'system.memory.total': 1000,
        'system.cpu.total.norm.pct': 0.6,
        'system.process.cpu.total.norm.pct': 0.7,
      })
      .timestamp(timestamp)
      .serialize()
  );

const esEvents = toElasticsearchOutput(traceEvents.concat(metricsets));
```

### Generating Metricsets

`@kbn/synthtrace` can also automatically generate transaction metrics, span destination metrics and transaction breakdown metrics based on the generated trace events:

```ts
import {
  getTransactionMetrics,
  getSpanDestinationMetrics,
  getBreakdownMetrics,
} from '@kbn/synthtrace';

const esEvents = toElasticsearchOutput([
  ...traceEvents,
  ...getTransactionMetrics(traceEvents),
  ...getSpanDestinationMetrics(traceEvents),
  ...getBreakdownMetrics(traceEvents),
]);
```

## CLI Examples

### Basic Usage

For live data ingestion:

```sh
node scripts/synthtrace simple_trace --target=http://admin:changeme@localhost:9200 --live
```

For a fixed time window:

```sh
node scripts/synthtrace simple_trace --target=http://admin:changeme@localhost:9200 --from=now-24h --to=now
```

### Local Development

When running the CLI locally, you can simply use the following command to ingest data to a locally running Elasticsearch and Kibana instance:

```sh
node scripts/synthtrace simple_trace
```

_Assuming both Elasticsearch and Kibana are running on the default localhost ports with default credentials._

### When Kibana URL differs from Elasticsearch URL

If the Kibana URL differs from the Elasticsearch URL in protocol or hostname, you should explicitly pass the `--kibana` option to the CLI along with `--target`.

For example when running ES (with ssl) and Kibana (without ssl) locally in Serverless mode:

```sh
node scripts/synthtrace simple_trace --target=https://elastic_serverless:changeme@localhost:9200 --kibana=http://elastic_serverless:changeme@localhost:5601
```

### Using CLI for Elastic Cloud URLs

If you are ingesting data to Elastic Cloud, you can pass the `--target` option with the Elastic Cloud URL:

```sh
node scripts/synthtrace simple_trace --target=https://<username>:<password>@your-cloud-cluster.kb.us-west2.gcp.elastic-cloud.com/
```

### Using CLI with an API key

You can use a Kibana API key for authentication by passing the `--apiKey` option:

```sh
node scripts/synthtrace simple_trace --target=https://my-deployment.es.us-central1.gcp.elastic.cloud --apiKey="your-api-key"
```

## Scenario Examples

Synthtrace includes a wide variety of scenarios for generating different types of synthetic data. Each scenario is designed to test specific features or use cases in Kibana.

### APM Scenarios

#### `simple_trace`

Generates basic APM trace data with transactions and spans.

**Options:**

- `numServices` (number, default: 3): Number of services to generate
- `pipeline` (string): APM pipeline to use

**Usage:**

```sh
node scripts/synthtrace simple_trace --live
node scripts/synthtrace simple_trace --from=now-24h --to=now
```

**Example with options:**

```sh
node scripts/synthtrace simple_trace --scenarioOpts.numServices=5 --live
```

#### `distributed_trace`

Generates distributed traces across multiple services with parent-child relationships.

**Usage:**

```sh
node scripts/synthtrace distributed_trace --live
```

#### `distributed_trace_long`

Generates long-running distributed traces with deep call stacks.

**Usage:**

```sh
node scripts/synthtrace distributed_trace_long --live
```

#### `many_services`

Generates data for a large number of services.

**Usage:**

```sh
node scripts/synthtrace many_services --live
```

#### `many_instances`

Generates data for multiple instances of the same service.

**Usage:**

```sh
node scripts/synthtrace many_instances --live
```

#### `many_transactions`

Generates a high volume of transactions.

**Usage:**

```sh
node scripts/synthtrace many_transactions --live
```

#### `many_errors`

Generates a high volume of APM error documents with varied messages and types.

**Usage:**

```sh
node scripts/synthtrace many_errors --live
```

#### `many_dependencies`

Generates traces with many service dependencies.

**Usage:**

```sh
node scripts/synthtrace many_dependencies --live
```

#### `service_map`

Generates data for testing the service map visualization with predefined service relationships.

**Usage:**

```sh
node scripts/synthtrace service_map --live
```

#### `service_map_oom`

Generates data designed to test service map with out-of-memory scenarios.

**Usage:**

```sh
node scripts/synthtrace service_map_oom --live
```

#### `diagnostic_service_map`

Generates diagnostic data for service map testing.

**Usage:**

```sh
node scripts/synthtrace diagnostic_service_map --live
```

#### `high_throughput`

Generates high-throughput APM data for performance testing.

**Usage:**

```sh
node scripts/synthtrace high_throughput --live
```

#### `low_throughput`

Generates low-throughput APM data.

**Usage:**

```sh
node scripts/synthtrace low_throughput --live
```

#### `variance`

Generates data with high variance in metrics and durations.

**Usage:**

```sh
node scripts/synthtrace variance --live
```

#### `mobile`

Generates mobile APM data (iOS/Android).

**Usage:**

```sh
node scripts/synthtrace mobile --live
```

#### `trace_with_orphan_items`

Generates traces with orphan spans/transactions.

**Usage:**

```sh
node scripts/synthtrace trace_with_orphan_items --live
```

#### `trace_with_service_names_with_slashes`

Generates traces with service names containing slashes.

**Usage:**

```sh
node scripts/synthtrace trace_with_service_names_with_slashes --live
```

#### `span_links`

Generates traces with span links.

**Usage:**

```sh
node scripts/synthtrace span_links --live
```

#### `services_without_transactions`

Generates services that have metrics but no transactions.

**Usage:**

```sh
node scripts/synthtrace services_without_transactions --live
```

#### `other_bucket_group`

Generates data for testing "other" bucket grouping.

**Usage:**

```sh
node scripts/synthtrace other_bucket_group --live
```

#### `service_summary_field_version_dependent`

Generates data for testing service summary field version dependencies.

**Usage:**

```sh
node scripts/synthtrace service_summary_field_version_dependent --live
```

#### `apm_ml_anomalies`

Generates data designed to trigger ML anomaly detection.

**Usage:**

```sh
node scripts/synthtrace apm_ml_anomalies --live
```

#### `apm_anomalies`

Generates APM transactions engineered so that, once APM anomaly-detection ML jobs run, the UI surfaces anomaly badges that exercise multi-detector and multi-environment scoring. Every service exists in both `production` and `development`, and each environment is anomalous at a different time (the trailing anomaly span is split in half: production earlier, development later), so the "all environments" combined chart shows two distinct anomaly clusters each tagged with its environment. Production is the higher (critical) score, so the badge / open-anomalies link still surfaces production.

Services generated:

- `synth-anomaly-detectors` — critical failure-rate anomaly plus a minor latency bump in production (so the badge surfaces failure rate, not latency), and a major failure-rate anomaly in development.
- `synth-anomaly-environments` — critical latency spike in production, major in development.
- `synth-anomaly-side-by-side` — the SAME critical latency spike in both environments, optionally offset in time by `sideBySideOffsetMinutes`, so the combined view shows two identical anomalies side by side.
- `synth-anomaly-throughput` — large throughput spike in production, smaller one in development.
- `synth-anomaly-all-metrics` — trips all three detectors (latency, failure rate, throughput) on one service in both environments, each in its own sub-window at a different time but with intentional overlaps (failure rate ramps from major to critical). The two environments use shifted windows, so some anomalous times line up across environments and others do not, and some buckets are anomalous on two or three detectors at once (so the badge surfaces the highest-scoring detector).

**Options:**

- `anomalyWindowHours` (number, default: 2): Trailing hours that are anomalous (split in half across the two environments).
- `baselineRate` (number, default: 10): Transactions per minute during the baseline.
- `sideBySideOffsetMinutes` (number, default: 15): Time offset applied to the `synth-anomaly-side-by-side` service's development environment relative to production. Both environments get the same anomaly, so the combined view shows identical anomalies side by side; `15` makes them land on the exact same time bucket.

**Do not run with `--live`** (no baseline would exist for ML to learn). Use a fixed past range wider than the anomaly window. After ingesting, create APM ML jobs (APM > Settings > Anomaly detection) for the `production` and `development` environments and run their datafeeds over the ingested range for the badges to appear.

**Usage:**

```sh
node scripts/synthtrace apm_anomalies --from=now-7d --to=now --clean
node scripts/synthtrace apm_anomalies --from=now-7d --to=now --clean --scenarioOpts.anomalyWindowHours=4
node scripts/synthtrace apm_anomalies --from=now-7d --to=now --clean --scenarioOpts.sideBySideOffsetMinutes=30
```

### Log Scenarios

#### `simple_logs`

Generates simple, structured log documents with varying log levels.

**Usage:**

```sh
node scripts/synthtrace simple_logs --type=log --live
node scripts/synthtrace simple_logs --type=log --from=now-24h --to=now
```

#### `sample_logs`

Generates sample logs from various systems (Linux, Windows, Android).

**Options:**

- `rpm` (number): Requests per minute
- `systems` (string|string[]): Systems to generate logs for
- `streamType` ('classic'|'wired'): Stream type

**Usage:**

```sh
node scripts/synthtrace sample_logs --type=log --live
```

**Example with options:**

```sh
node scripts/synthtrace sample_logs --type=log --scenarioOpts.rpm=100 --live
```

#### `logs_and_metrics`

Generates a combination of log documents and APM metrics for several services with a fixed 50% error rate.

**Usage:**

```sh
node scripts/synthtrace logs_and_metrics --type=log --live
```

#### `logs_and_metrics_custom_error_rate`

Generates a combination of log documents and APM metrics with configurable error and debug rates.

**Options:**

- `errorRate` (number, default: 0.5): Error rate between 0 and 1 (minimum 1% if provided)
  - `0.0` = 0% errors (all successful)
  - `0.1` = 10% errors
  - `0.5` = 50% errors
  - `1.0` = 100% errors (all failures)
- `debugRate` (number, default: 0): Debug log rate between 0 and 1 (minimum 1% if provided)
- `numServices` (number, default: 3): Number of services to generate
- `transactionsPerMinute` (number, default: 360): Total transactions per minute
- `logsPerMinute` (number): Override calculated logs per minute
- `interval` (string, default: '1m'): Time interval for rate calculation
  - `'1s'` = per second (better for live mode)
  - `'1m'` = per minute (default)
  - `'5m'` = per 5 minutes
- `isLogsDb` (boolean, default: false): Use LogsDB format

**Accuracy Notes:**

The scenario uses advanced algorithms to generate accurate log distributions:

- Automatically calculates optimal log volume based on time range to balance accuracy with performance
- Targets ~10,000 total logs to align with Kibana's default sampling behavior
- Uses the Largest Remainder Method (Hamilton method) for proportional allocation, minimizing rounding errors
- Displayed percentages may vary by ±0.1-0.5% due to Kibana's sampling when viewing large datasets, rounding during integer allocation, or statistical variance
- For custom volume requirements, override `logsPerMinute` manually

**Usage:**

```sh
node scripts/synthtrace logs_and_metrics_custom_error_rate --live --scenarioOpts.errorRate=0.1
node scripts/synthtrace.js logs_and_metrics_custom_error_rate --live --scenarioOpts='{"errorRate":0.2,"debugRate":0.1}'
```

**Examples with different configurations:**

```sh
# Generate with 10% error rate and 5% debug rate
node scripts/synthtrace logs_and_metrics_custom_error_rate --type=log --live --scenarioOpts='{"errorRate":0.1,"debugRate":0.05}'

# Generate with custom service count and transaction rate
node scripts/synthtrace logs_and_metrics_custom_error_rate --type=log --live --scenarioOpts='{"errorRate":0.2,"numServices":10,"transactionsPerMinute":72}'
```

#### `apache_logs`

Generates Apache access and error logs.

**Usage:**

```sh
node scripts/synthtrace apache_logs --type=log --live
```

#### `kubernetes_logs`

Generates Kubernetes container and audit logs.

**Usage:**

```sh
node scripts/synthtrace kubernetes_logs --type=log --live
```

#### `unstructured_logs`

Generates unstructured log documents.

**Usage:**

```sh
node scripts/synthtrace unstructured_logs --type=log --live
```

#### `distributed_unstructured_logs`

Generates distributed unstructured logs across multiple services.

**Usage:**

```sh
node scripts/synthtrace distributed_unstructured_logs --live --scenarioOpts.distribution=uniform
```

#### `failed_logs`

Generates logs that represent failed operations.

**Usage:**

```sh
node scripts/synthtrace failed_logs --type=log --live
```

#### `degraded_logs`

Generates degraded or malformed logs.

**Usage:**

```sh
node scripts/synthtrace degraded_logs --type=log --live
```

#### `slash_logs`

Generates logs with slashes in field values.

**Usage:**

```sh
node scripts/synthtrace slash_logs --type=log --live
```

#### `simple_non_ecs_logs`

Generates simple logs that don't follow ECS (Elastic Common Schema).

**Usage:**

```sh
node scripts/synthtrace simple_non_ecs_logs --type=log --live
```

#### `simple_otel_logs`

Generates OpenTelemetry format logs.

**Usage:**

```sh
node scripts/synthtrace simple_otel_logs --type=log --live
```

#### `otel_logs_and_metrics_only`

Generates OpenTelemetry logs and metrics only.

**Usage:**

```sh
node scripts/synthtrace otel_logs_and_metrics_only --type=log --live
```

### Infrastructure Scenarios

#### `infra_hosts_with_apm_hosts`

Generates infrastructure host metrics along with APM host data. Hosts with system metrics (`host-0` to `host-4` by default) also report process metrics, shown in the Processes tab of the host details flyout. That tab only shows the last minute of data, so run it with `--live`.

**Usage:**

```sh
node scripts/synthtrace infra_hosts_with_apm_hosts --live
```

#### `infra_hosts_minimal_host`

Generates a single ECS infrastructure host row without numeric system metric fields. Useful for verifying Hosts page `N/A` behavior when a host exists but utilization/throughput values are unavailable.

**Options:**

- `hostName` (string, default: `minimal-host`): Host name to generate.

**Usage:**

```sh
node scripts/synthtrace infra_hosts_minimal_host --from=now-15m --to=now --clean
node scripts/synthtrace infra_hosts_minimal_host --scenarioOpts.hostName=my-host --from=now-15m --to=now --clean
```

#### `infra_docker_containers`

Generates Docker container metrics.

**Usage:**

```sh
node scripts/synthtrace infra_docker_containers --live
```

#### `infra_k8s_containers`

Generates Kubernetes container metrics.

**Usage:**

```sh
node scripts/synthtrace infra_k8s_containers --live
```

#### `infra_aws_rds`

Generates AWS RDS infrastructure metrics.

**Usage:**

```sh
node scripts/synthtrace infra_aws_rds --live
```

#### `infra_hosts_missing_normalized_load`

Generates three groups of hosts to reproduce missing metrics in the Hosts table and KPIs. Linux hosts emit all metrics; Windows "partial" hosts emit everything except `system.load` (the primary bug case — normalized load shows "0%" instead of "N/A"); Windows "minimal" hosts emit only CPU (maximizing N/A columns).

**Options:**

- `numLinuxHosts` (number, default: 2): Hosts with full metrics
- `numWindowsPartialHosts` (number, default: 2): All metrics except load (primary bug case)
- `numWindowsMinimalHosts` (number, default: 1): Only CPU metrics (maximum N/A)

**Usage:**

```sh
node scripts/synthtrace infra_hosts_missing_normalized_load --from now-1w --to now
node scripts/synthtrace infra_hosts_missing_normalized_load --from now-1w --to now --scenarioOpts='{"numLinuxHosts":2,"numWindowsPartialHosts":3,"numWindowsMinimalHosts":1}'
```

### Combined Scenarios

#### `logs_traces_hosts`

Generates a comprehensive set of correlated logs, APM traces, and host metrics.

**Options:**

- `numSpaces` (number, default: 1): Number of spaces
- `numServices` (number, default: 10): Number of services
- `numHosts` (number, default: 10): Number of hosts
- `numAgents` (number, default: 5): Number of agents
- `numDatasets` (number, default: 6): Number of datasets
- `datasets` (string[]): Custom list of datasets
- `degradedRatio` (number, default: 0.25): Percentage of malformed logs
- `numCustomFields` (number, default: 50): Number of custom fields per document
- `customFieldPrefix` (string, default: 'field'): Prefix for custom fields
- `logsInterval` (string, default: '1m'): Log generation interval
- `logsRate` (number, default: 1): Log generation rate
- `ingestHosts` (boolean, default: true): Whether to ingest host metrics
- `ingestTraces` (boolean, default: true): Whether to ingest traces
- `logsdb` (boolean, default: false): Use LogsDB format

**Usage:**

```sh
node scripts/synthtrace logs_traces_hosts --type=log --live
```

**Example with options:**

```sh
node scripts/synthtrace logs_traces_hosts --type=log --scenarioOpts='{"numServices":20,"numHosts":50}' --live
```

#### `kubernetes_logs_traces_pods`

Generates a comprehensive set of correlated Kubernetes logs, APM traces, and Kubernetes pod/container metrics.

**Options:**

- `numServices` (number, default: 10): Number of Kubernetes services to generate
- `numPods` (number, default: 20): Number of Kubernetes pods to generate
- `numContainers` (number, default: 30): Number of Kubernetes containers to generate
- `numAgents` (number, default: 5): Number of agents
- `logsInterval` (string, default: '1m'): Log generation interval
- `logsRate` (number, default: 1): Log generation rate
- `ingestPods` (boolean, default: true): Whether to ingest pod metrics
- `ingestContainers` (boolean, default: true): Whether to ingest container metrics
- `ingestTraces` (boolean, default: true): Whether to ingest traces
- `logsdb` (boolean, default: false): Use LogsDB format

**Usage:**

```sh
node scripts/synthtrace kubernetes_logs_traces_pods --live
```

**Example with options:**

```sh
node scripts/synthtrace kubernetes_logs_traces_pods --scenarioOpts='{"numServices":20,"numPods":50,"numContainers":100}'
```

### Specialized Scenarios

#### `aws_lambda`

Generates AWS Lambda function traces and metrics.

**Usage:**

```sh
node scripts/synthtrace aws_lambda --live
```

#### `azure_functions`

Generates Azure Functions traces and metrics.

**Usage:**

```sh
node scripts/synthtrace azure_functions --live
```

#### `many_otel_services`

Generates data for many OpenTelemetry services.

**Usage:**

```sh
node scripts/synthtrace many_otel_services --live
```

#### `otel_simple_trace`

Generates simple OpenTelemetry traces.

**Usage:**

```sh
node scripts/synthtrace otel_simple_trace --live
```

#### `genai`

Generates OpenTelemetry GenAI APM traces for testing the GenAI tab in the APM transaction/span flyout and in Discover's document viewer. Uses the OTel APM pipeline.

Root SERVER spans that carry `gen_ai.*` attributes show the GenAI tab immediately in the **transaction** flyout (Services > Traces). Agent and RAG traces also wrap CLIENT GenAI exit spans under a SERVER transaction, so the tab appears in the **span** flyout when you expand the waterfall. `regular-http-service` is a plain HTTP service — the GenAI tab must not appear.

OTel GenAI fields exercised:

- `gen_ai.operation.name`: `chat` | `embeddings`
- `gen_ai.system`: `openai` | `anthropic` | `aws.bedrock`
- `gen_ai.request.{model, temperature, top_p, top_k, max_tokens, seed}`
- `gen_ai.response.{model, id, finish_reasons}`
- `gen_ai.usage.{input_tokens, output_tokens}`
- EDOT extensions: `gen_ai.provider.name`, `gen_ai.input.messages` / `gen_ai.output.messages`, `gen_ai.system_instructions`, `gen_ai.conversation.id`

The Elasticsearch flattened `attributes` mapping uses `ignore_above: 1024`. Messages at or under that length are indexed and render from the fields API. Longer values are dropped from the index (`_ignored`) and survive only in `_source`; APM and Discover recover them with a `_source` fallback.

Services generated:

- `genai-chat-service` — multi-turn OpenAI gpt-4o chat with input/output messages.
- `genai-tool-service` — Anthropic Claude tool/function calling (`tool_calls` plus tool results).
- `genai-embed-service` — OpenAI embeddings (`operation.name = embeddings`, no conversation).
- `genai-minimal-service` — Amazon Bedrock Titan with only required `gen_ai.*` fields (optional sections stay hidden).
- `genai-long-content-service` — longer messages to exercise the View more toggle.
- `genai-agent-service` — SERVER transaction wrapping three CLIENT GenAI exit spans (plan → search → synthesize).
- `genai-rag-service` — SERVER root plus embeddings and chat CLIENT spans in one trace.
- `regular-http-service` — non-GenAI HTTP traffic; the GenAI tab must not appear.
- `genai-realworld-service` — multi-turn developer assistant conversation with mixed markdown (headers, tables, code blocks) to test rendering fidelity.
- `genai-maxlen-service` — every message's serialized JSON is exactly 1024 characters, the largest value Elasticsearch still indexes.
- `genai-overlimit-service` — messages well over 1024 characters. Elasticsearch drops them from the index; only a `_source` fallback can surface the conversation.
- `genai-partial-service` — mixed short and over-limit messages in the same array. `ignore_above` drops only the long elements, so the indexed value is a non-null **partial** array. Recovery must replace the whole field, not skip it because a value is present.
- `genai-reasoning-service` — OpenRouter-style output with a `reasoning` part followed by a `text` part (single serialized `parts` array). The reasoning must render as plain text inside a collapsed accordion.
- `genai-reasoning-markdown-service` — same `reasoning` + `text` parts, but the reasoning uses rich markdown (heading, lists, table, code block, blockquote) to check how formatting renders.

**Usage:**

```sh
node scripts/synthtrace genai --live --clean
node scripts/synthtrace genai --from=now-15m --to=now --clean
```

After ingesting, open **Observability > APM > Services**, pick a `genai-*` service, and open a trace. For Discover, query APM traces covering these services and open the **GenAI** tab in the document viewer. Over-limit conversations in ES|QL Discover require `METADATA _id, _index` so the tab can fetch `_source`.

#### `apm_service_legacy_to_otel_metrics`

Simulates a service migrating from classic Elastic APM to OTel instrumentation. The first half of the time range produces classic APM Java data (metrics + transactions), the second half produces OTel data with stable semconv `jvm.*` metrics in a dedicated OTel index. Both halves share the same `service.name`, so the APM Metrics tab must select the correct dashboard based on the latest agent data.

**Options:**

- `serviceName` (string, default: `migration-svc`): The shared service name across both phases
- `rpm` (number, default: 2): Transactions per minute per phase

**Usage:**

```sh
node scripts/synthtrace apm_service_legacy_to_otel_metrics --from now-1w --to now --clean
```

#### `apm_service_overlapping_otel_metrics`

Simulates a service migrating from classic Elastic APM to OTel instrumentation with an overlap period where both instrumentations send data simultaneously. Classic APM runs from `from` to 75% of the range, OTel runs from 25% to `to`, so the middle 50% has both types sending data at the same time. Both phases share the same `service.name`, so the APM Metrics tab must handle the overlap and let the user switch between dashboard variants.

**Options:**

- `serviceName` (string, default: `overlap-svc`): The shared service name across both phases
- `rpm` (number, default: 2): Transactions per minute per phase

**Usage:**

```sh
node scripts/synthtrace apm_service_overlapping_otel_metrics --from now-2d --to now --clean
```

#### `apm_jvm_metrics_type_conflict`

Reproduces `verification_exception` errors on the APM Metrics tab when both classic (Elastic APM) and OTel Java agents ingest data for the same service. The OTel metrics index is configured as TSDB with gauge annotations, causing type conflicts with classic APM fields when queried via ES|QL.

**Options:**

- `serviceName` (string, default: `kms-gps-synth`): OTel service name
- `classicServiceName` (string, default: `kms-gps-classic`): Classic APM service name
- `rpm` (number, default: 2): OTel traces per minute

**Usage:**

```sh
node scripts/synthtrace apm_jvm_metrics_type_conflict --from now-1w --to now --clean
```

#### `degraded_synthetics_monitors`

Generates degraded synthetic monitor data.

**Usage:**

```sh
node scripts/synthtrace degraded_synthetics_monitors --live
```

#### `cloud_services_icons`

Generates data for testing cloud service icons.

**Usage:**

```sh
node scripts/synthtrace cloud_services_icons --live
```

#### `agent_config`

Generates data for testing agent configuration.

**Usage:**

```sh
node scripts/synthtrace agent_config --live
```

### Digital Experience Scenarios

These scenarios generate browser and mobile Real User Monitoring data for Digital Experience. EDOT Browser data is OTel-native, as stored by the Elasticsearch exporter, with no APM enrichment:

- `logs-browser.otel-default`: `browser.navigation`, `browser.navigation_timing`, `browser.resource_timing`, `browser.web_vital` (LCP, INP, CLS, FCP, TTFB), `browser.user_action.click`, `elastic.frustration.*` and `exception` events
- `traces-browser.otel-default`: fetch/XHR `CLIENT` spans

EDOT Browser data has a dataset of its own, as proposed in elastic/observability-dev#6361, so that its index can be sorted by session. `digital_experience_browser` and `digital_experience_mixed` install the `synthtrace-logs-browser.otel` and `synthtrace-traces-browser.otel` index templates, built from the cluster's `logs-otel@template` and `traces-otel@template`, which sort them by `service.name`, `session.id` and `@timestamp` (latest first). In code and Scout tests, call `otelEsClient.installBrowserIndexTemplates()` for the same sort; without it, the data streams take the OTel templates' host and time sort. A data stream created before the templates keeps its sort until it rolls over. EDOT React Native data stays in `logs-generic.otel-default` and `traces-generic.otel-default`.

Non-zero timings and web vital values always have a fractional part, so dynamic mapping types them as `float`. Like EDOT Browser, timings of phases that didn't happen are written as `0`.

The data is written through the `otelEsClient`, which indexes documents as-is. In code and Scout tests, use the `edotBrowser` DSL from `@kbn/synthtrace-client` (`edotBrowser.app()`, `edotBrowser.session()`) with the `otelSynthtraceEsClient` fixture from `@kbn/scout-synthtrace`. For exact values in a test, pass `random: createSeededRandom('my-test')` (from `@kbn/synthtrace-client`) and a fixed `start` or `end` to `edotBrowser.session()`, which makes the whole session, trace and span IDs included, reproducible. Unlike the scenarios' `seed` option, it doesn't fix the session and tab IDs: pass those to `app.client()` yourself.

> **Warning:** `--clean` (and `otelEsClient.clean()` in code and Scout tests) deletes every `logs-*.otel-*` and `traces-*.otel-*` data stream, not only the Digital Experience data. On a shared cluster, that also removes other OTel data.

**Options (`digital_experience_browser` and `digital_experience_mixed`):**

- `withSessionId` (boolean, default `true`): writes `attributes.session.id`, with the tab ID and `session.start` that come with sessions. Set it to `false` to match EDOT Browser 0.3.0 and earlier, which don't emit them. The apps then report distro version `0.3.0`, and `0.4.0` otherwise.
- `includeRawAttribution` (boolean, default `false`): writes the web-vitals attribution as a JSON string body on `browser.web_vital` events, as the web-vitals instrumentation does when its experimental `includeRawAttribution` option is on.
- `environments` (boolean, default `false`): spreads every app over its own environments, with their share of the traffic, instead of the single `Synthtrace: <scenario>` environment. See `digital_experience_browser` for the environments of each app. In `digital_experience_mixed`, the classic RUM app then runs in `production`.
- `geo` (boolean, default `true`): writes where the visitors are from (`attributes.client.geo.*`: country, continent, region, city, time zone and a `geo_point`, as the GeoIP ingest processor does) and makes them behave like their country, see `digital_experience_browser`. Set to `false` for data without GeoIP, which has no countries. The number of sessions, their IDs and times and their users are the same without it, but the browsers (language and devices) and the speed of the app are those of the country, so what the sessions do differs.
- `edgeCases` (boolean, default `false`): adds what is far from the usual to the browser apps, to see how the views cope with it: URLs of thousands of characters, stack traces of dozens of frames and one over 8,191 characters, errors with no type, with no stack trace and with an empty one, more than 100 distinct stack traces for one app, browsers that EDOT Browser can't identify, and clicks with no selector. The mobile apps of `digital_experience_mixed` don't have any.
- `signedInRate` (number from 0 to 1, default each app's share, see `digital_experience_browser`): share of the browser sessions with a signed-in user in every app. With `withSessionId=false`, every session is anonymous.
- `frustration` (boolean, default `true`): reports rage, dead and error clicks in the browser sessions, like EDOT Browser does by default. With `withSessionId=false`, there are none.
- `scale` (number, default `1`): multiplies the number of sessions per minute of every app. Fractions of a session add up over time, so a scale below 1 thins out every app in proportion.
- `seed` (string or number, default the start of the run, `--from` in milliseconds): makes the data reproducible. Every session, with its session, trace and span IDs, browser, page views and events, derives from the seed, its app and its number since the epoch, so the same seed generates the same sessions at the same times, however the time range is split into batches, workers or live batches. The scenarios log the seed they use. Without a seed, runs that start at a different time generate different data, while runs with the same absolute `--from` generate the same sessions. `digital_experience_mixed` generates the browser and mobile apps from the same default seed, so don't run it together with `digital_experience_browser`, `digital_experience_mobile` or `digital_experience_mobile_native` in one synthtrace invocation. Browser sessions follow the traffic of the day (see `digital_experience_browser`), mobile sessions are spread evenly over time. The classic RUM page loads of `digital_experience_mixed` take their timings from the seed too, but not their document IDs.

#### `digital_experience_browser`

Generates EDOT Browser data for six apps in different states of health:

| `service.name`       | Health   | Notes                                                          |
| -------------------- | -------- | -------------------------------------------------------------- |
| `storefront-web`     | healthy  | high traffic, good vitals, few JS errors                       |
| `checkout-web`       | erroring | failing `POST /api/payment`, frequent JS errors                |
| `media-portal-web`   | slow     | poor LCP from large images and render-blocking CSS             |
| `support-center-web` | critical | poor INP/CLS, high error and request failure rate              |
| `docs-web`           | healthy  | low traffic, mostly desktop, no environment                    |
| `elastic-co-web`     | healthy  | synthetic `elastic.example` pages with 6 multi-page session replay snapshots |

The data is shaped to fill the views of the Digital Experience application details:

- **JS errors:** an exception thrown from one call stack always has the same stack trace, so occurrences add up in groups of type and stack trace. The erroring apps (`checkout-web`, `support-center-web`) have 20 to 25 groups in half an hour, with different counts. The same error from two call paths is two groups, and errors that happen in one environment only (see below) are groups that come and go when you switch it. Stack traces are written the way the browser of the session does: Chromium starts with the error and indents the frames (`at fn (url:line:column)`), Firefox and Safari have no header and write `fn@url:line:column`, so one error is up to three groups. Stacks are 12 frames deep for the errors thrown by the UI framework.
- **Resources:** every app loads more than 10 different resources: hashed chunk names, fonts, images and third-party scripts, some of them on some page loads only (lazy chunks, `probability` in the site definition). `storefront-web` also loads a long CDN image URL with a query string, to see how long URLs are shortened.
- **HTTP requests:** `GET /api/recommendations` of `storefront-web` has a slow tail (one request in ten takes ten times as long), `GET /api/orders/<id>` of `storefront-web` is a family of four URLs where some orders are not found (404), `GET /api/user/preferences` of `media-portal-web` often answers 404, and `POST /api/payment` of `checkout-web` fails with 5xx.
- **Edge cases** (with `edgeCases=true`), modelled on what real sites send:
  - `storefront-web`: tracking and signed URLs (a Google Analytics 4 collect URL of 830 characters, a pixel of 450, a signed S3 link with a session token of 1,650 and an ad click of 2,160), an image in eight `srcset` widths, a search page with a 250-character URL and a GraphQL persisted query in the query string (580), a request with search state in the URL (4,350), 200 product URLs (`/api/products/<sku>/availability`) that don't fit in a table of ten, pages of a list (`/products?page=2` to `5`), and clicks on elements with a 157 and a 737-character selector, or none.
  - `checkout-web`: stacks of 10 to 80 frames in a minified bundle, one just under 8,191 characters and one over it (which the `wildcard` field of the data stream leaves out of the index, so its errors are missing from the list), `Maximum call stack size exceeded` with ten identical frames, a Minified React error, a hydration error with a message of several lines, a GraphQL error with JSON in its message, a failed dynamic import with a long URL in its message, frames from a Chrome extension (only in the sessions of Chromium browsers) and anonymous ones, a cross-origin `Script error.` with no stack, `ResizeObserver loop completed with undelivered notifications.` with an empty one, and rejected promises with a plain value, which have no type and no stack.
  - `media-portal-web`: a percent-encoded Japanese path, a punycode host, a port, an ad click of 2,160 characters, a news URL of 290 characters, an error worded the way Safari does (only in Safari sessions), and 10% of the sessions from a browser with no name, platform or mobile flag.
  - `support-center-web`: one error with 150 distinct stack traces, more than the 100 groups of a list (use `scale=3` for an hour, or run for several hours), a message in several scripts with an emoji and a zero-width space, an error with an empty message, and 15% of unidentified browsers.
  - `docs-web`: a 3.8 MB search index, and 30% of unidentified browsers.
- **Environments** (with `environments=true`): `production` and `staging` carry the traffic, and `preview` of `storefront-web`, `checkout-web` and `media-portal-web` has page loads and requests but no exceptions and no resource timings. `docs-web` has `production` and traffic with no environment at all. `storefront-web` is healthy and has few errors: use a longer range or `scale` to see more of them.

With session IDs, most sessions are a single visit in a new tab. About 15% are a second visit to a session that is still running, in the same tab or in another one. Another 15% come back after the previous session expired: the tab kept sending background requests with `browser.tab.id` but no `session.id`, and the new session points to the expired one with `session.previous_id`. Each session has one `session.start` log. Earlier visits can be up to an hour and a half before the end of their session, so at the start of a run, where data before `--from` is cut off, some sessions have no `session.start` and some `session.previous_id` values point to nothing.

Visitors come from 74 countries on every continent, located the way the GeoIP ingest processor does it: `attributes.client.geo.country_iso_code`, `country_name`, `continent_code`, `continent_name`, `region_iso_code`, `region_name`, `city_name`, `timezone` and `location` (a `geo_point` within about 20 km of the city) on every log and span, for all but 3% of the visitors. `checkout-web` ships to about 30 countries, `media-portal-web` is read all over the world (India, the US and Brazil lead), `support-center-web` has B2B customers in North America, Europe, India and Asia Pacific, and `storefront-web` and `docs-web` get every country, weighted like the web. Visitors browse the way their country does (`browser.language`, and the share of phones, iPhones and Macs), and are online in the evening of their own time zone, or at work hours for `support-center-web` and `docs-web`, so the countries of a map change over the day. Countries differ in speed: LCP, FCP, TTFB and request durations scale with the connection and INP with the devices, from fast in Japan, South Korea, Singapore and the Nordics to slow in India, Indonesia, Brazil and Africa. Each app keeps its health for its audience as a whole (`storefront-web` stays healthy), with the countries spreading around it. Every 4 hours, one of the 15 biggest countries of an app has a slowdown of 20 to 45 minutes, a CDN edge or a carrier with a bad hour, which makes every page load and request sent in it 2.5 times as slow. It comes from the seed and the time, like the outages below, so `--live` and a backfill have it in the same windows.

A share of the sessions has a signed-in user, written the way EDOT Browser's `setUser()` ([elastic-otel-rum-js#125](https://github.com/elastic/elastic-otel-rum-js/pull/125)) writes it on every log and span: `attributes.user.id`, `user.email` and `user.full_name` (some users have no email or name), and `elastic.user.account` in `support-center-web` and `docs-web`, the B2B apps. The share is 35% of the sessions of `storefront-web`, 80% of `checkout-web`, 20% of `media-portal-web`, 75% of `support-center-web` and 10% of `docs-web`. Users come back, a few of them for most of the sessions of an app, and about a fifth of the signed-in sessions start anonymous and sign in on their second page load. A tab keeps its user once its session expires, so the session that follows is signed in from the start.

Clicks that show a user struggling are reported the way EDOT Browser's frustration detection ([elastic-otel-rum-js#191](https://github.com/elastic/elastic-otel-rum-js/pull/191)) reports them: `elastic.frustration.rage_click`, `dead_click` and `error_click` logs with the clicked element's `browser.css_selector`, `browser.tag_name`, `browser.page.x` and `.y`, and `url.full`, timestamped with the first click. Rage clicks repeat a click 3 to 7 times, each within 300 ms of the previous one (the repeated clicks are `browser.user_action.click` logs too), and carry `elastic.frustration.click_count`. Dead clicks fire no request. Error clicks are followed by an uncaught exception within a second, or by the failure of the request they fired, and carry its `exception.type` and `exception.message`.

Signals follow their causes, so they gather on a few elements of a few pages, like on a real site. A response slower than 1.5 seconds (the search button of `storefront-web`, the comments of `media-portal-web`) gets a rage click almost half the time. Elements that don't react to a click get dead clicks: images, prices, a sold-out size, the poster of a video, and a few that look clickable but do nothing, like the reviews count link of `storefront-web`. Other links and inputs, which react by themselves, and elements that fire a request never do, and taps on mobile miss 1.5 times as often. Elements that throw or whose request fails get error clicks, and users click them again a few times until they give up. Users differ too: most are patient and a few rage-click quickly. Most sessions have no signal, about a quarter have one or two, and a few have 5 to 15 or more. The busiest pages show a signal in 20 to 40% of their page views, most other pages in less than 10%.

Apps run more than one version, with bugs of their own, so the views can compare them:

- `storefront-web`: 4.13.0 (45% of the sessions) throws a `TypeError` reading `variant.sku` on add to cart for a fifth of its users, worded the way each browser does, and 4.12.0 fails to load the chunk of the cart drawer now and then (`ChunkLoadError`). Safari in private browsing fails to store the cart (`QuotaExceededError`).
- `checkout-web`: 2.4.0 (30%) throws reading `address.postalCode` on Continue to payment for a third of its users, while 2.3.1 doesn't.
- Every app has the exceptions of real sites: `ResizeObserver loop completed with undelivered notifications.`, reading a property of `undefined` or `null`, `gtag` missing when an ad blocker removes it, failed fetches (`Failed to fetch`, `NetworkError when attempting to fetch resource.` or `Load failed`), aborted searches (`AbortError`) and errors of the app itself (`PaymentTokenizationError`, `AttachmentUploadError`).

Traffic follows the day: it peaks at 16:00 UTC, falls to about a third of that at night, and drifts every 10 minutes. The number of sessions over a day stays the same as without the curve. Every 3 hours, `POST /api/cart/items` of `storefront-web` (for 15 to 25 minutes) and `POST /api/payment` of `checkout-web` (for 10 to 20 minutes) are down, failing almost every request sent during the outage, which spikes the error clicks. Both come from the seed and the time, and each request fails by its own time, so `--live` and a backfill of the same range have the failures in the same windows.

**Usage:**

```sh
node scripts/synthtrace digital_experience_browser --from=now-30m --to=now
node scripts/synthtrace digital_experience_browser --live --scenarioOpts withSessionId=false
node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts scale=3
node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts environments=true
node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts edgeCases=true,scale=3
node scripts/synthtrace digital_experience_browser --from=2026-10-16T12:00:00Z --to=2026-10-16T13:00:00Z --scenarioOpts seed=my-seed
node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts signedInRate=1
```

#### `digital_experience_mixed`

Generates the `digital_experience_browser`, `digital_experience_mobile`, `digital_experience_mobile_releases` and `digital_experience_mobile_native` apps plus a classic Elastic APM RUM (`rum-js`) app in `traces-apm.rum-default`. The mobile apps run on Android and iOS (`field-service-mobile` and `trailmap-android` on Android only, `ride-ios` on iOS only), the React Native ones with the `app.launch` and screen spans that some of them create themselves, so it doesn't take the `platform` and `withManualSpans` options of the mobile scenarios. The classic app is named `storefront-web` like one of the OTel apps, so that lists that match classic and OTel apps by name can show them together. Use it to test lists that show both OTel and classic browser apps. The classic RUM data is minimal: page-load transactions with one XHR span each, and no marks or experience metrics. Page loads end within the time range, so the first ones of a run may start a few seconds before `--from`.

It already includes the browser and mobile apps, so don't run it together with `digital_experience_browser`, `digital_experience_mobile`, `digital_experience_mobile_releases` or `digital_experience_mobile_native` in one synthtrace invocation: with the same `--from`, they share their default seed and index the same sessions twice.

**Usage:**

```sh
node scripts/synthtrace digital_experience_mixed --from=now-30m --to=now
```

#### `digital_experience_mobile`

Generates EDOT React Native data, as `@elastic/otel-react-native` records it through EDOT Android 1.10.0 and EDOT iOS 2.3.0. It is OTel-native like the EDOT Browser data, in the same data streams:

- `traces-generic.otel-default`: HTTP `CLIENT` spans (OkHttp on Android, named `GET <host[:port]>`, or `GET REDACTED:REDACTED@<host[:port]>` for a URL with user info; URLSession on iOS, named `GET <host>`), iOS `<screen> - view appearing` spans, and the `app.launch` and screen spans that some apps create themselves with the bridge's `startSpan()` (`INTERNAL`, scope `@elastic/otel-react-native`)
- `logs-generic.otel-default`: `app.crash`, `app.widget.click` and iOS `device.app.lifecycle` events, ERROR logs of the bridge's `emitLog()`, and the `exception` span events of failed HTTP requests

Every span and log carries the `session.id` of its session, lowercase on Android and uppercase on iOS, and `network.connection.type`, except the `exception` span events: like the Elasticsearch exporter stores them, they only have the exception attributes and link to their request span through `trace_id` and `span_id`. The platforms differ like the SDKs do: EDOT Android writes HTTP errors as `error.type` and crashes when they happen, while EDOT iOS adds an `exception` span event to 4xx/5xx requests and reports crashes as `FATAL` on the next launch, with the time of the crash in `observed_timestamp` and an excerpt of the PLCrashReporter report as `exception.stacktrace`. A crash loses the spans still running, such as the screen span and pending requests, and what the SDK hadn't exported yet: spans of the last second on Android, spans and logs of up to the last 5 seconds on iOS. React Native apps carry `elastic.app.framework.name: react-native`, proposed to the SDK, which doesn't send it yet. Neither SDK writes a launch span or Android screen spans; tell mobile apps apart by `telemetry.distro.name` (`elastic`) and `os.name` (`Android`, `iOS` or `iPadOS`). `os.type` can't tell the platforms apart: it is `linux` on Android and `darwin` on iOS.

The `telemetry.*` resource attributes follow the format both SDKs are moving to, not the one EDOT Android 1.10.0 and EDOT iOS 2.3.0 emit: the upstream `telemetry.sdk.name` (`opentelemetry`) and SDK version, with `telemetry.distro.name` `elastic` and the EDOT version as `telemetry.distro.version`. Those releases still emit the legacy `telemetry.sdk.name` (`android` or `iOS`) with the EDOT version as `telemetry.sdk.version`, and no `telemetry.distro.name`, so a filter on `telemetry.distro.name` misses their data.

| `service.name`              | Health   | Notes                                                                 |
| --------------------------- | -------- | --------------------------------------------------------------------- |
| `weather-demo-react-native` | healthy  | like the EDOT weather demos: New York forecasts fail with a 500 and an ERROR log |
| `shop-mobile`               | healthy  | high traffic, mostly Android, own launch and screen spans             |
| `banking-mobile`            | erroring | mostly iOS, failing `POST /api/transfers`, frequent crashes, one only on 3.8.0 |
| `news-mobile`               | slow     | high HTTP latency, many cellular connections                          |
| `field-service-mobile`      | critical | Android only, no environment                                          |

Each app has a pool of installations, and each installation keeps its device and app version: 70% run the newest version, 25% the one before and 5% an older one. An installation opens the app every 90 minutes, so that its sessions are more than 30 minutes apart. Over a few hours, installations have several sessions, which sets crash-free users apart from crash-free sessions; within an hour, most have one.

Some sessions have a second visit: the user leaves the app and comes back within 30 minutes, which keeps the session. Sessions end within the time range, and what happens before `--from` is cut off: each span and log is dropped on its own timestamp. So at the start of a run, some sessions miss their launch and first screens, and an `exception` span event can point to a request span that starts just before `--from` and isn't indexed. In code and Scout tests, use the `edotReactNative` DSL from `@kbn/synthtrace-client` (`edotReactNative.app()`, `app.client()`, `edotReactNative.session()`) with the `otelSynthtraceEsClient` fixture, and pass `random: createSeededRandom('my-test')` for reproducible sessions.

**Options:**

- `platform` (`android`, `ios` or `both`, default `both`): generates sessions of one platform only.
- `withManualSpans` (boolean, default `true`): set it to `false` to drop the `app.launch` and screen spans the apps create themselves, which leaves only what the SDKs record on their own.
- `scale` and `seed`: as for the browser scenarios.

**Usage:**

```sh
node scripts/synthtrace digital_experience_mobile --from=now-30m --to=now
node scripts/synthtrace digital_experience_mobile --live --scenarioOpts platform=ios
node scripts/synthtrace digital_experience_mobile --from=now-1h --to=now --scenarioOpts withManualSpans=false,seed=my-seed
```

#### `digital_experience_mobile_native`

Generates EDOT Android and EDOT iOS data of three native apps (`trailmap-android` on Android only, `ride-ios` on iOS only, and `transit-companion` on both platforms) with the signal names proposed for the SDKs: `session.start`/`session.end`, `elastic.app.start`, `elastic.app.screen.load` spans, `app.screen.click`, ANR and hang logs (`elastic.error.kind`, with `elastic.error.duration`, `elastic.error.threshold`, `elastic.error.fatal` and, on Android, `elastic.error.user_perceived`), handled `exception` events, crashes reported on the next launch, and backend SERVER spans. Freezes last past their threshold (5 seconds for ANRs, 2 seconds for hangs, 250 ms for `ride-ios`), and their stack traces show where the app blocked the main thread, so they group by cause. ANRs are rare, a fraction of a percent of daily users as Google Play's 0.47% threshold expects, except on the Galaxy A14, which has 50 times as many and crosses Google Play's 8% threshold for a device. Each app has three versions, and the newest crashes and freezes more, freezes in a new place, starts slower and rolls out over the first hours of the run, to 80% of the installations: the older versions keep a tail, as in a real rollout. Unlike the React Native scenarios, sessions start at their time, from `--from` on, and are written as they go, each document once the SDK would send it (a span once it ends, a crash once the next launch reports it): every session has its `session.start`, sessions are spread evenly over the run whatever their length, and those still running at `--to` are cut off there, `session.end` included. As with the SDKs, a crash can lose a screen load span whose requests were already exported, which then point to a parent that was never sent, and a backend SERVER span that had ended is written even when its client span was lost with the crash. Native iOS crash reports show crashes in the app's own code, with no Hermes frames. Backend SERVER spans share the app's configured environment. The apps' own logs, taps and spans have native scopes (the app ID, `co.elastic.otel.mobile.interactions`), not the React Native ones. Takes `platform`, `scale` and `seed`, as `digital_experience_mobile` does.

```sh
node scripts/synthtrace digital_experience_mobile_native --from=now-30m --to=now
node scripts/synthtrace digital_experience_mobile_native --live --scenarioOpts platform=ios
```

#### `digital_experience_mobile_releases`

Generates one EDOT React Native app, `release-train-mobile` (the `shop-mobile` app), on seven releases, for the release health section of the Digital Experience mobile page: the five with most sessions show by name and the rest as "Other". The newest, `6.0.0`, rolls out 12 hours into the run, to 75% of the installations 6 hours later, so it first appears inside the time range (no session that started before then runs it) while older releases keep a tail, and more of its HTTP requests fail, answered with an error or not at all, so its error rate rises above the others' on both platforms. Use a run of at least a day. Takes the options of `digital_experience_mobile`. `digital_experience_mixed` includes this app too.

```sh
node scripts/synthtrace digital_experience_mobile_releases --from=now-24h --to=now
```

#### Smaller `digital_experience_mobile` scenarios

These generate the same kind of EDOT React Native data for a single app, which makes the output of the EDOT React Native generators easier to inspect. Apart from `digital_experience_mobile_single_session`, they take the options of `digital_experience_mobile`.

| Scenario | Generates |
| -------- | --------- |
| `digital_experience_mobile_single_app` | `weather-demo-react-native` alone, with its three versions on both platforms |
| `digital_experience_mobile_single_installation` | one installation of `notes-mobile`, so every session shares one `app.installation.id`, device and app version. It opens the app every 90 minutes, so that its sessions stay more than 30 minutes apart, and `scale` can't shorten that. Use a range of a few hours. |
| `digital_experience_mobile_single_session` | one session of `notes-mobile`, starting at `--from`. What happens after `--to` is cut off. Not meant for `--live`. |
| `digital_experience_mobile_minimal_app` | one session per minute of `minimal-mobile`, which has one screen with one request, no widgets and no spans of its own |

Options of `digital_experience_mobile_single_session`:

- `platform` (`android` or `ios`, default `android`): a Pixel 8 or an iPhone 15 Pro.
- `health` (`healthy`, `slow`, `erroring` or `critical`, default `healthy`).
- `screenViews` (number, default `4`) and `visits` (number, default `1`).
- `withManualSpans` and `seed`: as for `digital_experience_mobile`.

**Usage:**

```sh
node scripts/synthtrace digital_experience_mobile_single_app --from=now-30m --to=now
node scripts/synthtrace digital_experience_mobile_single_installation --from=now-6h --to=now --scenarioOpts platform=ios
node scripts/synthtrace digital_experience_mobile_single_session --from=now-30m --to=now --scenarioOpts platform=ios,health=critical
node scripts/synthtrace digital_experience_mobile_minimal_app --from=now-30m --to=now
```

### Synthetics Scenarios

These scenarios generate check results for Synthetics monitors, so that the Synthetics Overview, Monitors and monitor details pages have data to show.

#### `synthetics_overview`

Generates a mix of HTTP, TCP, ICMP and browser monitors on an existing private location: mostly healthy, plus flapping, always down, and recently failing monitors. HTTP checks carry a status code and response headers, and failed ones a response body. Browser checks are complete journeys with steps, and a failed check fails its second step.

The scenario creates the monitor configurations through the Kibana API in `bootstrap`, and writes the matching check documents. The monitors carry the tag `synthtrace-synthetics_overview`. A re-run deletes the monitors with that tag and creates them again, with the same IDs. The documents of earlier runs stay in Elasticsearch.

**Prerequisite: a private location.** The scenario does not create one, so create it first. It only needs a Fleet agent policy. No Elastic Agent has to run, because synthtrace writes the check documents itself.

- In Kibana: create an agent policy in Fleet, then go to **Synthetics > Settings > Private locations > Add location** and select that policy.
- Or, to also enroll a real agent, run `node x-pack/scripts/synthetics_private_location.js`. It needs Docker and a Fleet Server configuration in `kibana.yml`, described in the [package README](../../../../../x-pack/packages/kbn-synthetics-private-location/README.md).

With one private location in the Kibana space, the scenario finds it itself. With several, it stops and lists them, because it does not choose for you. Pass the one to use as `privateLocationId` and `privateLocationLabel`, which you can read from:

```sh
curl -s -u elastic:changeme -H 'elastic-api-version: 2023-10-31' \
  http://localhost:5601/api/synthetics/private_locations
```

**Options:**

- `privateLocationId` (string, optional): ID of the private location. Give it together with `privateLocationLabel`, or leave both out.
- `privateLocationLabel` (string, optional): label of the private location.
- `monitors` (number, default `8`): number of monitors. Types and outcome patterns cycle through the same sequence.
- `seed` (string, default `synthtrace`): makes the data reproducible.
- `spaceId` (string, default `default`): Kibana space to create the monitors in. Monitor ids include the space, so the same scenario in another space creates its own monitors.
- `deleteMonitorsOnExit` (boolean, default `false`): delete the monitors when the run ends. Reliable for historical runs only; see [Cleaning up](#synthetics-scenarios).

**Usage:**

The scenario calls the Kibana API, so pass `--kibana` when Kibana is not at the default address:

```sh
node scripts/synthtrace synthetics_overview --from=now-24h --to=now \
  --target=http://elastic:changeme@localhost:9200 \
  --kibana=http://elastic:changeme@localhost:5601

node scripts/synthtrace synthetics_overview --live \
  --target=http://elastic:changeme@localhost:9200 \
  --kibana=http://elastic:changeme@localhost:5601
```

To choose the private location when there are several:

```sh
node scripts/synthtrace synthetics_overview --from=now-24h --to=now \
  --target=http://elastic:changeme@localhost:9200 \
  --kibana=http://elastic:changeme@localhost:5601 \
  --scenarioOpts.privateLocationId=<id> \
  --scenarioOpts.privateLocationLabel="<label>"
```

**Notes:**

- Do not use `--clean`: it deletes every `synthetics-*` data stream, not only the data of this scenario.
- Backfilled data does not appear in the "Last 10 test runs" table of the monitor Overview page. For a monitor younger than 30 days, the page starts its time range at the monitor's `created_at`, and the scenario creates the monitors when it runs, after the backfilled checks. The History page, the Overview and Monitors pages, and the charts show the data. To fill the table, run the scenario with `--live`: it recreates the monitors, and its checks are newer than their creation.
- With `--from` and `--to`, a check is written at every schedule interval of each monitor (3 minutes for HTTP and TCP, 5 for ICMP, 10 for browser). With `--live`, it is written at the same interval, and the first one is a minute before the start of the run. Outcomes follow the monitor's pattern as the run goes on: flapping monitors keep changing status, and a monitor with a recent outage is down for the whole run.
- Failed HTTP monitors show "Failed to run steps" instead of a steps list on their step pages. This is how Synthetics treats HTTP monitors.

**Cleaning up:**

The scenario leaves two things behind: the monitors in Kibana and the check documents in Elasticsearch. Both carry the tag `synthtrace-synthetics_overview`. The monitors of a run live in its Kibana space, and the check documents carry `meta.space_id`, so cleanup is limited to that space. The private location, its agent policy and any agent are not created by the scenario, and are not removed.

Nothing is deleted unless you ask for it, so you can look at the data after a run. A new run replaces the monitors of the previous one (same IDs, no duplicates) but keeps the documents, which pile up until you delete them. If an Elastic Agent is enrolled in the agent policy of the private location, it runs the monitors for real, against their made-up targets, and its results mix with the generated ones.

To have the monitors deleted automatically when a historical run (`--from` and `--to`) finishes, start it with `--scenarioOpts.deleteMonitorsOnExit=true`. Then only the documents are left to delete: skip to step 3. A live run only deletes them if it shuts down cleanly after Ctrl+C, which is not guaranteed (a second Ctrl+C, or a worker that does not stop in time, skips it). Don't rely on it for a live run.

Otherwise, and after every live run, clean up in this order:

1. Stop any live run, so that nothing is written after the documents are deleted.
2. Delete the monitors with the API (this needs `jq`), unless the run did it when it ended. `SPACE` is the `spaceId` of the run (`default` when you did not set one). The default space has no path prefix; any other space is under `/s/$SPACE`:

   ```sh
   KBN=http://localhost:5601; AUTH=elastic:changeme; SPACE=default
   PREFIX=; [ "$SPACE" = default ] || PREFIX=/s/$SPACE
   IDS=$(curl -s -u "$AUTH" "$KBN$PREFIX/api/synthetics/monitors?tags=synthtrace-synthetics_overview&perPage=1000" \
     -H 'elastic-api-version: 2023-10-31' | jq -c '{ids: [.monitors[] | (.config_id // .id)]}')
   curl -s -u "$AUTH" -X POST "$KBN$PREFIX/api/synthetics/monitors/_bulk_delete" \
     -H 'elastic-api-version: 2023-10-31' -H 'kbn-xsrf: true' \
     -H 'Content-Type: application/json' -d "$IDS"
   ```

3. Delete the check documents of that space. The tag is the same in every space, so the query also filters on `meta.space_id`. `SPACE` is the `spaceId` of the run. The first line keeps a value you already set, and otherwise uses `default`, so this step works on its own when you skipped step 2. The response has the number of deleted documents:

   ```sh
   SPACE=${SPACE:-default}
   curl -s -u elastic:changeme -X POST "http://localhost:9200/synthetics-*/_delete_by_query?refresh=true" \
     -H 'Content-Type: application/json' \
     -d "{\"query\":{\"bool\":{\"filter\":[{\"term\":{\"tags\":\"synthtrace-synthetics_overview\"}},{\"term\":{\"meta.space_id\":\"$SPACE\"}}]}}}"
   ```

To check the result, `GET <kibana>/api/synthetics/monitors?tags=synthtrace-synthetics_overview` in that space should report a `total` of `0`, and `POST <elasticsearch>/synthetics-*/_count` with the same query should return a `count` of `0`.

### SRE Incident Scenarios

Located in `sre_incidents/` directory:

#### `spiked_latency`

Generates data simulating a latency spike incident.

**Usage:**

```sh
node scripts/synthtrace sre_incidents/spiked_latency --live
```

#### `bad_feature_flag`

Generates data simulating a bad feature flag deployment.

**Usage:**

```sh
node scripts/synthtrace sre_incidents/bad_feature_flag --live
```

## Advanced Usage Examples

### Custom Scenario Options

Many scenarios accept custom options via `--scenarioOpts`. Options can be passed in two formats:

**JSON format:**

```sh
node scripts/synthtrace logs_and_metrics_custom_error_rate --scenarioOpts='{"errorRate":0.1,"debugRate":0.05,"numServices":5}'
```

**Key-value format:**

```sh
node scripts/synthtrace logs_and_metrics_custom_error_rate --scenarioOpts=errorRate=0.1,debugRate=0.05,numServices=5
```

**Note:** When using the key-value format, use `--scenarioOpts=` (with equals sign) not `--scenarioOpts.` (with dot). The dot notation (`--scenarioOpts.key=value`) only works for single options and cannot be combined with comma-separated values.

### Combining Options

You can combine multiple options:

```sh
node scripts/synthtrace simple_trace --live --clean --scenarioOpts.numServices=10 --logLevel=debug
```

### Backfilling Data

You can backfill historical data and then continue with live generation:

```sh
# First, backfill 24 hours of data
node scripts/synthtrace simple_trace --from=now-24h --to=now

# Then start live generation
node scripts/synthtrace simple_trace --from=now-24h --to=now --live
```

### Performance Tuning

For high-volume scenarios, you can tune performance:

```sh
# Use multiple workers for parallel processing
node scripts/synthtrace high_throughput --workers=4 --live

# Increase concurrency for bulk indexing
node scripts/synthtrace high_throughput --concurrency=5 --live

# Adjust live bucket size
node scripts/synthtrace high_throughput --liveBucketSize=500 --live
```

### Cleaning Data

To clean existing data before generating new data:

```sh
node scripts/synthtrace simple_trace --clean --live
```

**Note:** The `--clean` option only cleans APM indices tracked by the client. For custom indices (like heartbeat), scenarios may implement their own cleanup logic.

### Date Math

You can use date math expressions for time ranges:

```sh
# Last 24 hours
node scripts/synthtrace simple_trace --from=now-24h --to=now

# Last week
node scripts/synthtrace simple_trace --from=now-7d --to=now

# Specific date range
node scripts/synthtrace simple_trace --from=2024-01-01T00:00:00Z --to=2024-01-02T00:00:00Z
```

### Log Levels

Control verbosity with log levels:

```sh
# Verbose output
node scripts/synthtrace simple_trace --logLevel=verbose --live

# Debug output
node scripts/synthtrace simple_trace --logLevel=debug --live

# Quiet mode
node scripts/synthtrace simple_trace --logLevel=error --live
```

# @kbn/alertzero-perf

Repeatable AlertZero performance runs on QA serverless, modelled on the 9.6 BC2/BC3 load test.
A run creates a fresh Security project, turns AlertZero and its Workers on, points Geneve at it
for a fixed time, then collects Task Manager, workflow, triage, proposal and token usage metrics
into one results store so runs can be compared.

There are two kinds of run:

- **Capacity runs** (`--llm mock`) route every model tier, and Agent Builder's Fast models
  (`agent_builder_fast`), to the mock LLM server (`@kbn/security-mock-llm-server`) through an
  Elasticsearch inference endpoint, so calls take the same Kibana to Elasticsearch path EIS calls
  do. They show whether Task Manager and workflows keep up with a given alert rate, and how many
  Worker runs a day that rate produces, without LLM spend.
- **Cost runs** (`--llm eis`) leave the project on its default EIS models, at a low alert rate and
  for a short time. They measure tokens and dollars per Worker run with real tool calling
  behaviour, which the mock cannot reproduce. `collect` prices those tokens from the public
  Elastic Cloud catalog (`base_prices`: input, output, cache-read, cache-write; thinking billed as
  output; `>200k` / `>272k` tiers chosen from average prompt size so tiered models are not $0) and
  writes `estimated_cost_usd` plus an `estimated_cost_summary` row (per-alert and per-Worker-run).
  Mock rows stay a prompt-size / call-count signal only (`cost_estimate_kind: prompt_size_signal`).
  Calls in a capacity run that still bypass the mock keep their real model id and are
  priced, so a capacity run's summary `estimated_cost_usd` is the real spend that leaked past the
  mock. Agent Builder conversation titles used to be one (elastic/kibana#311482) until Fast models
  was pinned too.

Cost per day is the Worker runs per day from a capacity run times the cost per run from a cost run,
for Alert Triage only. Past Triage, a capacity run's Worker runs come from fixed choices in the mock
rather than from the data: about 2% of alerts become false positive proposals, every Attack
Discovery batch gets up to three attacks, and Rule Tuning always proposes an exception. A capacity
run therefore predicts Triage volume, and whether Task Manager and workflows keep up, but not how
often the other Workers run.

## Running

```sh
node x-pack/solutions/security/packages/kbn-alertzero-perf/scripts/run.cjs up --llm mock --triggers-per-second 1 --finish-within 24h
node x-pack/solutions/security/packages/kbn-alertzero-perf/scripts/run.cjs collect --run-id az-perf-20261210-153000 --drain 5m
node x-pack/solutions/security/packages/kbn-alertzero-perf/scripts/run.cjs down --run-id az-perf-20261210-153000
```

`up` writes `target/alertzero_perf/<run id>/manifest.json` as soon as the project exists, so `down`
works even if a later step fails. Run ids are at most 40 lowercase letters, digits and hyphens, and
`up` refuses a run id whose run has not been torn down. The manifest holds no credentials: without
`ALERTZERO_PERF_TARGET_API_KEY`, `up` and `collect` reset the project's internal credentials, which
ends any other session or run using them, so set the key when others share the project. `collect`
can run more than once, for example
every few hours during a long run; every row carries the run id, LLM mode, trigger rate, Kibana
image and window. Pass `--drain 5m` (or `30s` / `1h`) so `collect` waits for in-flight Worker
batches after Geneve stops before querying. `workflow_runs` rows count `completed`, `failed`,
`skipped`, `cancelled` and `running`, and add `workflow_id_canonical` so legacy ids (for example
`system-security-alert-analysis` → `system-security-floor-alert-analysis`) line up with current
Worker paths. Use `mergeWorkflowRunsByCanonicalId` from `src/collect/workflow_id_map.ts` when
comparing an older baseline NDJSON to a new run.

To set up a stack the runner did not create, pass its URLs. No Cloud API key is needed, and `down`
leaves the stack running. Geneve runs on obvious-controller, so it cannot reach a local stack; use
`--skip-load` there.

### Authentication

Serverless Kibana only creates the Worker service accounts for a UIAM credential (`essu_…`), and
refuses basic auth with "Provided credential is not compatible with UIAM". The runner therefore
authenticates Kibana and Elasticsearch separately:

- With `ALERTZERO_PERF_TARGET_API_KEY` set, both get `Authorization: ApiKey <key>`. On QA this is a
  Cloud API key granted Cloud, Elasticsearch and Kibana API access to the project.
- Otherwise Elasticsearch gets basic auth: the reset internal credentials for a project the runner
  created, or `ALERTZERO_PERF_TARGET_USERNAME` and `ALERTZERO_PERF_TARGET_PASSWORD` for an existing
  target. Kibana gets the same, except on a local target, where the runner logs in through the
  mock IdP as `admin`, as Scout does.

### Local serverless stack

Service accounts are off by default in serverless and AlertZero is a Complete tier feature, so
start Kibana with both:

```sh
node scripts/es serverless --projectType security
node scripts/kibana --dev --serverless=security --xpack.security.serviceAccounts.enabled=true \
  '--xpack.securitySolutionServerless.productTypes=[{"product_line":"security","product_tier":"complete"},{"product_line":"endpoint","product_tier":"complete"},{"product_line":"cloud","product_tier":"complete"}]'
node x-pack/solutions/security/packages/kbn-security-mock-llm-server/scripts/start.cjs --port 8090 --host 0.0.0.0
```

Local serverless Elasticsearch serves HTTPS with the dev CA, which Node has to trust:

```sh
export NODE_EXTRA_CA_CERTS=src/platform/packages/shared/kbn-dev-utils/certs/ca.crt
export ALERTZERO_PERF_TARGET_USERNAME=elastic_serverless ALERTZERO_PERF_TARGET_PASSWORD=changeme
export ALERTZERO_PERF_MOCK_LLM_URL=http://host.docker.internal:8090/v1/chat/completions
export ALERTZERO_PERF_MOCK_LLM_API_KEY=<the key the mock was started with>
node x-pack/solutions/security/packages/kbn-alertzero-perf/scripts/run.cjs up --skip-load \
  --kibana-url http://localhost:5601 --es-url https://localhost:9200
```

Elasticsearch calls the mock through the inference endpoint, and local serverless Elasticsearch
runs in Docker, hence `host.docker.internal` and the mock's `--host 0.0.0.0`. With
`--mock-route connector`, Kibana calls the mock and `http://127.0.0.1:8090` works.

If `config/kibana.dev.yml` sets `server.basePath` without `server.rewriteBasePath: true`, every
Worker step that calls Kibana answers 404: the workflow engine sends its calls with the base path
straight to the server, which expects a proxy to have stripped it. Set `server.rewriteBasePath:
true` alongside it, or remove the base path.

`up` can run again against the same target: it recreates the mock inference endpoint, reuses the
mock connector and service accounts, and skips advanced settings a `uiSettings.overrides` entry
pins.

`up` does the following:

1. Creates the project through the Cloud serverless API (optionally with `--kibana-image` to test a
   PR build) and waits for it to initialize.
2. Enables AlertZero, alert analysis (Alert Triage refuses to run without it), Attack Discovery
   workflows (generation fails in every batch without it), Context Engine (Rule Coverage records
   its decisions there) and token usage tracking.
3. For mock runs, deploys the run's own mock LLM (see below) unless `ALERTZERO_PERF_MOCK_LLM_URL`
   names one, creates the `alertzero-perf-mock-llm` Elasticsearch inference endpoint (`openai`
   service, the mock's URL and key) for it, and pins the efficient, balanced, frontier and
   template tiers, and Agent Builder's Fast models, to it. `--mock-route connector` creates a
   `.gen-ai` connector instead, which leaves Elasticsearch out of the LLM path; that connector type
   is deprecated. Result rows record the route as `mock_route`. An EIS run on an existing stack
   instead removes the tier and default connector assignments an earlier mock run left pointing
   at the mock, so its calls reach EIS.
4. Installs the prebuilt rules and enables up to 500 KQL and EQL rules, the ones Geneve can trigger.
5. Creates each Worker's service account and enables the Worker, with short-run schedule overrides
   (Alert Triage `1m`; Attack Discovery, Rule Coverage and Rule Tuning `15m`). At its `24h`
   default Attack Discovery, and the FP/TP review it starts per attack, would never run in a perf
   window. Continuous Threat Hunt is left out because serverless refuses to enable it.
6. Creates an Elasticsearch API key, stores it as a new version of the Geneve Secret Manager secret,
   and starts Geneve through obvious-controller with `obc execute`. The key expires six hours after
   `--finish-within` (never, with `never`). The secret version goes into the manifest before obc
   starts, and the execution id after, so `down` can cancel Geneve before deleting the project.

`down` cancels Geneve, deletes the mock LLM service, destroys both API key versions, and deletes the
project if the runner created it, which takes the Geneve key with it. On an existing stack it
invalidates the Geneve key instead. A failed step is logged and the rest still run; the manifest
records the steps that succeeded and `down` exits non-zero. Running `down` again retries only the
failed steps, and once every step has succeeded it skips the run.

### The mock LLM

Each mock run gets its own Cloud Run service, `<run id>-mock-llm` in `us-central1`, so its
latency settings and `/_mock/stats` belong to that run alone, and nothing is exposed to the
internet between runs. `up` generates a fresh API key, adds it as a version of
`ALERTZERO_PERF_MOCK_LLM_SECRET`, and deploys with the key pinned to that version, so concurrent
runs never read each other's keys. The service:

- runs the image in `ALERTZERO_PERF_MOCK_LLM_IMAGE`, pushed to the `alertzero-perf` Artifact
  Registry repository, as `alertzero-mock-llm@<gcp project>`, a service account with no project
  roles that can only read the mock's secret;
- allows unauthenticated calls, because Elasticsearch inference endpoints and Kibana connectors
  cannot authenticate to Google; the API key, required on every route but `/health`, is the access control;
- runs on at most one instance and scales to zero, and carries the obc cost labels plus
  `alertzero_perf_run=<run id>`.

`--mock-latency-p50` and `--mock-latency-p95` set its response times, defaulting to 2 and 8
seconds. Result rows record them along with the image, so capacity runs stay comparable. The image
is built and pushed once per mock change:

```sh
node x-pack/solutions/security/packages/kbn-security-mock-llm-server/scripts/build_container.cjs
docker build --platform linux/amd64 -t <image> \
  x-pack/solutions/security/packages/kbn-security-mock-llm-server/target/container
docker push <image>
```

## Configuration

| Variable | Needed for |
| --- | --- |
| `ALERTZERO_PERF_CLOUD_API_KEY` | projects the runner creates; a Cloud API key for the QA organization |
| `ALERTZERO_PERF_TARGET_API_KEY` | optional; authenticates Kibana and Elasticsearch, see Authentication |
| `ALERTZERO_PERF_TARGET_USERNAME`, `ALERTZERO_PERF_TARGET_PASSWORD` | existing targets without an API key |
| `ALERTZERO_PERF_CLOUD_API_URL` | defaults to `https://console.qa.cld.elstc.co` |
| `ALERTZERO_PERF_MOCK_LLM_URL`, `ALERTZERO_PERF_MOCK_LLM_API_KEY` | optional; an already running mock LLM, such as a local one, instead of deploying one |
| `ALERTZERO_PERF_MOCK_LLM_IMAGE` | mock runs that deploy the mock; the pushed mock LLM image |
| `ALERTZERO_PERF_MOCK_LLM_SECRET` | defaults to `alertzero-perf-mock-llm-api-key`; the secret that holds each run's mock API key |
| `ALERTZERO_PERF_MOCK_LLM_SERVICE_ACCOUNT` | defaults to `alertzero-mock-llm@<gcp project>.iam.gserviceaccount.com` |
| `ALERTZERO_PERF_GENEVE_SECRET` | runs with load; a Secret Manager secret your obc principal can read |
| `ALERTZERO_PERF_GCP_PROJECT` | the GCP project that holds the secrets and the mock service; defaults to `sec-eng-prod` |
| `ALERTZERO_PERF_OBC_LABELS` | the cost labels obc requires on every execution; defaults to `division=engineering,org=security,team=alertzero-common-layer,project=alertzero-perf` |
| `ALERTZERO_PERF_OBC_REMOTE` | defaults to `obc`, the built-in `https://obc.estc.dev` remote |
| `ALERTZERO_PERF_RESULTS_ES_URL`, `ALERTZERO_PERF_RESULTS_API_KEY` | optional; the long-lived results project |
| `ALERTZERO_PERF_RESULTS_INDEX` | defaults to `alertzero-perf-results` |

On Garrett's ElasticM4 machine the results cluster credentials live in the macOS keychain.
Load them before `collect` (never commit or print the values):

```sh
export ALERTZERO_PERF_RESULTS_ES_URL="$(security find-generic-password -s alertzero-perf-results-es-url -w)"
export ALERTZERO_PERF_RESULTS_API_KEY="$(security find-generic-password -s alertzero-perf-results-api-key -w)"
```

`collect` puts the `alertzero-perf-results` index template when it can, then indexes each row with a
deterministic `_id` derived from the run id, window, metric and the row's grouping columns (its
`STATS ... BY` columns, listed in `METRIC_ROW_KEYS`), so a re-collect of the same window
overwrites rows whose counts grew instead of double-counting. Expanding `--to` on a long run still writes new rows. The writer API key needs
`index`/`write` on `alertzero-perf-results*` for those overwrites (`create_doc` alone is not
enough). If the writer key cannot manage templates, apply `src/collect/results_template.ts` once
with the project admin password
(`security find-generic-password -s alertzero-perf-results-admin-password -w`).

Starting Geneve also needs `gcloud` and `obc` installed and logged in
(`gh auth setup-git && brew install elastic/obvious/obc`). Each obc user has its own
principal (`obc -r obc auth status -o json` reports it as `actor_gcp_identity.principal`), and that
principal needs `roles/secretmanager.secretAccessor` on the secret once. Each run references the
exact version `up` added, so runs with load can share the secret.

`--finish-within` takes a Go duration (`45m`, `24h`, `2d`) or `never`. A run with `never` keeps
generating until `down` cancels it. When the deadline passes, obc stops Geneve and reports the
execution as `failed` with `failure_reason: timeout`; that is the normal end of a timed run, and
`down` skips cancelling it.

## CI

The plan is an on-demand Buildkite pipeline with two builds per run, so no agent sits idle while
Geneve runs: one build runs `up` and uploads the manifest as an artifact, and a second build,
triggered when the run should end, downloads it and runs `collect` and `down`. Secrets come from
Vault in both builds. CI has its own obc principal, which needs its own one-time grant on the
secret.

## Open questions

- A rejected query is stored as an error row and does not end the collection. An index that does
  not exist yet, such as the token usage data stream before the first tracked call, counts as no
  rows. On QA, a Cloud API key with Admin on Security projects and Elasticsearch and Kibana API
  access creates the Worker service accounts and can run every query.
- Without an API key, a project the runner creates falls back to the reset internal credentials,
  which UIAM refuses for service accounts, so `up` stops at the Workers step.
- CPU and memory: serverless does not expose them to the project. Security Engineering
  Productivity is building a metrics source that will cover them; until it lands, runs record
  only the in-project metrics above.

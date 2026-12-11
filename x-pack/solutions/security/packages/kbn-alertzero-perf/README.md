# @kbn/alertzero-perf

Repeatable AlertZero performance runs on QA serverless, modelled on the 9.6 BC2/BC3 load test.
A run creates a fresh Security project, turns AlertZero and its Workers on, points Geneve at it
for a fixed time, then collects Task Manager, workflow, triage, proposal and token usage metrics
into one results store so runs can be compared.

There are two kinds of run:

- **Capacity runs** (`--llm mock`) route every model tier to the mock LLM server
  (`@kbn/security-mock-llm-server`). They show whether Task Manager and workflows keep up with a
  given alert rate, and how many Worker runs a day that rate produces, without LLM spend.
- **Cost runs** (`--llm eis`) leave the project on its default EIS models, at a low alert rate and
  for a short time. They measure tokens and dollars per Worker run with real tool calling
  behaviour, which the mock cannot reproduce.

Cost per day is the Worker runs per day from a capacity run times the cost per run from a cost run.

## Running

```sh
node x-pack/solutions/security/packages/kbn-alertzero-perf/scripts/run.cjs up --llm mock --triggers-per-second 1 --finish-within 24h
node x-pack/solutions/security/packages/kbn-alertzero-perf/scripts/run.cjs collect --run-id az-perf-20261210-153000
node x-pack/solutions/security/packages/kbn-alertzero-perf/scripts/run.cjs down --run-id az-perf-20261210-153000
```

`up` writes `target/alertzero_perf/<run id>/manifest.json` as soon as the project exists, so `down`
works even if a later step fails. The manifest holds no credentials: `collect` resets the
project's internal credentials when it needs them. `collect` can run more than once, for example
every few hours during a long run; every row carries the run id, LLM mode, trigger rate, Kibana
image and window.

To set up a stack the runner did not create, such as a local serverless one, pass its URLs. Its
credentials come from `ALERTZERO_PERF_TARGET_USERNAME` and `ALERTZERO_PERF_TARGET_PASSWORD`, no
Cloud API key is needed, and `down` leaves the stack running:

```sh
node x-pack/solutions/security/packages/kbn-alertzero-perf/scripts/run.cjs up --skip-load \
  --kibana-url http://localhost:5601 --es-url http://localhost:9200
```

Geneve runs on obvious-controller, so it cannot reach a local stack; use `--skip-load` there.

`up` does the following:

1. Creates the project through the Cloud serverless API (optionally with `--kibana-image` to test a
   PR build) and waits for it to initialize.
2. Enables AlertZero and token usage tracking.
3. For mock runs, creates an OpenAI compatible connector for the mock LLM and pins the efficient,
   balanced, frontier and template tiers to it.
4. Installs the prebuilt rules and enables up to 500 KQL and EQL rules, the ones Geneve can trigger.
5. Creates each Worker's service account and enables the Worker. Continuous Threat Hunt is left
   out because serverless refuses to enable it.
6. Creates an Elasticsearch API key, stores it as a new version of the Geneve Secret Manager secret,
   and starts Geneve through obvious-controller with `obc execute`. The execution id goes into the
   manifest so `down` can cancel Geneve before deleting the project.

## Configuration

| Variable | Needed for |
| --- | --- |
| `ALERTZERO_PERF_CLOUD_API_KEY` | every command; a Cloud API key for the AlertZeroQA organization |
| `ALERTZERO_PERF_CLOUD_API_URL` | defaults to `https://console.qa.cld.elstc.co` |
| `ALERTZERO_PERF_MOCK_LLM_URL`, `ALERTZERO_PERF_MOCK_LLM_API_KEY` | mock runs; a mock LLM the project can reach |
| `ALERTZERO_PERF_GENEVE_SECRET` | runs with load; a Secret Manager secret your obc principal can read |
| `ALERTZERO_PERF_GCP_PROJECT` | the GCP project that holds that secret; defaults to `sec-eng-prod`, but any project works |
| `ALERTZERO_PERF_OBC_LABELS` | the cost labels obc requires on every execution; defaults to `division=engineering,org=security,team=alertzero-common-layer,project=alertzero-perf` |
| `ALERTZERO_PERF_OBC_REMOTE` | defaults to `obc`, the built-in `https://obc.estc.dev` remote |
| `ALERTZERO_PERF_RESULTS_ES_URL`, `ALERTZERO_PERF_RESULTS_API_KEY` | optional; the long-lived results project |
| `ALERTZERO_PERF_RESULTS_INDEX` | defaults to `alertzero-perf-results` |

Starting Geneve also needs `gcloud` and `obc` installed and logged in
(`go install github.com/elastic/obvious-controller/cmd/obc@latest`). Each obc user has its own
principal (`obc -r obc auth status -o json` reports it as `actor_gcp_identity.principal`), and that
principal needs `roles/secretmanager.secretAccessor` on the secret once. The run references the
secret without a version, so obc reads whichever version `up` added last; one secret therefore
supports one run with load at a time.

`--finish-within` takes a Go duration (`45m`, `24h`, `2d`) or `never`. A run with `never` keeps
generating until `down` cancels it.

## CI

The plan is an on-demand Buildkite pipeline with two builds per run, so no agent sits idle while
Geneve runs: one build runs `up` and uploads the manifest as an artifact, and a second build,
triggered when the run should end, downloads it and runs `collect` and `down`. Secrets come from
Vault in both builds. CI has its own obc principal, which needs its own one-time grant on the
secret.

## Open questions

- Whether `POST /internal/security/service_account` accepts the reset internal credentials on
  serverless, or needs a session.
- Whether ES|QL over `.kibana-event-log-*`, `.workflows-executions` and
  `.kibana-inference-token-usage` is allowed with those credentials on serverless. A rejected query
  is stored as an error row and does not end the collection.
- The mock LLM is to be hosted permanently on Cloud Run, so any test can point a connector at it;
  until then `ALERTZERO_PERF_MOCK_LLM_URL` can point at any host the project can reach.
- CPU and memory: serverless does not expose them to the project. Security Engineering
  Productivity is building a metrics source that will cover them; until it lands, runs record
  only the in-project metrics above.

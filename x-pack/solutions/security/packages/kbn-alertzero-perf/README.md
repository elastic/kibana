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
   and starts Geneve through obvious-controller with `obc execute`.

## Configuration

| Variable | Needed for |
| --- | --- |
| `ALERTZERO_PERF_CLOUD_API_KEY` | every command; a Cloud API key for the AlertZeroQA organization |
| `ALERTZERO_PERF_CLOUD_API_URL` | defaults to `https://console.qa.cld.elstc.co` |
| `ALERTZERO_PERF_MOCK_LLM_URL`, `ALERTZERO_PERF_MOCK_LLM_API_KEY` | mock runs; a mock LLM the project can reach |
| `ALERTZERO_PERF_GENEVE_SECRET` | runs with load; a secret Geneve can already read |
| `ALERTZERO_PERF_GCP_PROJECT` | defaults to `sec-eng-prod` |
| `ALERTZERO_PERF_RESULTS_ES_URL`, `ALERTZERO_PERF_RESULTS_API_KEY` | optional; the long-lived results project |
| `ALERTZERO_PERF_RESULTS_INDEX` | defaults to `alertzero-perf-results` |

Starting Geneve also needs `gcloud` and `obc` installed and logged in
(`go install github.com/elastic/obvious-controller/cmd/obc@latest`). Granting the Geneve principal
access to the secret is a one-time step, so one secret supports one run with load at a time.

## CI

The plan is an on-demand Buildkite pipeline with two builds per run, so no agent sits idle while
Geneve runs: one build runs `up` and uploads the manifest as an artifact, and a second build,
triggered when the run should end, downloads it and runs `collect` and `down`. Secrets come from
Vault in both builds.

## Open questions

- Whether `POST /internal/security/service_account` accepts the reset internal credentials on
  serverless, or needs a session.
- Whether ES|QL over `.kibana-event-log-*`, `.workflows-executions` and
  `.kibana-inference-token-usage` is allowed with those credentials on serverless. A rejected query
  is stored as an error row and does not end the collection.
- Where the mock LLM runs: as an obvious-controller chart next to Geneve, or another reachable host.
- How to stop a Geneve execution early, and which duration formats `finish_within` accepts.
- CPU and memory: serverless does not expose them to the project, so they need a source outside it.

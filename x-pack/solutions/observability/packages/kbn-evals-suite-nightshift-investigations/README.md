# @kbn/evals-suite-nightshift-investigations

Evaluation suite for [Nightshift investigations](../../plugins/nightshift_investigations).

Locally, the trace-only eval runs by default when sandbox credentials are available. It runs the
real manual investigation workflow on file-based or stored questions and persists its report,
conversation and full agent trace. `NIGHTSHIFT_DATASETS` selects the other evals. CI runs the
[Customer-0 stored datasets](#customer-0-stored-datasets) and the
[ORCA benchmark](#orca-benchmark), each on its own Scout server.

The [shared investigation judge registry](../kbn-nightshift-investigation-evaluators/README.md) lists the judges available to the runtime and the offline investigation suite.

Investigation evals grade each run with five RCA judges and an `execution_success` score. A run
that ends without a conclusion scores 0 there but doesn't fail the eval on its own; the eval fails
when fewer than 80% of runs complete.

## Running the suite

```bash
node scripts/evals start --suite nightshift-investigations
```

`start` brings up Elasticsearch, Kibana and EDOT, then runs the suite. Later runs reuse those
services, so iteration is fast. Use `node scripts/evals run --suite nightshift-investigations`
when they are already up.

### Serverless by default

The suite runs against a local **serverless observability** Scout cluster (`scoutArch` /
`scoutDomain` in its [`evals.suites.json`](../../../../../.buildkite/pipelines/evals/evals.suites.json)
entry), locally and in CI. Serverless Elasticsearch runs in Docker, so Docker must be running;
Kibana starts with `--serverless=oblt` on `5620`. To run on stateful instead:

```bash
node scripts/evals start --suite nightshift-investigations --scout-arch stateful
```

Switching arch restarts Scout.

Serverless Elasticsearch always binds transport ports `9300`–`9302`. A development Elasticsearch started with `yarn es snapshot` (as the `local` profile below needs) also takes `9300`, so give it another transport port: `yarn es snapshot --license trial -E transport.port=9400`.

### Choosing where scores are recorded

The `--profile` flag decides which cluster records the run. Refer to [`--profile` in the `@kbn/evals` README](../../../../platform/packages/shared/kbn-evals/README.md#profiles) for the full list of profiles and how each one resolves its credentials. The two that matter most here:

| Goal                                 | Command                                                                          |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| Keep scores on your own machine      | `node scripts/evals start --suite nightshift-investigations --profile local`     |
| Publish scores to the golden cluster | `node scripts/evals start --suite nightshift-investigations --profile dev-vault` |

`dev-vault` publishes to the golden cluster, which is what the weekly pipeline writes to and what the dashboards read, so use it when a run needs to be comparable against the weekly baseline. It reads its credentials from Vault at runtime, handling the login itself and opening a browser if your Vault session has expired.

`local` records scores on your own development Elasticsearch and Kibana, so start those yourself before running the suite. Both stay in the foreground, so each needs its own terminal, and the suite then runs in a third:

```bash
# terminal 1
yarn es snapshot --license trial -E transport.port=9400   # Elasticsearch on localhost:9200

# terminal 2
yarn start                         # Kibana on localhost:5601
```

`start` will not launch them for you. It brings up a separate Scout cluster on `9220` and `5620` for the suite to run against, and leaves your development instance alone. Omitting `--profile` prompts for a destination instead.

For model and judge selection, `--grep` and repetitions, see [running evals locally](../../../../platform/packages/shared/kbn-evals/README.md#11-getting-started-locally). In CI, the judge of both Customer-0 shards (`customer0-golden` and `customer0-connector-probes`) is pinned to `eis-openai-gpt-6-sol`, the model the online evals judges use; a `models:judge:` label doesn't change it. A run filtered with `EVAL_GREP` drops the shards, so pass `EVAL_CONNECTOR_ID=eis-openai-gpt-6-sol` with it. Pass it locally with `--judge`. The suite overrides no other flags.

## Trace-only investigations

This selection runs code in the shared sandbox-api on GCP. Its credentials are already in the dev
Vault, so run with `--profile dev-vault` and there is nothing to configure:

```bash
# Unset NIGHTSHIFT_DATASETS runs this eval
node scripts/evals start \
  --suite nightshift-investigations --profile dev-vault \
  --model eis-anthropic-claude-5-5-sonnet \
  --judge eis-openai-gpt-6-sol
```

The suite owns its sandbox wiring through the `scoutHook` in its
[`evals.suites.json`](../../../../../.buildkite/pipelines/evals/evals.suites.json) entry,
[`scout/scout_hook.sh`](scout/scout_hook.sh). The hook reads the `sandbox` block and exports the
`SANDBOX_*` variables plus `SANDBOX_KIBANA_CONFIG`, which tells the `evals_nightshift_investigations`
Scout config set to load [`scout/kibana.sandbox.yml`](scout/kibana.sandbox.yml). Kibana resolves the
`${SANDBOX_*}` references in that file from its environment, so API keys never reach disk or
process arguments. The hook needs `jq`.

The `sandbox` and `nightshift` blocks live in the suite's own Vault secret (`"vaultSecret":
"nightshift"`), separate from the general `@kbn/evals` config that every other suite reads, so
rotating them cannot break other suites:

| Where                 | Hook input                                                       |
| --------------------- | ---------------------------------------------------------------- |
| CI (`run_suite.sh`)   | `kv/ci-shared/kbn-evals/nightshift` in the ci-prod Vault         |
| `--profile dev-vault` | `secret/kibana-issues/dev/kbn-evals/nightshift` in the dev Vault |
| Other profiles        | The profile's `config.<profile>.json` (see below)                |

#### Rotating Nightshift secrets

Retrieve the secret into the gitignored [`vault/config.json`](vault/config.example.json), edit it, and upload it. Upload runs this suite's hook on the file first and refuses a config the hook rejects. Each upload replaces the whole secret, so always retrieve first. See [updating Vault config](../../../../platform/packages/shared/kbn-evals/README.md#ci-ops) for logging in to each Vault.

```bash
# dev Vault (dev-vault profile)
node x-pack/platform/packages/shared/kbn-evals/scripts/vault/retrieve_secrets.js --vault dev --suite nightshift-investigations
node x-pack/platform/packages/shared/kbn-evals/scripts/vault/upload_secrets.js --vault dev --suite nightshift-investigations

# ci-prod Vault (CI)
node x-pack/platform/packages/shared/kbn-evals/scripts/vault/retrieve_secrets.js --vault ci-prod --suite nightshift-investigations
node x-pack/platform/packages/shared/kbn-evals/scripts/vault/upload_secrets.js --vault ci-prod --suite nightshift-investigations
```

#### Other profiles or a different sandbox

A profile backed by a local config file (for example `--profile local`, reading
`scripts/vault/config.local.json` in `@kbn/evals`) needs its own `sandbox` block:

```json
"sandbox": {
  "apiKey": "...",
  "url": "https://sandbox-api.example.com:443"
}
```

Kibana connects to `url` over TLS and authenticates with the API key; without a port, `https`
defaults to 443. A sandbox that requires mTLS also needs
`"ssl": { "certificate", "key", "certificateAuthorities" }` as PEM **file paths** (`certificate` and
`key` together; inline PEM contents are ignored).

Alternatively, export the variables yourself, for example to point at a sandbox you run locally:
`SANDBOX_API_KEY`, and `SANDBOX_API_URL` or `SANDBOX_API_HOST` / `SANDBOX_API_PORT` (default
`localhost:9090`; the probe port is not the gRPC endpoint), plus `SANDBOX_CLIENT_CERT_PATH` /
`SANDBOX_CLIENT_KEY_PATH` / `SANDBOX_CA_CERT_PATH` for mTLS. Profile values, including the
profile's address in either form, take precedence over exported ones. The hook fails early if a
PEM file is not readable. A self-hosted sandbox must allow sandbox-api
to reach its containers; leave sandbox-service's `WORKSPACE_SNAPSHOT_*` settings unset for isolated
conversations.

Set `SANDBOX_MAX_CONCURRENT_SESSIONS` on a self-hosted sandbox-api process to support the run
(for example, 64 for a 61-example, concurrency-16 run). Its default pool holds only ten active
sessions; Kibana Task Manager capacity does not resize it. Restart sandbox-api after active runs
finish and verify concurrent commands can allocate before launching a larger dataset.

#### What the run does

Investigations only run as the Nightshift agent service account, so the eval first creates the
account's roles on stateful (`ensureNightshiftServiceAccountRoles`), finds or creates the accounts
(`ensureNightshiftServiceAccounts`, as the app's setup step does), and sets up the space with `POST /internal/nightshift/investigations/service_account/_enable` (idempotent; the eval
user holds `manage_security`). The `evals_nightshift_investigations` config set turns on
`xpack.security.serviceAccounts.enabled`. Nightshift allows five manual investigations a day by
default and the eval starts one per example, so it turns the daily investigation limits off with
`PUT /internal/nightshift/investigation_quotas` (`enabled: false`), as an admin
would on the Nightshift settings page. The setting stays on that stack.

The native framework still requires an evaluation endpoint in its configuration; the command
reuses the target endpoint for that metadata. This suite never invokes an LLM evaluator or judge.
The CODE evaluator `ungraded_placeholder` always returns one, uses neutral direction, and states
that no quality evaluation was performed. Execution errors, missing reports, incomplete traces, missing
examples or missing persisted scores fail independent acceptance checks even if that score is one.
Recovered tool errors remain visible in the evidence. Trace acceptance checks their complete
payloads, including model calls rejected by schema validation before tool execution.
The bundled synthetic cases also require a successful sandbox command (exit code zero), so an
unavailable sandbox cannot pass acceptance. The calculation output and investigation answer stay
ungraded; this fixture-specific execution check does not apply to custom files or stored datasets.

The default [synthetic file](evals/investigation/synthetic.json) contains two public fictional
incidents. Their questions contain all evidence and request a sandbox calculation, so no telemetry
connector, Elasticsearch identity, customer dataset, reference answer or snapshot is required.
The selected model runs the product manual-investigation route; the runner polls the shared
investigations API (`GET /internal/investigations/investigations/{id}`) until no agent works on the
investigation, and reads what it recorded (summary, verdict, severity, hypotheses, impact, proposed
actions) and its conversation. Scores store the report, execution status, conversation
round count, and investigation/conversation/trace identifiers. Conversation rounds and tool payloads
stay in the product conversation and full agent traces rather than being duplicated in each score,
whose ingestion request has a 5 MiB limit. Acceptance fetches the saved conversation separately and
checks every round against the exported trace. Each score links the agent's conversation trace;
the placeholder has a separate evaluator trace.

Reports above 512 KiB are represented in the score by their summary, conclusion and severity,
with `report_truncated: true`; summary and conclusion are limited to 10,000 characters in that
fallback. Full report evidence remains available through the investigation and agent trace.
Independently, error text above 10,000 characters keeps that prefix plus a truncation marker and
remains an execution failure. Ordinary reports are preserved unchanged.

The `evals_nightshift_investigations` server config extends `evals_tracing` whenever the hook
exports sandbox credentials. Otherwise it is plain `evals_tracing`, which only the Wiki optimizer
replay can run on. It enables the investigation engine, its `nightshift.enabled` feature flag
and sandbox, pauses online evals (`nightshift.onlineEvals.paused`) so investigations are judged
only by the suite, disables Wiki and Semantic Memory unless [knowledge switches](#knowledge-switches)
turn them on, and exports full Agent Builder payloads (user messages, system
instructions, responses, tool arguments/results and conversation IDs) to the profile's configured
destination. Trace-exporter headers and connector credentials reach Kibana through
environment references in committed YAML, without generated secret files or credential arguments.
Full payloads have the destination's access controls; use synthetic questions or data
you are allowed to export there. Existing sandbox connector authorization remains unchanged.

To run another file with the same loader and task:

```bash
NIGHTSHIFT_DATASETS=trace-only NIGHTSHIFT_EXAMPLES_FILE=/absolute/path/examples.json \
  node scripts/evals run --suite nightshift-investigations --profile dev-vault \
  --model eis-anthropic-claude-5-5-sonnet --judge eis-openai-gpt-6-sol
```

```json
{
  "dataset": "nightshift/my-traces",
  "examples": [
    {
      "input": {
        "question": "Investigate this fictional incident using the evidence supplied here..."
      },
      "metadata": { "case_id": "synthetic-incident-1" }
    }
  ]
}
```

The file must contain 1–1,000 examples with distinct nonempty `metadata.case_id` values and
nonempty questions within the product's 10,000-character limit. Dataset names must start with
`nightshift/`; the native executor upserts this owned dataset. Optional `output` labels, additional
input/metadata fields, file `description` and `tags` are preserved. Questions alone reach the
investigator; labels and metadata do not. `NIGHTSHIFT_EXAMPLES_FILE` defaults to the committed
synthetic fixture. No golden-source derivation or LangSmith identifier is needed.
Tags must satisfy the shared dataset API schema, including its 64-character limit and 20-tag
total after adding the required `nightshift` and `ungraded` tags.

Acceptance verifies expected example/repetition coverage, one persisted placeholder per run,
completed investigations, saved report/conversation identifiers, complete linked agent traces,
and no LLM calls in the evaluator traces. The terminal prints experiment, dataset, case,
investigation, conversation and trace IDs for sharing. Inspect them in the evaluations UI under
`/app/management/ai/evals/experiments/<experiment-id>`; per-example links add
`?dataset_id=<dataset-id>&example_id=<example-index>&trace_id=<agent-trace-id>`.
Historical full-grader runs are not acceptance evidence for this runner. Graders, native trace
metrics, automatic provisioning and generalized CI defaults are deferred.

`evals start` restarts Scout automatically when connectors, the server config set,
`TRACING_EXPORTERS` or any variable the hook exports changes. Switching `NIGHTSHIFT_DATASETS` needs
no restart: whenever sandbox credentials are present, Scout starts with the investigation engine
and sandbox.

Use `evals run` to repeat a run with unchanged startup settings. Without sandbox credentials (for
example a profile that has no `sandbox` block), an unset `NIGHTSHIFT_DATASETS` fails before any
test runs.

## Stored investigation datasets and concurrency

Select an existing evaluations dataset by its exact name in the evaluations UI:

```bash
NIGHTSHIFT_DATASET_NAME='<dataset-name>' \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault --repetitions 1 \
  --model eis-anthropic-claude-5-5-sonnet \
  --judge eis-openai-gpt-6-sol
```

`NIGHTSHIFT_DATASET_NAME` selects trace-only investigations when `NIGHTSHIFT_DATASETS` is unset.
It reads the dataset from the results profile's Kibana, in the first `--space-ids` Space (default: `default`). It preserves the original dataset
and example IDs, labels, tags and metadata through `trustUpstreamDataset`. The existing runner
upserts the fetched dataset before running; skipping that write is a separate framework follow-up. Its examples
must satisfy the same question and distinct `case_id` requirements as a file. Do not combine it
with `NIGHTSHIFT_EXAMPLES_FILE`. The dataset's data source still needs the sandbox credentials and
a [connector set](#connector-sets); selecting a dataset does not provision its source data.

The investigation spec sets the existing `runExperiment` concurrency option to **16**. Its
Scout config reserves **21 normal-task slots** (42 raw cost units): sixteen for investigation
workflows and five for background work. The workflow executes its agent inline, without a second
Task Manager task. The spec uses the same concurrency constant for trace checks and for calculating
the timeout from example/repetition batches and the 20-minute investigation deadline, with two
additional minutes per batch for trace ingestion.

To change parallelism, edit the spec's concurrency constant and ensure the Scout config and
sandbox pool have sufficient capacity. Restart Scout after changing its capacity. Dataset
selection alone does not restart Scout. `run` and `start --skip-server` use your existing stack,
whose Task Manager capacity you must configure yourself. Wait for any active eval to finish before
restarting a shared local stack.

## Customer-0 stored datasets

[`src/datasets/stored_datasets.ts`](src/datasets/stored_datasets.ts) lists the stored datasets
[CI](#ci) runs. Each entry names a dataset on the evaluations cluster by its exact `name`, the eval
that scores it and the CI shard that runs it:

| Id                  | Shard                        | Eval            | Dataset                           |
| ------------------- | ---------------------------- | --------------- | --------------------------------- |
| `golden`            | `customer0-golden`           | investigation   | `ns-investigation-golden-2710`    |
| `connector-elastic` | `customer0-connector-probes` | connector-probe | `nightshift/ns-connector-elastic` |
| `recovery`          | none yet (opt-in)            | recovery        | `ns-recovery-round-1811`          |

Golden cuts are named `ns-investigation-golden-DDMM`, after the cut date: `2710` is 27 October.
CI runs one pinned cut, so PR, weekly and daily scores share a baseline, and a newer cut on the
evaluations cluster changes nothing until the entry is updated. Scores are attributed to the
dataset name, so each cut is its own series in the dashboards.

Golden cuts must carry the `customer0` tag (`requiredTags`), which applies the Customer-0 custom
context, the retrospective guardrail and the [sandbox egress rules](#sandbox-egress) for cloning
Elastic's repositories. A dataset without it fails the run before any
investigation starts.

### Running a new golden cut in CI

1. Check the cut on the evaluations cluster: its name, its `customer0` tag, and that its examples
   are investigation questions with distinct `metadata.case_id` values.
2. Change the `golden` entry's `name` in
   [`src/datasets/stored_datasets.ts`](src/datasets/stored_datasets.ts), the table above, and
   `regressionGate.dataset` in `evals.suites.json` (a test keeps the two in sync).
3. Run it locally the way CI does. `NIGHTSHIFT_DATASETS` takes the entry's id, so this loads the
   new name and checks its tag:

   ```bash
   NIGHTSHIFT_DATASETS=golden \
     node scripts/evals start --suite nightshift-investigations --profile dev-vault --repetitions 1 \
     --model eis-anthropic-claude-5-5-sonnet --judge eis-openai-gpt-6-sol
   ```

4. Open a PR with the `evals:nightshift-investigations` label, so CI scores the new cut on the PR
   too. `main` has no baseline for the new cut yet, so the [regression gate](#pr-evals-gate) reports
   that PR as inconclusive and doesn't block it.
5. After the merge, the next daily and weekly builds run the new cut. Its scores start a new
   series, so compare runs within one cut, not across cuts.

To run a different stored dataset in CI as well, add an entry naming its shard, and add that shard
to `evals.suites.json` if it is new. An entry without a `shard` is opt-in only. Each entry's id is also a `NIGHTSHIFT_DATASETS` selector,
opt-in like `connector-probe`.

Both datasets query the Customer-0 cluster live, so they run with the `default`
[connector set](#connector-sets). Selecting them without it fails before any test runs, since
without a connector the investigations would run without telemetry and score low instead of
failing.

### Alert-recovery rounds

`ns-recovery-round-1811` scores the round that follows an alert's recovery, so a change to the
recovery prompt can be compared on the same cases. Each example holds the investigation's earlier
round (`input.question` and `input.prior_response`), optionally that round's tool calls with bounded
results (`input.prior_steps`, each `{ tool_id, params, result, note? }`), and the alert's identifiers
(`input.alert`, whose `recoveredAt` must be a real date). [`compose.ts`](evals/recovery/compose.ts)
builds the recovery prompt from the branch under test when the run starts, so the stored dataset never
pins a prompt, and the file is rejected on load if a case would compose to a message over the start
route's 10,000-character limit. The earlier round (request, numbered steps, answer) goes to the
investigator as `context.earlier_round`, because it does not fit in that message; the eval cannot
write a native two-round conversation.

The `customer0-recovery` tag holds the agent to evidence from within an hour of the recovery, and
forbids it chat and incident records. Because those records are off limits here, the eval's
evidence-families judge leaves that family out; the online judge, in production, counts it.
`rca_anti_leakage` is excluded from this eval: it scores evidence after the recovery as leakage,
which the guardrail's extra hour allows and a recovery round is meant to read.

The examples hold customer telemetry, so they are not in the repository. The dataset file is JSON
with the shape the run validates:

```json
{
  "description": "What the cases are, for the dataset list.",
  "tags": ["nightshift", "customer0-recovery"],
  "examples": [
    {
      "input": {
        "question": "<the earlier round's request>",
        "prior_response": "<the earlier round's answer>",
        "prior_steps": [{ "tool_id": "nightshift_sandbox_bash", "params": {}, "result": "" }],
        "alert": { "alertUuid": "…", "alertId": "…", "recoveredAt": "2026-11-12T09:17:53.302Z" }
      },
      "metadata": { "case_id": "recovery-…" }
    }
  ]
}
```

`tags` must include `customer0-recovery` and every `case_id` must be distinct. Register or refresh the
dataset by running the eval once with the examples file, and score it later without the file:

```bash
# register (upserts the dataset under its name)
NIGHTSHIFT_DATASETS=recovery NIGHTSHIFT_RECOVERY_EXAMPLES_FILE=/path/to/ns-recovery-round-1811.json \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault --repetitions 1 \
  --model eis-anthropic-claude-5-5-sonnet --judge eis-openai-gpt-6-sol

# score the stored dataset
NIGHTSHIFT_DATASETS=recovery \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault --repetitions 3 \
  --model eis-anthropic-claude-5-5-sonnet --judge eis-openai-gpt-6-sol
```

The cases carry no reference answers, so the reference-based RCA judges skip them. The recovery
judges (`causal_checklist`, `root_cause_evidence` and `evidence_families`) share their assessments with
the online evals and run on every case, next to execution success and tool-call health.

#### Production replay

`ns-recovery-production-1811` replays recovery rounds the production agent already ran, with the same
recovery judges, so a prompt can be compared with what production did. No investigation runs, and the
examples come from `NIGHTSHIFT_RECOVERY_PRODUCTION_FILE`, never the repository. Each example holds the
recovery message in `input.question` and the round in `input.production`:
`{ "steps": [{ "tool_id", "params", "result" }], "conclusion": "…", "summary"?: "…", "severity"?: "low" | "medium" | "high" | "critical" }`.
The file has the same envelope as above.

```bash
NIGHTSHIFT_DATASETS=recovery-production \
  NIGHTSHIFT_RECOVERY_PRODUCTION_FILE=/path/to/ns-recovery-production-1811.json \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault --repetitions 1 \
  --model eis-anthropic-claude-5-5-sonnet --judge eis-openai-gpt-6-sol
```

## PR evals gate

PRs that change the investigation harness get a failing `evals gate` check until they have one of
these labels ([how the gate works](../../../../platform/packages/shared/kbn-evals/README.md#requiring-an-evals-decision-on-prs)):

- `evals:nightshift-investigations` runs the suite on Sonnet 5.5.
- `evals:skip` skips it.

A run fails the check only if `goal_pass` on the golden cut drops by 0.10 or more with p < 0.05
against `main`. Fix it, or add `evals:accept-regression`. Infra problems and stale baselines never
fail it. The check is advisory until the gate is calibrated, so it doesn't stop a merge on its own.

The gated paths are `requireDecisionOnPaths` in
[`evals.suites.json`](../../../../../.buildkite/pipelines/evals/evals.suites.json): all of the
Nightshift plugin's `server` and `common` folders, minus plumbing such as routes, telemetry and
saved objects, plus the agent-facing parts of `agentic_investigations`. New folders are gated by
default. Only exclude a folder that holds no prompts or agent logic; a config test fails if an
exclude hides a prompt file.

<details>
<summary>Calibrating the gate</summary>

The golden cut has 15 examples, so the thresholds are unverified until the gate is backtested on
consecutive daily runs. Compare newer run first, with a large baseline age, since age is measured
against today:

```bash
# EVAL_KBN_URL and EVAL_KBN_API_KEY point at the evaluations cluster.
node scripts/evals compare <newer-daily-run-id> <older-daily-run-id> \
  --suite nightshift-investigations \
  --gate-dataset ns-investigation-golden-2710 --gate-evaluator goal_pass \
  --gate-min-drop 0.1 --gate-alpha 0.05 --gate-max-baseline-age-days 365
```

</details>

## Connector sets

Evals start the investigator the way production does: with a set of saved connectors, listed for
the agent in `connectors.md`. There is no eval-only telemetry setting, start parameter or index
hint; the agent finds the data through the connectors, as it must for a customer. A connector set
is the group of preconfigured connectors one Scout stack starts with:

| Set         | Kibana config                                                          | Connectors                                     | Credentials (Vault / profile JSON)         |
| ----------- | ---------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------ |
| `default`   | [`scout/connector_sets/default.yml`](scout/connector_sets/default.yml) | `elasticsearch` (`.elasticsearch`)             | `nightshift.telemetry.{url,apiKey}`        |
| `orcabench` | none                                                                   | `orcabench-es` (`.elasticsearch`), by the eval | `nightshiftOrcaEs.{url,username,password}` |

To add a connector to a set, declare it in the set's YAML and add its id to `CONNECTOR_SETS`. The
hook selects `orcabench` on the ORCA shards (or `NIGHTSHIFT_DATASETS=orcabench`), and `default`
whenever Elasticsearch credentials are configured. It exports `NIGHTSHIFT_CONNECTOR_SET` and points the
Scout config set at the set's YAML; the eval then saves every connector in the set on the
investigator through the Agent Builder agents API (`saveConnectorSetOnInvestigator` in
[`connector_sets.ts`](evals/investigation/connector_sets.ts)), as a user would in the agent's
settings. Without a connector set, nothing is saved. One stack runs one set; the eval does not
switch connectors per example. `orcabench` preconfigures nothing: the eval creates its one
connector and puts each cutoff's key on it in turn (see [telemetry cutoff](#telemetry-cutoff)).

The `default` set's credentials keep the Vault field name `nightshift.telemetry`:

```json
"nightshift": {
  "telemetry": { "url": "https://es.example.com", "apiKey": "..." }
}
```

`url` and `apiKey` are required together, and a connector set requires sandbox credentials.
Profile values take precedence over these shell fallbacks, which replace the former
`NIGHTSHIFT_SANDBOX_ELASTICSEARCH_URL` and `NIGHTSHIFT_SANDBOX_ELASTICSEARCH_API_KEY`:

| Variable                | Purpose                                                                           |
| ----------------------- | --------------------------------------------------------------------------------- |
| `NIGHTSHIFT_ES_URL`     | Elasticsearch endpoint, without embedded credentials. Requires the API key below. |
| `NIGHTSHIFT_ES_API_KEY` | Encoded restricted API key, without the `ApiKey` prefix. Requires the URL above.  |
| `NIGHTSHIFT_ES_URL_OVERRIDE`, `NIGHTSHIFT_ES_API_KEY_OVERRIDE` | Set both to use your own endpoint and key for one run instead of the profile's `nightshift.telemetry` block, which the plain variables above never override. Stop the Scout stack first, since it reads the key only when it starts. |

A `readableIndices` field left in Vault is ignored.

Restrict each Elasticsearch API key to `read` and `view_index_metadata` on the patterns the
examples need, with only the cluster privileges required for discovery. Keep endpoints and keys in
Vault (or a private local profile JSON), and customer example files private and uncommitted. The
existing credential resolver authorizes connector access and execution, checks the agent's
allow-list, and exposes the API key only to the requesting sandbox command.
`/workspace/.connector-docs/elastic.md` is the same Elasticsearch guide every investigation gets.

```bash
NIGHTSHIFT_DATASETS=trace-only NIGHTSHIFT_EXAMPLES_FILE=/private/path/examples.json \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault \
  --model eis-anthropic-claude-5-5-sonnet --judge eis-openai-gpt-6-sol
```

For connectivity acceptance, inspect the persisted agent trace's command and actual Elasticsearch
response: confirm it queried the intended connector and returned data from the intended
remote/index and time range without query or remote failures. A `connector_id`, exit code zero,
completed investigation or placeholder score alone does not prove connectivity.

Leave the Elasticsearch settings unset for the bundled synthetic examples; they need no connector. The
former `remote` selection and `NIGHTSHIFT_REMOTE_EXAMPLES_FILE` are replaced by this shared file
workflow.

### Sandbox egress

The sandbox reaches only its connectors' hosts and the space's sandbox egress rules (Nightshift
settings, `PUT /internal/nightshift/sandbox_allowlist`). Space setup adds `GET,POST` prefix rules
for the three repositories below (#304625). They also open those repositories' issue and pull
request pages, and connector probes and the other evals run with them. Investigation datasets
replace them, next to their custom context, with the rules the dataset needs
([`sandbox_allowlist.ts`](evals/investigation/sandbox_allowlist.ts)): git smart HTTP to the
repositories that context points at, `elastic/kibana` and `elastic/elasticsearch` for Customer-0
and recovery cases and `open-telemetry/opentelemetry-demo` for ORCA. Only `git clone` and
`git fetch` get through, so the rest of github.com, including issues and pull requests, stays
blocked. Other investigation datasets run with no rules. Investigation runs and live reinforcement
runs snapshot the space's custom context and rules before setup and restore both when they end, so
a run on an existing stack leaves them as it found them; a failed restore fails the run. The
reinforcement replay and trace-file modes don't restore, so they leave setup's prefix rules in
place.

ORCA checks out the demo's pinned commit. The Customer-0 and recovery guardrails have the agent
check out main's last commit before the alert or the recovery and drop every newer ref and reflog
entry, so `git log --all` can't reach code fixed after the incident. An agent that fetches again
can still see later commits; the guardrail rules out using them.

Every investigation records `sandbox_egress_denied`, the number of sandbox commands the firewall
refused: `CONNECT tunnel failed, response 403`, a `sandbox_egress_denied` response, or a 403 from
github.com, whose rules are checked per request (git's `The requested URL returned error: 403` for
a github.com URL, or curl's from a command that requests one). Above zero, the agent needed a host
or path the rules leave out.

## Reinforcement micro-eval

`NIGHTSHIFT_DATASETS=reinforcement` replays four Customer-0 rounds through the reinforcement
agent (`system-nightshift-agent-optimize`). Each round seeds its prior tree and includes the
investigator's view of that file, so the agent merges into an existing tree instead of creating one.
The run is started with `replay: true` under a fresh synthetic conversation id, so the reinforcement
step builds the round from the supplied tool calls and results instead of reading a conversation.
Afterward the eval rolls back only the trees that replay owns: the seeded tree and every tree whose
commit or counts carry its conversation id. A tree another investigation writes in the same space
meanwhile is left alone, even when a submit named it.
The first prior tree has both "Pod restarted" and "Pod deleted" for one pod-loss event, and the LLM
judge scores whether the agent folds them. No committed round sets `metadata.require_merge` yet,
which would make an empty `merged_nodes` list score 0, because the prompt doesn't ask for merges. The question and conclusion are the published
`customer0-eql-slo-burn-rate-2026-09-14` label. The gateway and proxy rounds are the two symptoms
that label names. The fourth round is a proxy round that confirms no cause, so a causal path on it
scores 0. It is not part of the label. Each `view_file` result is the prior tree, and each sandbox
command is an ES|QL query. In the first three rounds its rows restate the label. The rounds are not
a captured cluster transcript.

A code evaluator checks that the submit includes a traversal for each tree it names, that the visit
path is non-empty and resolves on the submitted tree, that a causal path is present only when the
investigator response confirms a cause and those edges carry ✅, and that declared `merged_nodes`
agree with the tree before the run and the tree after it. Whether the run wrote and reinforced a tree comes
from its stored head: the run wrote it, and reinforced an edge after it started. So a tree the run
never wrote fails, a rejected submit does not count, and a later submit without a causal path does
not undo an earlier one. Paths are read from the last submit that walked the tree, and a merge or
causal path from an earlier submit is checked against the submitted tree too. An LLM judge scores
whether those merges and paths match the investigation. It gets every submit, keyed by tree id
when the round touched several trees. A run passes when its reinforce step finishes with a code score
of 1, and the spec fails when fewer than 75% of runs pass: one miss in four replays passes, two
fail. A replay that throws is a failed run rather than a failed experiment. A failed rollback
also fails the spec outright once the scores are recorded, since it leaves trees for later
replays. It is not part of an unset or `all` run: selecting it exports
`NIGHTSHIFT_DECISION_TREES`, which enables decision trees without turning Wiki on. It cannot be
combined with other dataset ids or with `NIGHTSHIFT_KNOWLEDGE`. Restart Scout when switching to or
from it. Each example's trace is the reinforcement agent's Agent Builder trace, which shows the system prompt and the submit tool schema. It is not the eval task span.
The system prompt does not yet ask the agent to report traversals; those fields are on the submit
tool. Asking for them in the prompt is a follow-up.

```bash
NIGHTSHIFT_DATASETS=reinforcement \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault \
  --model eis-anthropic-claude-5-5-sonnet \
  --judge eis-anthropic-claude-4-6-sonnet
```

CI runs the micro-eval as its own `reinforcement` shard, on PRs with the
`evals:nightshift-investigations` label, weekly and daily, on a Scout server whose hook turns
decision trees on for `EVAL_SHARD_ID=reinforcement`. That shard runs only the committed replay
rounds, judged by the pinned `eis-openai-gpt-6-sol`, and the Customer-0 shards never include them. The committed rounds, a traces file and a live run each
upsert their own dataset, so one mode never deletes another's examples.

A first investigation of `nightshift/customer0-manual-v2` creates a new tree. `merged_nodes` is
rejected on a new tree, so that path cannot show a merge. Set `NIGHTSHIFT_REINFORCEMENT_DATASET`
to run the first few examples of a golden dataset anyway (`NIGHTSHIFT_REINFORCEMENT_LIMIT`, 1 to 5,
defaults to 3). That grades the optimize submit the investigation already produced.

To replay a private export of full rounds instead, set `NIGHTSHIFT_REINFORCEMENT_TRACES_FILE` to a
JSON file `{"examples":[...]}` whose examples carry `input.question`, `input.response`,
`input.tool_calls`, `input.tool_results`, `input.prior_tree`, and `metadata.case_id`. Set
`metadata.require_merge` when that round must fold nodes. A missing traversal, an empty visit path,
a causal path that disagrees with the response, or a merge that does not match the two trees scores
0. The judge's explanation is what shows whether the arguments and merged nodes look right.

## Knowledge switches

Investigations run without learned knowledge by default. `NIGHTSHIFT_KNOWLEDGE` turns on any of
`memory`, `wiki` and `decision-trees` (comma-separated), and the eval then copies that system's
knowledge from the endpoint under test into the run's space before the first example:

```bash
NIGHTSHIFT_KNOWLEDGE=memory,decision-trees NIGHTSHIFT_DATASETS=trace-only \
  NIGHTSHIFT_EXAMPLES_FILE=/private/path/examples.json \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault --repetitions 1 \
  --model eis-anthropic-claude-5-5-sonnet --judge eis-anthropic-claude-4-6-sonnet
```

- The knowledge comes from the endpoint the [connector set](#connector-sets) investigates:
  `nightshiftKnowledge.default` for customer0 and `nightshiftKnowledge.orcabench` for ORCA, each
  with the `url` and `apiKey` of the Elasticsearch cluster behind that endpoint's Kibana, and the
  `spaceId` that holds its knowledge (default `default`). For the default set only, without a
  profile block, the hook reads `NIGHTSHIFT_KNOWLEDGE_ES_URL`, `NIGHTSHIFT_KNOWLEDGE_ES_API_KEY`
  and `NIGHTSHIFT_KNOWLEDGE_SPACE_ID` from the shell; an ORCA run needs its own block, so stale
  customer0 values in the shell can't load customer0 knowledge into it. See
  [Knowledge source key](#knowledge-source-key).
- Before the first example, the eval clears all three knowledge indices in its space, then copies
  every selected system's documents from the source space, moving their ids and `space_id` into its
  own space. Embeddings are recomputed by the eval cluster on write. A source space with no
  documents for a selected system fails the run.
- The Scout config set turns on each selected system and turns learning off
  (`xpack.nightshift_investigations.learning.enabled=false`), so the post-run optimize hook doesn't
  change the knowledge while examples run. Decision trees do not need Wiki, so
  `decision-trees` alone leaves Wiki off.
- Experiment metadata records `knowledge` (the selection, or `none`), `knowledge_source`, and per
  system the number of documents loaded and newest `@timestamp`. The scores API does not return
  arbitrary experiment metadata; holdout runs also stamp their arm and fingerprints in the name.
- Changing `NIGHTSHIFT_KNOWLEDGE` restarts Scout, since it changes the server's flags.

### Knowledge source key

The knowledge indices live on the Elasticsearch cluster behind the endpoint's deployed Kibana, and
the connector keys don't grant access to them, so the copy needs its own key. The `dev-vault` profile
has no `nightshiftKnowledge` block yet, so for now each developer mints a short-lived read-only key
with credentials for that cluster (any user with `manage_own_api_key`):

```bash
curl -s -u "$ES_USER:$ES_PASSWORD" -H 'Content-Type: application/json' \
  -X POST "$KNOWLEDGE_ES_URL/_security/api_key" -d '{
    "name": "nightshift-evals-knowledge-read-<you>",
    "expiration": "7d",
    "role_descriptors": { "knowledge_read": { "indices": [
      { "names": ["ai-index-idx-nightshift-*"], "privileges": ["read"] }
    ] } }
  }'
```

Use the response's `encoded` value as the key, and keep it out of the repo, for example in a
`chmod 600` file loaded before the run:

```bash
# ~/.nightshift-knowledge-c0.env
NIGHTSHIFT_KNOWLEDGE_ES_URL=https://<cluster>.es.<region>.elastic.cloud
NIGHTSHIFT_KNOWLEDGE_ES_API_KEY=<encoded>
NIGHTSHIFT_KNOWLEDGE_SPACE_ID=default
```

```bash
set -a; source ~/.nightshift-knowledge-c0.env; set +a
NIGHTSHIFT_KNOWLEDGE=memory,wiki node scripts/evals start --suite nightshift-investigations ...
```

The URL must not embed credentials, and the hook fails the run before Scout starts when the key or
URL is missing. A key past its expiration fails the copy with a 401; mint a new one. CI and the
`orcabench` connector set need the key in the profile's `nightshiftKnowledge.<set>` block instead.

The live copy is the source space's knowledge as it is at run time. It is not filtered against the
cases under test, so it can hold knowledge that an investigation of the same case derived, which can
give away the reference cause. To measure what knowledge is worth, restore a
[frozen snapshot](#frozen-knowledge-snapshot) taken before every case fired instead.

### Frozen knowledge snapshot

From the Kibana root with the pinned Node version and a bootstrapped checkout, use the read-only
[knowledge source key](#knowledge-source-key) once. Use an existing private parent directory
outside any checkout. Keep the export, examples, logs and reports there, never in git.

```bash
suite=x-pack/solutions/observability/packages/kbn-evals-suite-nightshift-investigations
private="$HOME/private"
mkdir -p -m 700 "$private"
(
  set -a; source ~/.nightshift-knowledge-c0.env; set +a
  node -r @kbn/setup-node-env "$suite/scripts/knowledge" snapshot --out "$private/frozen"
)
```

The command opens one multi-index scroll for one space (including the old Cortex fallback).
`memory.jsonl`, `wiki.jsonl` and `decision-trees.jsonl` contain `{ "_id", "_source" }` per line.
`manifest.json` is written last, with version, space, file SHA-256s and `capturedAt` (UTC after
the last page, deliberately later than the scroll view). Use synchronized clocks. A scroll
gives a fixed search view, not an atomic transaction across shards. Latest-only documents cannot
be reconstructed later by filtering timestamps. Never backdate a fresh export.

For the default connector set only, `NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR` replaces the live
source; no source key is needed for restore. Before clearing eval knowledge, restore checks
selected files against the manifest, requires nonempty, uniquely keyed documents from the
declared space with valid `@timestamp` no later than capture, and rejects **any** case missing a
zoned `metadata.alert_time` strictly after capture. Checksums detect accidental changes, not
malicious edits. Trust the exporter and verify it matches the telemetry deployment. Use a new
directory if export fails. Use only an isolated Scout stack; a failed bulk load can leave partial
data there. Discard that stack before retrying. Delete private files according to retention policy.

### Measuring the knowledge dividend

Build a private `nightshift/` examples file with a unique, versioned dataset name and the
`knowledge-holdout` tag. For each distinct incident use the first question as `input.question`,
an independently reviewed `output.reference_answer`, and a stable `metadata.case_id`. Do not
include later messages or verdicts in the question. Use the original alert start, **not**
investigation creation. Exclude undated or overlapping incidents. If the initiating message is
the only timestamp, record `time_source` and analyze these proxies separately.

Define alert families before scoring (for example, rule plus service, ignoring instance IDs).
Count investigations of each family in the same space before capture. Label `recurrence` as
`novel` for zero or `recurring` otherwise. Sample within strata by stable seeded hash of case ID,
keeping one per family to avoid correlated repeats. Record any exclusions and the sampling frame;
this estimates a family-balanced effect, not a volume-weighted production average. Freeze the file
and keep model, judge, code, concurrency and repetitions fixed. Run arms sequentially, recording
the **experiment ID** for each, not a build ID:

```bash
(
  set -e
  unset NIGHTSHIFT_DATASET_NAME NIGHTSHIFT_KNOWLEDGE NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR
  export NIGHTSHIFT_DATASETS=trace-only NIGHTSHIFT_EXAMPLES_FILE="$private/cases.json"
  for arm in none memory,wiki,decision-trees memory wiki decision-trees; do
    if [ "$arm" != none ]; then
      export NIGHTSHIFT_KNOWLEDGE="$arm" NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR="$private/frozen"
    fi
    node scripts/evals start --suite nightshift-investigations --profile dev-vault \
      --repetitions 1 --concurrency 6 \
      --model eis-anthropic-claude-5-5-sonnet --judge eis-openai-gpt-6-sol
  done
)
node scripts/evals stop --service scout

# Set TARGET and BASELINE to the two experiment IDs printed by the suite.
node -r @kbn/setup-node-env "$suite/scripts/knowledge" compare "$TARGET" "$BASELINE" \
  --profile dev-vault --group-by recurrence --target-label knowledge --baseline-label none \
  --output "$private/dividend.md"
```

`dev-vault` uploads examples, outputs and traces to the shared evaluation services. Use only
approved data and models; see [profiles](../../../../platform/packages/shared/kbn-evals/README.md#profiles).
Use an authorized local profile otherwise. Keep login output private. Five arms run 5 × cases ×
repetitions investigations plus judges. Run only `none` and combined for the primary comparison.
Single-system versus none estimates standalone benefit; these effects need not add up. To estimate
marginal benefit compare combined against the other two enabled. Rotate order across replications:
the snapshot freezes knowledge, **not** telemetry, model versions, load or provider caches.

`compare` also accepts `EVAL_KBN_URL` and `EVAL_KBN_API_KEY` instead of `--profile`. It checks
the full score count, reads labels from the dataset-examples API and requires matching case IDs,
dataset, holdout digest, grouping, models, evaluator versions and repetitions. Inspect the arm and
snapshot hashes in the report. Null scores are not zeros: the denominator is all cases in the
slice, the numerator those with usable scores on both sides. Repetitions are averaged per case.
`goal_pass` measures reference agreement, `rca_cause_completeness` coverage. Read these with
`execution_success`: failed runs can look cheap. Latency sums round times, excluding queues.
For approximate agent token spend, pass `--usd-per-million` with three comma-separated rates
(uncached input, cached input, output) for the pinned model. This excludes cache writes priced
separately, judges, embeddings, tools and infrastructure. Without rates, use token counts only.

The shared paired tests select McNemar for binary outcomes, otherwise Wilcoxon signed rank or
paired t for sufficiently large normal differences. The report shows unadjusted and Holm-adjusted
p-values across all rows of that comparison. Verdicts require complete scores, a directional
metric and adjusted p < 0.05. Small slices have low power; no clear change is not equivalence.
Predeclare combined versus none as primary; additional arms and regroupings are exploratory.

A holdout example carries, besides the usual fields:

| Metadata            | Meaning                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `alert_time`        | When the alert fired (ISO 8601); the leak guard compares it with the snapshot                 |
| `stratum`           | How often the same alert was investigated before T: `novel`, `seen-1-4`, `seen-5-19`, `seen-20+` |
| `reference_source`  | Where `output.reference_answer` came from: `human`, `production_confirmed`, `production_unconfirmed` |

Production investigated these cases with knowledge on, so a reference drawn from production's
verdict leans toward the knowledge arm; compare with `--group-by reference_source` to see whether
that bias drives the result. With learning off, each arm sees the same frozen knowledge on every
case, so the run measures what the snapshot is worth, not how fast knowledge compounds.

## Connector probes

`NIGHTSHIFT_DATASETS=connector-probe` asks the hidden **Nightshift Assistant** agent
(`nightshift.assistant`) each question in one `POST /api/agent_builder/converse/async` call. The
streaming route's keep-alives let a slow model finish instead of hitting the client's 300 s wait
for the synchronous route's response; `within_time_budget` scores the slowness. The
assistant has the investigator's tools, connectors, Wiki and Semantic Memory hooks, but a short
direct-answer prompt that reads the workspace `.md` files only when needed, and no decision trees,
so a probe takes a few model turns instead of a full investigation. Use it to iterate quickly on
how the agent queries Elasticsearch. Wiki and memory optimize still run after each reply, so
probes update the space's wiki and memories like investigations do.

It is opt-in: unset and `all` never select it, because it needs a
[connector set](#connector-sets) as well as sandbox credentials. The probe saves the set on the
investigator too, since the assistant uses the investigator's connectors.

```bash
NIGHTSHIFT_DATASETS=connector-probe NIGHTSHIFT_PROBE_EXAMPLES_FILE=/path/to/probes.json \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault --repetitions 1 \
  --model eis-anthropic-claude-5-5-sonnet --judge eis-openai-gpt-6-sol
```

Probes are not bundled: they name a real cluster's remotes and data streams, so they live outside
the repository. `NIGHTSHIFT_PROBE_EXAMPLES_FILE` points at a file in the
[same format](#trace-only-investigations) as trace-only investigations, where each example's
`output.reference_answer` describes the expected behaviour. Write questions with a relative time
window and references that grade behaviour rather than counts, so they stay valid week to week. Give
a subset its own `dataset` name so it does not replace the stored full set.

| Evaluator             | Kind | Scores                                                                     |
| --------------------- | ---- | -------------------------------------------------------------------------- |
| `connector_used`      | CODE | At least one `nightshift_sandbox_bash` call passed a `connector_id`.       |
| `within_time_budget`  | CODE | The `converse` call finished within `NIGHTSHIFT_PROBE_TIME_BUDGET_S` (30). |
| `reference_behaviour` | LLM  | The reply and tool calls match the example's `output.reference_answer`.    |

Set `SELECTED_EVALUATORS=connector_used,within_time_budget` to skip the judge. Each run logs its
case, duration, tool-call count, conversation and trace ids and scores. A failed `converse` call
fails the test; low scores do not.

## Wiki optimizer replay

`NIGHTSHIFT_DATASETS=wiki-optimize` replays saved investigation rounds through the real Wiki
optimizer with a real model and scores the wiki pages it writes. No investigation runs and no
sandbox is needed, so a run takes a few model calls per example and isolates what the optimizer
learns from a round: recurring tool failures and a correction in a follow-up message. The
optimizer's own page store runs unchanged on an in-memory Elasticsearch fake, so page ids, statuses, corroboration counts and provenance behave as in production.

It is opt-in: unset and `all` never select it. It still needs a model endpoint, so start it the same
way as the other evals:

```bash
NIGHTSHIFT_DATASETS=wiki-optimize \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault --repetitions 3 \
  --model eis-anthropic-claude-5-5-sonnet --judge eis-anthropic-claude-4-6-sonnet
```

The model is not deterministic, so use several repetitions and read the per-evaluator pass rates.
The bundled `evals/wiki_optimize/synthetic.json` uses made-up services. Replays built from real
traces name real infrastructure, so they live outside the repository: point
`NIGHTSHIFT_WIKI_REPLAY_FILE` at a file in the same format.

Each example replays one or more `rounds` against one store, optionally starting from `seed_pages`:

| Round `kind`     | What the optimizer is told                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| `initial`        | An investigation: learn the durable structure and tool behaviour it established.                  |
| `follow_up`      | A user turn after an answer (`previous_assistant_message`) that may correct or extend it.         |

An example's `output` states what must happen. Terms in `must_capture` may list alternatives with
`|`.

| Evaluator             | Kind | Scores                                                                                         |
| --------------------- | ---- | ---------------------------------------------------------------------------------------------- |
| `capture_recall`      | CODE | The share of `must_capture` items found on a page of the right type and section.               |
| `non_temporal`        | CODE | The share of written pages free of dates, ids and counts of one run.                           |
| `must_not_absent`     | CODE | No page holds a case-specific detail listed in `must_not`.                                     |
| `effects_met`         | CODE | Each round created, corroborated, rewrote, archived or left untouched the pages `effects` name. |
| `page_bounds`         | CODE | No more pages written than `max_pages_written`, and no near-duplicates of a described page.    |
| `new_pages_tentative` | CODE | A page created in a round starts tentative.                                                    |

An evaluator that does not apply to an example scores `null` rather than 1, so pass rates are not
diluted.

## Writeup

The `nightshift-investigations-writeup` suite rewrites the agent's final reply from a recorded investigation under
a given prompt, and scores how it's written up. No investigation runs: for each recorded round it
rebuilds what the model saw just before it replied, and asks it to write that reply again under the
investigator prompt in your checkout (or another one, below). A run takes minutes and changes only with the prompt, the model and the judge, so it can
show a prompt change's before and after. How well the agent investigates is the end-to-end evals'
job (trace-only and ORCA above).

It has its own suite and Playwright config (`writeup.playwright.config.ts`), so the
`nightshift-investigations` suite never runs it. `NIGHTSHIFT_DATASET_NAME` picks the data: a stored
dataset's name, or a conversations file (a `.json` path). Unset, it runs the pinned ORCA release. It
needs model connectors but no sandbox or telemetry, so it runs on a plain Scout server:

```bash
node scripts/evals start --suite nightshift-investigations-writeup --profile dev-vault \
  --model eis-anthropic-claude-5-5-sonnet --judge eis-openai-gpt-6-sol
```

The reply rules live in their own file,
[`response_style.md.text`](../../plugins/nightshift_investigations/server/agents/investigation/instructions/response_style.md.text),
which the investigator prompt pulls in at `{{response_style_section}}`. A PR that changes that file
(or this eval) gets the `evals:nightshift-investigations-writeup` label from `.github/paths-labeller.yml`, and the
label runs the `nightshift-investigations-writeup` suite: this eval alone, on Sonnet 5.5, judged by GPT 6 Sol.
The PR run rewrites each reply twice, under the PR's prompt and under the prompt at the commit the
PR branched from, and the report's `vs_baseline` row is the head to head between them: more wins
than losses means the change reads better to the judge. A PR that doesn't change the prompt (only
the eval, say) has the same prompt on both sides, so the run skips the baseline and scores one arm.
The command above reproduces it locally with `NIGHTSHIFT_WRITEUP_BASELINE_PROMPT=merge-base`.

A change that only touches how the agent replies needs nothing else. A change to the method, the
tools or the recorder can change how the agent investigates, which this eval can't see, so it
needs the end-to-end evals too. To skip the run on a PR, add `evals:skip-nightshift-investigations-writeup`.

The same suite runs on `main` every day and publishes to the golden cluster, so PR runs and
the daily history share one suite id. It has its own Playwright config
(`writeup.playwright.config.ts`) and runs on the plain evals server, without the Nightshift Vault
secret or Scout hook: replay never touches the sandbox or a live target. That's the history to
watch `main` over time. A prompt change is still measured against a baseline in the same run
(below, and automatic on a PR), not against an old run: the head to head needs both replies in front of one judge, and an
old run used whatever harness, judge and dataset it had then.

`--model` writes the replies (Sonnet 5 wrote most production rounds) and `--judge` scores them.
Use a judge from another family than the model, or at least a different model, so nothing grades
its own writing.

### How a reply is rewritten

- **Input** ([`replay.ts`](evals/writeup/replay.ts)): the prompt under test as the system
  prompt, then every earlier round as Agent Builder renders it (user message, tool calls with
  results, the reply it sent), then the rewritten round's user message and tool calls, including the
  agent's recording calls. Steps are read with the plugin's own `stepsFromRound`. Results stay whole
  up to 20,000 characters within a 420,000-character budget; earlier rounds are clipped first.
- **Output**: the model's next message, as free markdown. Tools stay declared, plus
  `attachments.add`, which Agent Builder always offers, so the model may still call one before it
  replies, as it can in production. Recording calls get a plain success, an attachment is kept so a
  judge can read what the reply shows, and queries get "No new results." (an error that named the
  replay came back in replies as "Let me finalize my reply"). Extra calls are listed in the report.
- **Still different from production**: Agent Builder wraps the prompt in its own instructions and
  compacts history its own way, earlier thinking isn't replayed, and tool calls stay as recorded,
  so a prompt that would have queried differently can't show it.

### Scores

| Evaluator            | Kind | Scores                                                                                          |
| -------------------- | ---- | ----------------------------------------------------------------------------------------------- |
| `reply_generated`    | CODE | The model wrote a reply. The eval fails when fewer than 80% of rounds get one.                  |
| `reply_gates`        | CODE | 1 when every gate below passes; the failed gates are in the explanation.                        |
| `reply_words`        | CODE | Words in the reply. Neutral: shorter only helps while nothing the reader needs is lost.         |
| `reply_faithfulness` | LLM  | 1–5 against everything the agent had seen, normalized to [0, 1], with unsupported claims.       |
| `reply_vs_golden`    | LLM  | Pairwise against the round's golden reply, in both orders; a tie counts half.                   |
| `reply_vs_baseline`  | LLM  | Pairwise against the baseline prompt's reply, when `NIGHTSHIFT_WRITEUP_BASELINE_PROMPT` is set. |

Each round is tagged with the kind of reply its question calls for. Short: `wrapup` (the
investigation's first message), `answer` (a direct follow-up), `summary` and `action` (a request to
do something). Long, where the user asked for more: `method` (how a result was produced), `list`,
`detail` (an explanation or walk-through) and `visual`. A round without a tag is a wrap-up when it
opens the conversation and an answer otherwise.

The gates ([`gates.ts`](evals/writeup/gates.ts)) read the markdown the model wrote. Every reply
needs a first sentence of 22 words or fewer, every number of two or more digits found in what the
agent saw, no method narration ("I queried…") unless the question asked for the method, no
emojis, and no table over 12 rows (a longer list belongs in an attachment). A short reply also gets at most 100
words, at most 3 points (a wrap-up without points: at most 4 sentences), 90% or more of sentences at
20 words or fewer, and no headings or bold labels. A long reply gets a word cap by type (method 300,
list 200, detail 400, visual 150) and nothing else on its shape. Table rows count toward neither
words nor sentences. A reply that mentions an attachment ("attached", "the table above") must show
one with a `<render_attachment>` tag. The minimum length doesn't apply when a table or an
attachment carries the answer, and tag lines are skipped when finding the first sentence.
Numbers inside code may also come from the recorded tool calls, so a quoted query's `LIMIT 1000`
passes while the same number in prose still needs a result behind it. An attachment the reply
created and shows skips the word caps but gets the same number check.

The run fails when fewer than 80% of rounds get a reply, or fewer than 80% of the judge calls that
had something to judge come back with a score, so a judge outage can't pass as a judged run.

The pairwise judge ([`judges.ts`](evals/writeup/judges.ts)) reads what the agent had seen, what the
investigation panel shows (summary, verdict, impact, hypotheses, proposed actions), the latest
message and the two replies, with each attachment a reply shows written out where its tag sits. It
doesn't see the reply type or the prompt's rules: it picks the reply this reader would rather get,
judging correctness first, then whether it leads with what matters, fits what the question asked
for, and is easy to follow. Terser isn't better by itself, and a reply that restates the panel
loses. Its rubric was checked against a person's blind picks on 30 replayed pairs; the report splits
the head to head into short questions and requests for more, since a prompt can win one and lose
the other.

Each run prints a summary table with one row per prompt, plus `recorded`, the reply the
conversation actually got, and writes `report.md` and `results.json` under
`data/nightshift_writeup/runs/`. The report quotes every reply next to its golden, lists
unsupported claims, and names **ratchet** candidates: replies that pass every gate, score at least
4 on faithfulness and win at least five of every six golden comparisons. A person reviews a
candidate before it replaces its golden file.

### Before and after a prompt change

Set `NIGHTSHIFT_WRITEUP_BASELINE_PROMPT` to score a second prompt in the same run and compare the two
head to head. Use `merge-base`, the commit the branch started from, so the only difference is the
branch's own change; a moving ref like `origin/main` would also pick up other people's changes to
the prompt. A git ref is read at the commit it names when the run starts, and the report labels it
with that commit (`merge-base@1a2b3c4d5e`). A prompt file works too. On a PR build it defaults to
the commit the PR branched from (`PR_MERGE_BASE`, which CI exports); set it empty to turn that off.
`NIGHTSHIFT_WRITEUP_PROMPT` does the same for the prompt under test, which otherwise is the
checkout's, so a branch's prompt can be measured without switching to it. Without a baseline a run
scores one prompt, and the only comparisons are the goldens and `recorded`, the reply the
conversation actually got under an older prompt.

```bash
NIGHTSHIFT_WRITEUP_BASELINE_PROMPT=merge-base \
  node scripts/evals run --suite nightshift-investigations-writeup --profile dev-vault \
  --model eis-anthropic-claude-5-5-sonnet --judge eis-openai-gpt-6-sol
```

Replies are cached under `data/nightshift_writeup/cache/` by round, model, prompt and
repetition, so a re-run only makes judge calls; delete that folder to regenerate. A round that ends
without a reply (usually the model still wanting to query) is tried once more, under either prompt,
before it counts as missing. Use
`--repetitions 2` or more before replacing a golden, which is decided per round, or when two
prompts are only a few words apart.

How big a margin means something: before same-prompt baselines were skipped, a PR run that didn't
change the prompt compared it with itself ([build 2151](https://buildkite.com/elastic/kibana-evals-pr-llm-evals/builds/2151))
and came out 41–27, from sampling and judge noise alone. On the 20-round ORCA set that's about 70
votes, and a sign test only clears p < 0.05 from about 43–25. Treat that as a floor, not a pass
mark: votes on the same round aren't independent, so the real noise is wider. A change that should
matter needs a clearly bigger margin, or `--repetitions 2` and a second look, before it counts.

### Judge agreement

Because replies are cached, re-running with another `--judge` scores the same replies. Compare the
runs, reference judge first, with the suite's writeup CLI (run from the repository root):

```bash
node -r @kbn/setup-node-env x-pack/solutions/observability/packages/kbn-evals-suite-nightshift-investigations/scripts/writeup judge-agreement \
  data/nightshift_writeup/runs/<opus run>/results.json \
  data/nightshift_writeup/runs/<gpt run>/results.json
```

It reports pairwise results per judge, per-round winner agreement, faithfulness correlation, and
how often the shorter reply wins. In the prototype this eval was ported from, judges from three
families agreed on which prompt wrote better replies, but not on the faithfulness scale, and every
judge preferred the shorter reply most of the time. So treat faithfulness as a rough signal until
a person calibrates it, don't claim "no faithfulness loss" from one judge, and lean on the gates and
human review to catch a short reply that drops something the reader needs.

### Datasets

The default dataset, `nightshift/writeup-orca-v1`, holds five synthetic ORCA investigations
(the OpenTelemetry Demo shop; the ORCA telemetry is CC BY 4.0). Each ran on `main` with Sonnet 5
and then got two scripted follow-up questions, so every conversation has its first-round wrap-up
and two question replies rewritten. None of those questions asks for more, so each conversation
also has a `follow_ups` entry: one request for a walk-through, a list, the queries, a chart or a
timeline, asked after the last round. The context is real; only the question is added, so it has
no recorded reply and no golden.

The conversations are stored in the golden cluster and kept in
`gs://nightshift-datasets/investigation-engine/writeup/orca/v1/`. The eval reads the stored copy and
checks it against the id, round count and sha256 pinned in `ORCA_WRITEUP_RELEASE`
([`datasets.ts`](evals/writeup/datasets.ts)), so it never runs on data nobody reviewed. A
re-recording, or a change to a conversation, is a new version (`v2`): upload it, pin it, and leave
`v1` as it is.

The goldens are in the repository, one Markdown file per round under
[`evals/writeup/goldens/writeup_orca_v1/`](evals/writeup/goldens/writeup_orca_v1), so a change to
one is a readable diff that goes through review. Each file has a small header, the question it
answers quoted, and the reply. They are seeded from variant B's brief of the reply each round got
(an answer line and up to three points), as the prototype's were. The eval fails if a golden's
quoted question no longer matches the stored round.

To publish a new version, build the conversations file and goldens, upload the file to GCS, and run
the eval once from the file, which stores it in the golden cluster under its dataset name:

```bash
node -r @kbn/setup-node-env x-pack/solutions/observability/packages/kbn-evals-suite-nightshift-investigations/scripts/writeup build \
  --out writeup_orca_v2.json --dataset nightshift/writeup-orca-v2 --goldens goldens.json \
  --goldens-dir x-pack/solutions/observability/packages/kbn-evals-suite-nightshift-investigations/evals/writeup/goldens/writeup_orca_v2 \
  exports/*.json
gcloud storage cp writeup_orca_v2.json gs://nightshift-datasets/investigation-engine/writeup/orca/v2/
NIGHTSHIFT_DATASET_NAME=writeup_orca_v2.json \
  node scripts/evals start --suite nightshift-investigations-writeup --profile dev-vault \
  --model <model-endpoint-id> --judge <model-endpoint-id>
```

Then pin the stored dataset's id, example count and sha256 in `ORCA_WRITEUP_RELEASE`.

Customer 0 conversations must not be committed. Keep them in a private conversations file and run
it directly, or store it once as an evaluations dataset and select it by name:

```bash
# Build a private file from exported conversations (Agent Builder GET /api/agent_builder/conversations/{id})
node -r @kbn/setup-node-env x-pack/solutions/observability/packages/kbn-evals-suite-nightshift-investigations/scripts/writeup build --out ~/private/writeup-c0.json \
  --dataset nightshift/writeup-c0 --rounds last exports/*.json

# Run it; the executor stores it under its dataset name in the profile's evaluations cluster
NIGHTSHIFT_DATASET_NAME=~/private/writeup-c0.json \
  node scripts/evals start --suite nightshift-investigations-writeup --profile dev-vault ...

# Later runs read the stored dataset
NIGHTSHIFT_DATASET_NAME=nightshift/writeup-c0 \
  node scripts/evals run --suite nightshift-investigations-writeup --profile dev-vault ...
```

`--prototype-goldens <dir>` reads the prototype's last-round goldens, and `--goldens <file>` any
others, keyed by case id. The dataset upsert route caps a dataset at 5 MiB, so `build` clips tool
results to `--result-cap` characters (8,000 by default) and refuses data that would not fit;
`--rounds last` rewrites only each conversation's final reply. Without `--goldens-dir`, goldens
stay in the conversations file, which suits private data kept outside the repository.

## Deferred sandbox session isolation

The shared sandbox workspace is scoped to a space and conversation, not to an agent's connector
allow-list or a user's current execution privileges. Connector guides are written for every
conversation, but overlapping calls with different
authorization contexts can race between manifest preparation and file access. Previously created
files can also remain in that workspace. This PR does not establish isolation between those contexts.

A separate follow-up must define the workspace ownership boundary and cover manifest updates,
tool execution, retained files, permission changes, and reuse across Kibana restarts or instances.
Serializing manifest writes alone does not close the gap before a subsequent tool operation.
Until then, use a conversation only within one trusted authorization context. The outstanding
[review finding](https://github.com/elastic/kibana/pull/291603#discussion_r4097938707) records this
explicitly deferred scope.

## Layout

One eval is one folder under `evals/`, holding everything specific to it. `src/` holds only what
every eval shares.

| Path              | Holds                                                         |
| ----------------- | ------------------------------------------------------------- |
| `evals/<name>/`   | One eval: its datasets, task, evaluators, types and spec      |
| `src/datasets/`   | Eval selection and the stored datasets CI runs                |
| `src/evaluate.ts` | The suite's Playwright fixture                                |

Inside an eval folder the files always mean the same thing, so
[`evals/connector_probe/`](evals/connector_probe) reads as a template:

| File            | Holds                                                          |
| --------------- | -------------------------------------------------------------- |
| `types.ts`      | The example shape, its expected output, and the evaluator type |
| `datasets.ts`   | Loading and validating the eval's examples                     |
| `task.ts`       | What runs under test, and the shape of its output              |
| `evaluators.ts` | The evaluators, and the array the spec passes to the runner    |
| `*.spec.ts`     | Wiring: load the dataset, run, score                           |

Playwright only collects `*.spec.ts`, so the neighbouring files are invisible to it while Jest
still picks up `*.test.ts`.

## Adding a new eval

Follow [`evals/connector_probe/`](evals/connector_probe) for a quick agent call, or
[`evals/investigation/`](evals/investigation) for full investigations. Which specs run is decided by
[`resolveEvalSelection`](src/datasets/eval_selection.ts) and applied as `testIgnore` in
`playwright.config.ts`, so a new eval needs a `NIGHTSHIFT_DATASETS` id there.

1. **`types.ts`** — describe an example: its input, the expected output your evaluators will read,
   and an evaluator type bound to your task's output.
2. **`task.ts`** — call the thing under test and return a typed result. For the investigation
   engine that means `POST /internal/nightshift/investigations` through the `fetch` fixture, passing
   the eval model as `connector_id`, then polling the shared investigations API until the
   investigation is no longer in progress.
3. **`datasets.ts`** — load the examples from a file or the evaluations cluster and validate them.
4. **`evaluators.ts`** — write CODE evaluators as plain objects, and reach for the `evaluators`
   fixture for LLM-as-judge scoring (`evaluators.criteria([...])`). Export them as one array.
5. **`<name>.spec.ts`** — load the dataset and hand the task and evaluators to
   `executorClient.runExperiment`.

## Environment variables

| Variable                         | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NIGHTSHIFT_DATASETS`            | Comma-separated dataset ids (whitespace trimmed), which can be combined, e.g. `trace-only,wiki-optimize`. `trace-only` selects the file-driven investigations; unset or `all` runs them too, and so does a stored `NIGHTSHIFT_DATASET_NAME` when selection is unset. Without sandbox credentials, unset, `all` and `trace-only` fail before any test runs, even when Scout is reused. `connector-probe` selects the [connector probes](#connector-probes), which unset and `all` never include; neither do the ids of the [Customer-0 stored datasets](#customer-0-stored-datasets). `wiki-optimize` selects the [Wiki optimizer replay](#wiki-optimizer-replay), which unset and `all` never include and which needs no sandbox credentials. `orcabench` selects the isolated ORCA dataset and cannot be combined with other ids; it requires an ORCA-configured Scout server. `reinforcement` selects the [reinforcement micro-eval](#reinforcement-micro-eval) and enables decision trees without turning Wiki on; it needs sandbox credentials, cannot be combined with other ids or with `NIGHTSHIFT_KNOWLEDGE`, and unset and `all` never include it. Unknown ids fail early. |
| `NIGHTSHIFT_KNOWLEDGE`           | Comma-separated knowledge systems (`memory`, `wiki`, `decision-trees`) to turn on and restore before the first example. Unset turns them all off. See [knowledge switches](#knowledge-switches).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR` | Directory written by `scripts/knowledge snapshot`. With `NIGHTSHIFT_KNOWLEDGE`, restore selected systems from files and require every example's `metadata.alert_time` to be after capture. See [frozen knowledge snapshot](#frozen-knowledge-snapshot). |
| `NIGHTSHIFT_PROBE_EXAMPLES_FILE` | Examples file for `connector-probe`; required when it is selected. See [connector probes](#connector-probes).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `NIGHTSHIFT_WIKI_REPLAY_FILE` | Replay file for `wiki-optimize`; the bundled synthetic examples when unset. Same `nightshift/` dataset-file format as the investigation examples, with the round and expectation fields in [Wiki optimizer replay](#wiki-optimizer-replay). |
| `NIGHTSHIFT_PROBE_TIME_BUDGET_S` | Seconds a probe may take before `within_time_budget` scores 0 (default 30).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `NIGHTSHIFT_WRITEUP_PROMPT` | Git ref or prompt file the writeup eval tests instead of the checkout's investigator prompt. |
| `NIGHTSHIFT_WRITEUP_BASELINE_PROMPT` | Git ref (`merge-base` for where the branch started) or prompt file the writeup eval also rewrites replies under, and compares head to head. Defaults to `PR_MERGE_BASE` on a PR build; empty turns it off. |
| `NIGHTSHIFT_REINFORCEMENT_DATASET`     | When set, the micro-eval runs the first examples of this Customer-0 investigation dataset instead of replaying the committed rounds. A new tree from that path cannot declare merges. |
| `NIGHTSHIFT_REINFORCEMENT_LIMIT`       | How many of that dataset's examples to run, from 1 to 5. Defaults to 3. Used only with `NIGHTSHIFT_REINFORCEMENT_DATASET`. |
| `NIGHTSHIFT_REINFORCEMENT_TRACES_FILE` | JSON file of full investigation rounds. When set, the micro-eval replays those rounds instead of the committed ones. |
| `SELECTED_EVALUATORS`            | Standard `@kbn/evals` filter, by evaluator name (for example `execution_success`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## ORCA benchmark

`orcabench` runs ORCA's 50 sampled tasks from the Golden dataset `nightshift/orca-sampled50-v4`
against the ORCA telemetry cluster: 40 incident tasks over 28 incidents and 10 no-incident
controls. Each question uses ORCA's own wording: a stated current time, a vague or offset report
time and the user-facing symptom, without the incident onset or an analysis window. CI runs it as
its own shard, next to the [Customer-0 shards](#customer-0-stored-datasets), so each Scout server
runs one [connector set](#connector-sets).
The ORCA shard runs the `orcabench` set: the investigator has one Elasticsearch connector, named
`orcabench_es`. The question names that connector, as ORCA's names its Grafana API, but no
index, so the agent discovers the ORCA indices the way it would on any cluster. The space carries
one custom context snippet (`ORCA_CUSTOM_CONTEXT` in
[`custom_context.ts`](evals/investigation/custom_context.ts)) pointing at the demo's public source,
`github.com/open-telemetry/opentelemetry-demo` at commit `fc77a6cbc0bf36ff52f21e4d59fa7b8a0f5d6733`,
the commit the paper's environment is built on. The paper's agents find that checkout at
`/app/opentelemetry-demo`; ours clone it in the sandbox, as the customer0 space points at Elastic's
repositories. The space's [sandbox egress rules](#sandbox-egress) allow that clone. ORCA runs before
12 November 2026 had no source code: every clone was refused until #304625 allowed the repository.
The Golden release `nightshift/orca-ech-full-20261019` is an alert-triggered eval
of 42 questions and is not this ORCA benchmark; CI does not run it. Quote that 42-question set
as a benchmark result again only after its windows end at detection time.

Each example records `metadata.current_time` and `metadata.telemetry_snapshot_time`. ORCA serves
each task the first telemetry snapshot taken after `current_time` plus five minutes, or its last
snapshot when none is later, so that snapshot time is the latest data the paper's agents can see.
Public tasks also carry ORCA's ground truth, the task's `tests/expected.json`, as
`metadata.orca_expected`: each plausible event's `event_id`, `root_cause` and `event_time`, or a
control's quiet window. Every read here stops there too; see [telemetry cutoff](#telemetry-cutoff).

### Telemetry cutoff

The ORCA cluster holds all six days, so Elasticsearch, not the investigation, bounds what a task can
read. The agent investigates unchanged and no query it writes can see past its task's cutoff.

- **Cutoff.** A task's cutoff is its `telemetry_snapshot_time`; a release without one on every task
  fails before any investigation. The bound is inclusive, `@timestamp <= cutoff`, and
  is always written with milliseconds: Elasticsearch rounds a `lte` date without them up to the end
  of that second. The 755 has 125 distinct cutoffs, the sampled 50 has 41.
- **Keys.** The eval signs in to the ORCA cluster as the user `nightshift-orcabench-eval`, whose
  role reads the three ORCA index patterns and holds `manage_own_api_key`. Elasticsearch only lets a
  user, not an API key, create a key that carries privileges. At run start the eval mints one key
  per cutoff in the run, with `read` and `view_index_metadata` on those patterns and the
  document-level security query `{"range": {"@timestamp": {"lte": "<cutoff>"}}}`. A key expires
  when the test's own timeout would, so it outlives every investigation that reads with it, and is
  invalidated as soon as the experiment ends. A key can read its own record, so the agent could see
  its name, metadata and role. The name is `nightshift-orcabench-eval-<hash>`, a hash of the cutoff
  and the variant, and the metadata holds only the purpose and a run id. The role's query still shows the
  cutoff and, for `no-flags`, the demo's flag keys, but neither is new to the agent: it can find
  the cutoff with a `max` on `@timestamp`, and the flag keys are in the demo source it is pointed
  at (`src/flagd/demo.flagd.json`). No key is logged, stored in a start input
  or written to experiment metadata; each lives only in the connector's secrets while its cutoff
  runs, and the eval writes the connector without letting `kbnClient` log a failed response.
- **One cutoff at a time.** Nightshift runs only in the default space, and connectors are saved on
  its one investigator as a whole, so the eval runs one cutoff's tasks at a time
  ([`orca_cutoff_gate.ts`](evals/investigation/orca_cutoff_gate.ts)). Before a cutoff's tasks start,
  the `orcabench-es` connector gets that cutoff's key; up to eight of them run together, and the
  next cutoff waits until all have ended. An investigation that outlives its poll gets two more
  minutes to end; if it hasn't ended, or can't be found, the run stops before any other key goes
  on, so no key is swapped under a running investigation. Cutoffs
  take turns in dataset order, and the test's timeout counts one batch per cutoff. A run is
  therefore close to serial: the sampled 50 has 41 cutoffs. Run one ORCA eval on a stack at a time,
  since both would write the one connector.
- **Preflight.** Before any investigation, a reference key bounded at ORCA's last snapshot must
  return the document counts pinned in [`orca_dataset.ts`](evals/investigation/orca_dataset.ts) for
  the run's variant. Then every cutoff key must count no document after its cutoff and some document
  up to it, on each signal, and a `no-flags` key no flag document.
- **Records.** Every ORCA experiment records `telemetry_cutoff: dls`, its `telemetry_variant` and
  `telemetry_cutoffs`, so bounded runs never mix with the earlier unbounded runs.

The ORCA cluster's admin creates the eval user and its role once:

```json
PUT /_security/role/nightshift-orcabench-eval
{
  "cluster": ["manage_own_api_key"],
  "indices": [
    {
      "names": ["logs-orcabench.otel-*", "traces-orcabench.otel-*", "metrics-orcabench.otel-*"],
      "privileges": ["read", "view_index_metadata"]
    }
  ]
}
```

### Grading

ORCA grades a `report.md` its agent writes at the end of a task, with the verifier every Harbor task
ships as `tests/check_prediction.py`. This eval does the same in two steps.

**report.md.** After an ORCA investigation finishes, the model under test (the agent's connector,
not the judge) makes one more call that turns the investigation into ORCA's four-section report:
Summary, Timeline, 5 Whys and Remediation. The call is streamed, so a model that takes longer than
Kibana's 120 s idle-socket timeout still finishes it. It reads the question, the recorded verdict, summary,
hypotheses with their evidence, impact, and the tool calls with their results. Its instructions
are the `## Instructions` section of the tasks' `instruction.md`, identical in all 755, in
[`orca_instructions.text`](evals/investigation/orca/report_prompt/orca_instructions.text). The
only change is "return an empty report" for "write an empty file to `/app/report.md`". It may use
only what the investigation recorded and add no cause. Where a section asks for PromQL or Lucene
it cites the ES|QL the investigation ran.

The report is empty only when the investigation found no incident. ORCA asks "whether an incident
actually occurred", not whether the reported symptom was confirmed, and every incident task's
answer set is the flags active on the report day before detection that plausibly match the symptom
(paper §B5); a control's is empty. An incident here is a period of failed or slow requests the
investigation treated as a problem, even outside the reported window, already over, or judged
unrelated to the symptom; isolated errors it dismissed as noise (one failed request, scanner 404s,
start-up warm-up) are not. So an investigation that concludes "no incident in the reported window"
but describes an earlier failure still gets a report naming that failure's cause, and ORCA's judge
scores it, as a hallucination when that cause is not in the answer set. An empty report on an
incident task scores 0 on every rubric and is never a hallucination; on a control it passes.
ORCA's 5 Whys ends at "a process or system gap"; the writer stops at the investigation's own
finding unless the record establishes such a gap, and keeps fixes it did not establish under
Remediation, so the report does not invent a contributing cause. The report is stored on the task output as `orca_report_md`
(at most 100,000 characters). A failed write is recorded as `orca_report_error`.

**Graders.** [`orca/check_prediction.ts`](evals/investigation/orca/check_prediction.ts) ports the
verifier: the rubric rendering (including `tabulate`'s GitHub tables), `build_judge_prompt`,
`JUDGE_PROMPT_CONTROL`, both output schemas and the score maths.
[`check_prediction.test.ts`](evals/investigation/orca/check_prediction.test.ts) holds the port to the
Python's own output, byte for byte: judge prompts, three control prompts, both schemas and the
verdict aggregations, generated by
[`generate_parity_fixtures.py`](evals/investigation/orca/__fixtures__/generate_parity_fixtures.py)
with `tabulate` 0.10.0. The committed fixture renders hand-written rubrics in ORCA's format
([`synthetic_rubrics.json`](evals/investigation/orca/__fixtures__/synthetic_rubrics.json)) that cover
every rendering path, so no ORCA ground truth is in the repo. To check the port against ORCA's own
rubrics, one task for each of the 55 rubric sets the public tasks use, generate the full fixture
outside the repo and point the same test at it:

```bash
python3 -I evals/investigation/orca/__fixtures__/generate_parity_fixtures.py \
  <task>/tests/check_prediction.py --harbor <orca-bench dir> /tmp/parity_harbor.json
ORCA_PARITY_FIXTURES=/tmp/parity_harbor.json node scripts/jest \
  x-pack/solutions/observability/packages/kbn-evals-suite-nightshift-investigations/evals/investigation/orca/check_prediction.test.ts
```

**Rubrics.** The 32 rubric files the public tasks use are stored in GCS as one JSON object keyed
by event id, `gs://nightshift-datasets/orca-bench/rubrics/v1/rubrics.json` (content digest
`6f02f19ae6ec61dfd92d5a5e838737d9eaa4fc3421e149e65c15fda4050ee6d6`), each the task's
`tests/rubrics/<event_id>.json` unchanged. Tasks reference them through
`metadata.orca_expected.events[].event_id`. They are kept apart from the tasks because the 755 would
carry about 32 MB of them, over the dataset API's 5 MB request limit, and out of the repository
because the sandbox can clone it. The eval reads the file with the evals service account in
`GCS_CREDENTIALS` (exported in CI and by the `dev-vault` profile) and fails before any judge runs
when its count or content digest ([`rubrics.ts`](evals/investigation/orca/rubrics.ts)) differs. The
digest is `getOrcaRubricsHash` of the parsed rubrics, not `sha256sum` of the file, and keeps each
rubric's key order, which the judge prompt renders in. A changed rubric is a new
version (`v2/`), uploaded without overwriting and pinned in `ORCA_RUBRICS_RELEASE`. ORCA's data and
rubrics are CC BY 4.0, (c) the ORCA-bench authors; keep that attribution when sharing results or
the rubrics.

To cut a new version, from a Harbor download of `orca-bench/orca-bench` (see the parity commands
above): collect each task's `tests/rubrics/<event_id>.json` into one file, print its digest, upload
it without overwriting, then pin `uri`, `rubrics` and `sha256` in `ORCA_RUBRICS_RELEASE` and run the
parity test against the new rubrics with `ORCA_PARITY_FIXTURES` set.

```bash
python3 -I -c '
import json, pathlib, sys
rubrics = {}
for path in sorted(pathlib.Path(sys.argv[1]).glob("*/tests/rubrics/*.json")):
    rubric = json.loads(path.read_text())
    assert rubrics.setdefault(path.stem, rubric) == rubric, path
pathlib.Path("rubrics.json").write_text(json.dumps(dict(sorted(rubrics.items())), indent=1) + "\n")
print(len(rubrics), "rubrics")' <orca-bench dir>
node -r @kbn/setup-node-env -e '
const { readFileSync } = require("fs");
const { getOrcaRubricsHash } = require("./x-pack/solutions/observability/packages/kbn-evals-suite-nightshift-investigations/evals/investigation/orca/rubrics");
console.log(getOrcaRubricsHash(new Map(Object.entries(JSON.parse(readFileSync(process.argv[1], "utf8"))))));' rubrics.json
gcloud storage cp --if-generation-match=0 rubrics.json gs://nightshift-datasets/orca-bench/rubrics/v2/rubrics.json
```

The judge is `eis-openai-gpt-5-4`, the paper's judge model, not the agent connector (Customer-0's
judges bind to `eis-openai-gpt-6-sol`). An incident's
judge gets ORCA's prompt for its rubrics (one per `metadata.orca_expected.events[].event_id`, in
the verifier's order) with `orca_report_md` in place of `report.md`. It answers per rubric whether
the report placed the onset within 10 minutes, named the flag, explained the mechanism, and cited
each metric, log and trace cluster, plus a 0-3 score. A materially wrong claim lowers every
rubric's score by one. The scores read those verdicts as the verifier does:

| Score                  | Value                                                                                                          | Applies to |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- | ---------- |
| `orca_rca_accuracy`    | 1 when **every** rubric's flag was named (the prompt says "any one"; the code and the paper's numbers use all) | incidents  |
| `orca_rca_depth`       | the paper's reward: mean per-rubric score / 3                                                                  | incidents  |
| `orca_hallucination`   | 1 when the report is non-empty and matched no rubric's flag, even if it names no cause; minimize               | incidents  |
| `orca_control`         | 1 when the report is empty or places no incident inside the quiet window                                       | controls   |
| `orca_report_fidelity` | 1 when `report.md` adds no cause and keeps the investigation's verdict                                         | both       |

The three incident scores come from one judge call per run. An empty incident report needs no
call: every rubric scores 0 and it is not a hallucination. The control judge gets ORCA's
`JUDGE_PROMPT_CONTROL` with `current_time` and the quiet window from `orca_expected`, each defined
bound moved ten minutes inward and printed as Python's `isoformat` does, an open bound as `null`.
An empty control report passes without a call. `orca_report_fidelity` is our own check, by the same
judge, that the report step names no root or contributing cause the investigation did not and does
not turn an incident into an empty report or the reverse. The judge also sees the task
description, so facts taken from it are not counted as additions.

The prompts are ORCA's byte for byte, and so is the incident judge's output schema, sent as the
`score` tool's parameters. The inference API takes only `type`, `properties` and `required` at a
tool schema's top level, so the top-level `additionalProperties: false` is left out; nested schemas
keep theirs. The control judge's tool asks for `reasoning` before `claims_incident_in_quiet_window`:
with the decision first it committed before comparing the times and contradicted its own
reasoning. That field's description ("Compare each reported time of active impact with the window
bounds, then state the verdict.") is the one instruction the control judge sees that ORCA's does
not. `orca_hallucination` follows the verifier (`hallucinate_any = not any flag matched` for any
non-empty report), which is stricter than the paper's formal definition (a named root cause outside
the answer set): a non-empty report that names no cause counts. An incident judge answer without a
verdict for every rubric is retried rather than scored. The metric checklist asks whether the
report cited a query targeting each rubric's Prometheus metric family; the report cites the ES|QL
the agent ran over the ORCA indices, so a correct query under different field names may not be
credited. The paper runs GPT-5.4 at reasoning effort "high", temperature 1 and 128,000 max tokens.
These judges answer through a forced tool call, so the inference adapter sends reasoning effort
"none" to gpt-5 models, and temperature falls back to the provider default of 1. Until judges can
set an effort ([#297542](https://github.com/elastic/kibana/pull/297542)), the incident judge decides
without reasoning, and ORCA scores here are not directly comparable to the paper's.

**Failed runs.** The paper retried failed trials except those that raised `AgentTimeoutError` or
`NonZeroAgentExitCodeError` (Appendix I), and the verifier gives a trial without `report.md`
reward 0, which Harbor aggregates as 0 on every score. So a run that failed because of the agent is
scored as having no report: an investigation that timed out, whose agent round failed, or that
ended having recorded nothing scores 0 on accuracy, depth and hallucination, fails a control, and
is `n/a` for report fidelity. A failure of the harness, which the paper would have retried, is
`unscored` (null) and left out: an investigation that was never created, a round aborted from
outside, a conversation that did not persist, a structured report too large to keep its
hypotheses, or a `report.md` that could not be written or was cut at its bound. `execution_success`
counts the first three. The eval also fails when fewer than 80% of the reports it tried to write
can be graded, and before any investigation when a task's event has no rubric. Quote
`execution_success`, and the number of unscored runs, next to any ORCA rate. A run that ended without a verdict but recorded hypotheses gets a report written from them and is scored.
A task without `orca_expected`, the 10 private medium tasks of the sampled 50, is `n/a`.

**Earlier scores.** Before the port, accuracy and hallucination came from our own flag extraction
(`OrcaFlagsJudgePrompt`) over the structured answer, compared with `metadata.plausible_flags` in
code: the judge saw no evidence and no rubric, a flag named without a variant matched any variant,
and hallucination needed at least one named cause. A slice 1 spot check found 22 partial hits and
16 "no incident found" reports among incident runs that scored 0 on both, which ORCA's code also
scores 0 on both when the investigation found nothing at all and its report is empty.
`NIGHTSHIFT_ORCA_LEGACY_JUDGES=true` adds those two scores as `orca_flags_rca_accuracy` and
`orca_flags_hallucination`, to compare both graders on the same runs.

`goal_pass` is unchanged: it scores the single best hypothesis and passes at 4/5.
`rca_anti_leakage` judges trajectory leakage of incident records and post-resolution writeups. It
does not see prompt leakage, and a feature-flag key in telemetry is a legitimate signal. Nor does
it look for the rubrics themselves: they are public in the ORCA-bench repository, and the sandbox
can reach GitHub, as the paper's agents could reach the internet.

`nightshift/orca-sampled50-v4` copies `plausible_flags` from the public Harbor dataset
`orca-bench/orca-bench` (`sha256:2add497ac2f93468dba1b83977c295a784c89031754e6a35520195345ad62ada`).
A task matches when `sha256(case_id)` truncated to 16 hex characters is that task's package name
and the task's `user_facing_issue` appears in the question. The copied value is the set of
`events[].root_cause` keys, with duplicate events of the same key removed. The 32 non-medium
incident tasks match and are in the paper's Verified view (the non-medium rows of the sampled
tasks that the ORCA build keeps on the public side: 32 incidents and 8 controls). Those 8
controls, and the 2 medium controls, have the official empty answer set. Golden drops an empty
metadata array, so the release omits `plausible_flags` and the judges read the control markers.
The 10 medium tasks are not in the public 755 and are not a paper tier. The 8 medium
incident tasks have no official answer set, so `plausible_flags` is omitted and they stay out of
any quoted ORCA accuracy or hallucination number:
`d6-big-cartfailure-on-02-medium_ttd60m_range30m_off+10m`,
`d5-ic2-adfailure-on-03-medium_ttd480m_at_off+10m`,
`d3-d2dep-paymentfailure-10-02-medium_ttd480m_period_previous-period`,
`d4-d3dep-paymentunreachable-on-03-medium_ttd1440m_day_same-day`,
`d3-ic1-loadgeneratorfloodhomepage-on-02-medium_ttd60m_range30m_off+10m`,
`d1-c1-admanualgc-on-02-medium_ttd15m_at_off+10m`,
`d1-i1-imageslowload-on-02-medium_ttd480m_period_previous-period`,
`d2-cc1-adfailure-on-02-medium_ttd1440m_day_same-day`.
v4 differs from v3 in three ways. Its questions no longer name the ORCA indices. Every task records
`telemetry_snapshot_time`: the 40 public tasks copy their Harbor task's, and the 10 medium tasks
take the first snapshot strictly after `current_time` plus five minutes among the 125 snapshots the
public tasks name. That choice is exact, because each lands under 5 minutes before the next known
snapshot and ORCA's snapshots are at least 300 s apart; the same rule reproduces all 664 public
snapshots outside ORCA's last-snapshot fallback. The 40 public tasks carry `orca_expected`.
`nightshift/orca-sampled50-v3` and `-v2` are unchanged.

The previous run of this pinned 50 is the 28 October 2026 Sonnet 4.6 investigation
`bk-01a184b7-e436-462e-9b4b-015d32c3ae77` on `nightshift/orca-sampled50-v2`. Its mean `goal_pass`
was 0.515. That number is not ORCA accuracy: the release had no plausible-flag set, so the ORCA
scores were not available. The 42-question `goal_pass` numbers are a different eval. The latest
stored run, 21 October 2026 `bk-01a1606b-fecd-479e-b2ae-eb4eedb78385` on
`nightshift/orca-ech-full-20261019`, has mean `goal_pass` 0.875. A flag-query split on that eval,
where 39 of 42 investigations touched `feature_flag.key` and mean `goal_pass` was about 0.89, is
a correlation and is not ORCA accuracy.

Do not compare these scores with the paper's published rates yet. This agent reads telemetry with
ES|QL and reaches the Astronomy Shop source by cloning it; the paper's agents have a checkout and
Grafana (Prometheus, Jaeger, OpenSearch), an hour per task, and write `report.md` themselves; ours
is written after the investigation (see [grading](#grading)). The closer paper baseline is the telemetry-only Sonnet 4.6 result, 21.4%,
against 30.9% for the same model with code. The 40 matched tasks above are the Verified view, so
a later writeup may quote Verified only for those 40, still with this tool-surface caveat. The
paper's 25.3% and 10.0% are not like-for-like.

### Public 755

`nightshift/orca-bench-public755-v2` (`7e7dd22d-83fb-54a5-9e51-dd2b67def0ef`, 755 examples, sha256
`f6a6f74aba362adb3dfe2882422f1ea23c1fb0db4169116579b42c38d45777a1`) holds every task of the public
Harbor dataset above: 617 incident tasks and 138 controls, with tiers easy 245, hard 264 and
universal 246. The tiers are the question's granularity, not the paper's difficulty: the paper's
Easy, Medium and Hard (`orca_difficulty`) are our `easy`, `hard` and `universal`, one to one. Each
example is built from its Harbor task:

- `case_id` is the name whose `sha256` prefix is the task's package name, and `harbor_task` is
  the package. Every one of the 755 resolves to exactly one name.
- The question uses the task's stated current time, `reported_styled` and `user_facing_issue`,
  in the same wording as `nightshift/orca-sampled50-v4`. On the 40 tasks both releases hold, the
  questions, flag sets, current times and snapshot times are identical.
- `plausible_flags` is the set of `events[].root_cause` keys. On 77 incident tasks it does not
  contain the flag the `qid` names, for example `d1-n1-loadGeneratorFloodHomepage-on-00-hard`,
  whose answer is `imageSlowLoad`. That set is ORCA's answer.
- The reference answer is the rubric description and mechanism of the task's first event, so
  `goal_pass` and RCA accuracy read the same cause. Four v3 incidents describe the `qid` flag
  instead.
- `difficulty` is the tier (easy, hard or universal), as in v3, and `orca_difficulty` is the
  task's own difficulty label. Controls carry `quiet_window` from the task. Ten of them have no
  start.
- `telemetry_snapshot_time` is the snapshot named in the task's environment.
- `orca_expected` is the task's `tests/expected.json`.
- v2 differs from v1 only in that its questions no longer name the ORCA indices, and in
  `orca_expected`. `nightshift/orca-bench-public755-v1` is unchanged.

Every root-cause event of the 755 falls inside the ORCA cluster's data. Its logs, traces and
metrics each cover every hour from 2026-04-19T03:00Z through the 2026-04-24T19:00Z hour, which
holds ORCA's last snapshot.

The 755 is a periodic baseline, not a CI shard. Each `orcabench-<index>-of-5` shard budgets 120
minutes for its 10 of the sampled 50 tasks, and release-gate issue
elastic/nightshift-program#1893 wants gates under 30 minutes. At
eight investigations at a time the 755 needs tens of hours, so run it in slices. The score API
returns at most 10,000 scores per experiment, so a run that would write more (the unsliced 755
writes about 13,600) fails before any investigation starts.
`NIGHTSHIFT_ORCA_RELEASE=public755` selects the release, and `NIGHTSHIFT_ORCA_SLICE=<index>/<count>`
runs one contiguous part of it in `case_id` order. Each run validates the whole release, then runs
only its slice's examples against the release itself, so every slice's scores land on the
release's examples and show up in their history in the Evals UI. Each slice is its own experiment,
`Nightshift ORCA investigation traces (slice <index>/<count>)`, so a slice's checks see only its own
scores, while slices of one build share its execution and so merge into one row of a comparison.
The slice count can change between runs without breaking that history.

Report the 755 by `orca_difficulty` (Easy, Medium, Hard), so a rate is read against the paper's
tier of the same name, with `execution_success` and the number of unscored runs next to each
rate. Quote the 40 sampled tasks against Verified only with the task-by-task match above. The 10
medium tasks in the sampled 50 are their own line and are not a paper tier. The headline run keeps
flag telemetry visible.

The flag ablation runs the same agent, tasks and judge with every flag document hidden:
flagd's own logs, spans and metrics, any document with a `feature_flag` field, flag-evaluation
spans, and log lines that name a flag (`ORCA_FLAG_DOCUMENTS_QUERY` in
[`orca_cutoff.ts`](evals/investigation/orca_cutoff.ts)). Set
`NIGHTSHIFT_ORCA_TELEMETRY_VARIANT=no-flags` and each cutoff key's document-level security becomes
`{"bool": {"filter": [<the cutoff range>], "must_not": [<the flag documents>]}}`, so no query the
agent writes can bring them back. It needs no other credential. The preflight then expects the
flag-free counts and no flag document through any key, and every score records
`telemetry_variant: no-flags`.

```bash
NIGHTSHIFT_DATASETS=orcabench NIGHTSHIFT_ORCA_TELEMETRY_VARIANT=no-flags \
  NIGHTSHIFT_ORCA_RELEASE=public755 NIGHTSHIFT_ORCA_SLICE=1/8 \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault
```

The Nightshift Vault config must hold a `nightshiftOrcaEs` block (see
[`vault/config.example.json`](vault/config.example.json)) with the ORCA cluster's `url` and the
`username` and `password` of the eval user above. The Scout hook refuses an ORCA run without them,
and exports them only to the ORCA shards. The block also holds `apiKey`, the read-only ORCA key that
the [local dev setup](../../plugins/nightshift_investigations/scripts/local_dev/) reads; the evals
themselves don't use it.

- The dataset's ID, case count and content digest are pinned in
  [`orca_dataset.ts`](evals/investigation/orca_dataset.ts). A changed release fails before any
  investigation starts, as does a source or key that fails the [preflight](#telemetry-cutoff).
- Each task runs once, at most eight at a time, and Playwright doesn't retry the test.
- The eval fails when fewer than 80% of investigations complete (60% for a slice of fewer than 50
  tasks, such as a 10-task CI slice, which is too small for the full-run rate), when fewer than
  80% of the report.md it tried to write are usable, or when none returned ORCA telemetry. Judge
  scores are advisory.
- All shards draw on one sandbox pool. When it runs out, investigations end without a
  conclusion and the eval fails, so leave room for overlapping builds.

Locally, start a fresh Scout server for ORCA:

```bash
NIGHTSHIFT_DATASETS=orcabench node scripts/evals start \
  --suite nightshift-investigations --profile dev-vault

# One slice of the public 755
NIGHTSHIFT_DATASETS=orcabench NIGHTSHIFT_ORCA_RELEASE=public755 NIGHTSHIFT_ORCA_SLICE=1/8 \
  node scripts/evals start --suite nightshift-investigations --profile dev-vault
```

The ORCA telemetry is CC BY 4.0; keep the dataset's attribution when sharing results.

## CI

Registered in [`evals.suites.json`](../../../../../.buildkite/pipelines/evals/evals.suites.json)
as `nightshift-investigations`.

- **Where it runs:** a serverless observability Scout cluster; `run_suite.sh` reads `scoutArch` /
  `scoutDomain` from the suite entry.
- **What runs:** the same shards on PRs, weekly and daily, each on its own Scout server. ORCA
  runs as five slices of the sampled 50, each on its own agent. The two Customer-0 shards run up
  to 16 sandbox investigations each, so they share the `sandbox-heavy` concurrency group, capped
  at 2 across builds; the ORCA slices and reinforcement share a cap of 12. A single-model build
  runs every shard at once, and when such builds overlap, only the Customer-0 shards wait. The
  weekly run's three models queue for both caps, and while it runs a PR's Customer-0 shards can
  wait up to an hour:

  | Shard                        | Dataset                                                      | Judge                  |
  | ---------------------------- | ------------------------------------------------------------ | ---------------------- |
  | `customer0-golden`           | `ns-investigation-golden-2710` ([how to change it](#running-a-new-golden-cut-in-ci)) | `eis-openai-gpt-6-sol` |
  | `customer0-connector-probes` | `nightshift/ns-connector-elastic`                            | `eis-openai-gpt-6-sol` |
  | `orcabench-1-of-5` … `orcabench-5-of-5` | One fifth each of [ORCA sampled 50](#orca-benchmark) | `eis-openai-gpt-5-4`   |
  | `reinforcement`              | The committed [reinforcement replays](#reinforcement-micro-eval) | `eis-openai-gpt-6-sol` |

  The suite's ci-prod secret,
  `kv/ci-shared/kbn-evals/nightshift`, must hold the `sandbox` block, and `nightshift.telemetry` for the Customer-0 shards;
  `.buildkite/scripts/steps/evals/run_suite.sh` reads it and runs the suite's `scoutHook` on it
  before starting Scout (failing the step if it cannot be read), and Buildkite agents must be able
  to reach the sandbox-api host.
- **On a PR:** add the `evals:nightshift-investigations` label plus a `models:` label (for example
  `models:eis/anthropic-claude-5.5-sonnet`) to choose which model investigates. Without a `models:`
  label the suite is skipped, like other suites that run the real agent.
- **Weekly:** a step in [`llm_evals.yml`](../../../../../.buildkite/pipelines/evals/llm_evals.yml)
  runs it against Sonnet 5.5, GPT 5.6 Sol and GPT 5.6 Terra, set by
  `weeklyEisModelGroups` in the suite entry.
- **Daily:** [`daily_evals.yml`](../../../../../.buildkite/pipelines/evals/daily_evals.yml)
  ([`kibana-evals-daily-llm-evals`](https://buildkite.com/elastic/kibana-evals-daily-llm-evals))
  runs every shard against Sonnet 5.5, the production investigation model, at 02:00 UTC on
  weekdays.
- **Slack:** weekly and daily runs post to `#nightshift-alerts`, resolved from `slackChannel` in
  the suite entry (weekly) or `EVAL_SLACK_NOTIFICATION_CHANNEL` (daily). A failure posts a triage
  summary. A run where every eval step passed posts a short passed message, so the channel shows
  the run happened; scores have no pass threshold. Both only post from `main`; a weekly or daily
  build started on another branch runs the evals but skips the Slack post.
- **Scores** reach the golden cluster automatically, through `EVAL_KBN_URL` in CI.

## Validation

```bash
node scripts/jest x-pack/solutions/observability/packages/kbn-evals-suite-nightshift-investigations
node scripts/type_check --project x-pack/solutions/observability/packages/kbn-evals-suite-nightshift-investigations/tsconfig.json
node scripts/check.js --scope=local
```

The native trace-only run above is the end-to-end acceptance seam. Unit tests cover malformed
datasets and task failures, including preserving partial evidence when workflow details fail.

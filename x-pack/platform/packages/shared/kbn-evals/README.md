# @kbn/evals

Offline evaluation framework for LLM-based workflows in Kibana. Requires the `evals` plugin to be enabled.

**Entry points:**

- **Local** - `node scripts/evals start` (interactive CLI, see [CLI.md](./CLI.md) for the full command reference)
- **CI on PRs** - GitHub labels (`evals:<suite-id>`, `models:<model-group>`)
- **On-demand** - [Buildkite pipeline](https://buildkite.com/elastic/kibana-evals-on-demand-llm-evals)
- **UI** - the "New experiment" form on the Experiments tab runs experiments server-side via Kibana Workflows, no CLI required (see [From the UI](../../../plugins/shared/evals/README.md#from-the-ui))
- **Agent Builder** - the `eval-experiment-authoring` skill composes, previews, saves, and runs experiments from a chat (see [From Agent Builder](../../../plugins/shared/evals/README.md#from-agent-builder))
- **Workflow YAML** - a version-controlled experiment workflow file, run via Workflows Management (see [From YAML](../../../plugins/shared/evals/README.md#from-yaml))

---

## 1. Running evaluations

### 1.1 Getting started locally

```bash
node scripts/evals start
```

On first run, `start` prompts for an infrastructure target, discovers connectors, starts background services (EDOT collector + Scout), and runs a Playwright eval suite. Subsequent runs reuse the running services for fast iteration.

Suite selection is interactive. `start` lists registered suites from [`evals.suites.json`](../../../../../.buildkite/pipelines/evals/evals.suites.json). Pass `--suite <id>` to skip the prompt.

**Validate your setup with the smoke tests:**

```bash
node scripts/evals start --suite smoke-tests
```

#### Profiles

| `--profile` value | Behavior                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| `dev-vault`       | Read Golden Cluster config from Vault at runtime (requires `vault login --method oidc`). No file needed. |
| `local`           | Use `config.local.json` (auto-created with localhost defaults if missing).                               |
| `<name>`          | Use `config.<name>.json`. If missing, runs an interactive wizard.                                        |
| _(omitted)_       | Interactive prompt: local / golden-cluster / custom.                                                     |

Config files live in `scripts/vault/config.<profile>.json`. The golden cluster profile reads secrets directly from Vault -- no local file required.

#### Key flags

| Flag                | Description                                                            |
| ------------------- | ---------------------------------------------------------------------- |
| `--suite <id>`      | Suite to run (interactive prompt if omitted)                           |
| `--model <id>`      | Connector/model to evaluate (comma-separated OK)                       |
| `--judge <id>`      | Connector for LLM-as-a-judge evaluators                                |
| `--grep <pattern>`  | Filter tests by name                                                   |
| `--repetitions <n>` | Repeat each example N times                                            |
| `--concurrency <n>` | Examples each experiment runs at once (default 5)                      |
| `--space-ids <ids>` | Spaces to assign datasets and scores to (the run works from the first) |
| `--skip-server`     | Skip EDOT/Scout startup (use existing services)                        |
| `--skip-init`       | Skip config and connector setup                                        |
| `--dry-run`         | Print configuration and exit                                           |

#### EIS connector setup

`start` auto-detects missing connectors and walks you through EIS model discovery (Vault auth, model selection, connector generation). To run setup separately and discover connectors to use across terminals:

```bash
node scripts/evals init
```

#### Loading datasets from Golden Cluster

Use `--evaluations-kbn-profile` when the Kibana holding datasets, scores and results should come from the shared golden cluster:

```bash
node scripts/evals start --suite agent-builder --evaluations-kbn-profile dev-vault
```

#### Filtering, model selection, judge, repetitions, concurrency

```bash
node scripts/evals start --suite agent-builder --grep "product documentation"
node scripts/evals start --suite agent-builder --model eis-gpt-4.1 --judge eis-claude-4-5-sonnet
node scripts/evals start --suite agent-builder --model eis-gpt-4.1,eis-claude-4-sonnet
node scripts/evals start --suite agent-builder --repetitions 3
node scripts/evals start --suite agent-builder --concurrency 8
```

`--concurrency` (or `EVAL_CONCURRENCY`) sets how many examples each experiment runs at once. It falls back to the `concurrency` passed to `createPlaywrightEvalsConfig`, then 5. A spec that passes its own `concurrency` to `runExperiment` still wins, and the run logs a warning when that overrides the value you asked for. Server-side limits such as Task Manager capacity stay with the suite's Scout config set.

> **Rate limits:** Concurrent LLM calls are roughly workers × concurrency. Connectors such as EIS and the LLM Gateway enforce requests-per-minute limits, so a high `--concurrency` can cause 429 (rate limit) errors. If they occur, reduce `--concurrency` or set `KBN_EVALS_HTTP_RETRIES` to retry `fetch` requests (off by default).

#### Advanced options

<details>
<summary>OpenRouter setup</summary>

If you have an OpenRouter API key (from vault config or `OPENROUTER_API_KEY`):

```bash
bash x-pack/platform/packages/shared/kbn-evals/scripts/openrouter/dev_env.sh
```

This generates connectors from the OpenRouter catalog and prints `export` lines for `OPENROUTER_BASE_URL`, `OPENROUTER_API_KEY`, and `KIBANA_TESTING_INFERENCE_ENDPOINTS`.

</details>

<details>
<summary>Scout server (standalone)</summary>

`start` manages Scout automatically. To run it independently:

```bash
node scripts/evals scout
```

This wraps `node scripts/scout.js start-server --arch stateful --domain classic --serverConfigSet evals_tracing`.

</details>

<details>
<summary>EDOT collector (standalone)</summary>

`start` manages the EDOT collector automatically. To run it independently:

```bash
node scripts/edot_collector.js
# Override target ES cluster:
ELASTICSEARCH_HOST=http://localhost:9200 node scripts/edot_collector.js
```

</details>

<details>
<summary>Running directly via Playwright</summary>

Only use this if the CLI doesn't cover your use case. Ensure Scout and EDOT are already running.

```bash
node scripts/playwright test --config x-pack/platform/packages/shared/<suite-dir>/playwright.config.ts
```

</details>

<details>
<summary>Skipping connector setup/teardown</summary>

If evaluating with pre-configured connectors (e.g. from `kibana.yml`):

```bash
KBN_EVALS_SKIP_CONNECTOR_SETUP=true node scripts/evals run --suite <id>
```

</details>

<details>
<summary>Running against your local/dev Kibana</summary>

We recommend using Scout (the default). If you must target your own Kibana instance, create `.scout/servers/local.json`:

```json
{
  "serverless": false,
  "isCloud": false,
  "hosts": { "kibana": "http://localhost:5601/<basePath>" },
  "auth": { "username": "elastic", "password": "changeme" }
}
```

You must also configure tracing in `kibana.dev.yml`:

```yaml
elastic.apm.active: false
elastic.apm.contextPropagationOnly: false
telemetry.enabled: true
telemetry.tracing.enabled: true
telemetry.tracing.sample_rate: 1
telemetry.tracing.exporters:
  - http:
      url: 'http://localhost:4318/v1/traces'
```

> **Note:** Starting Scout overwrites `.scout/servers/local.json`, so you may need to recreate it when switching back.

</details>

---

### 1.2 Running evals on PRs (CI)

Add GitHub labels to trigger evals in PR CI:

| Label                         | Effect                                                            |
| ----------------------------- | ----------------------------------------------------------------- |
| `evals:<suite-id>`            | Run a specific suite                                              |
| `evals:all`                   | Run all suites, except those with `"excludeFromEvalsAll": true`   |
| `models:<model-group>`        | Select model(s) to evaluate (required -- evals skip without this) |
| `models:judge:<connector-id>` | Override the judge connector                                      |
| `models:weekly-eis-models`    | Per-suite EIS model alias (resolves from `evals.suites.json`)     |
| `evals:skip-<suite-id>`       | Skip a suite, e.g. `evals:skip-smoke-tests`                       |
| `evals:skip`                  | Skip every suite that [requires an evals decision](#requiring-an-evals-decision-on-prs) |
| `evals:accept-regression`     | Merge despite a [regression gate](#regression-gate) failure       |

Model groups follow the pattern `eis/<modelId>` for EIS or `llm-gateway/<model>` for the LLM Gateway (a `/` in the model name becomes `-`).

A step that uses an LLM Gateway model or judge gets one gateway token when it starts, and the token lasts about an hour. When the step runs longer than that, the gateway requests fail with `401`.

A suite whose results are only comparable under one fixed judge (e.g. one scored against a pinned baseline) can set `defaultJudge` to a judge connector id in its `evals.suites.json` entry:

```json
"defaultJudge": "eis-abc-1"
```

The judge is resolved in this order: `models:judge:` label (locally `--evaluation-connector-id`, then `EVAL_CONNECTOR_ID`), then the suite's `defaultJudge`, then the Vault `evaluationConnectorId`.

`defaultJudge` applies to PR (label-triggered) runs and the local CLI. Weekly and on-demand runs go straight to `run_suite.sh`, where the Vault default is already exported, so they use `EVAL_CONNECTOR_ID` or the Vault default and ignore the `defaultJudge`.

PRs touching the eval framework get `evals:smoke-tests` automatically
([`.github/paths-labeller.yml`](../../../../../.github/paths-labeller.yml)). Add
`evals:skip-smoke-tests` to skip it.

When the labels match, PR CI triggers the dedicated
[`kibana-evals-pr-llm-evals`](https://buildkite.com/elastic/kibana-evals-pr-llm-evals) pipeline. Results
surface on the PR as a separate `kibana-evals` commit status — open its build for per-suite/per-model
results and triage.

Every run logs a link to its experiments in the evals UI
(`/app/management/ai/evals/experiments/<experiment-id>?execution_id=<execution-id>`) after the
score table. The link points at the Kibana that received the scores: `EVAL_KBN_URL` when set
(by CI, `--evaluations-kbn-url`, or the evaluations-kbn profile's `evaluationsKbn.url`; `dev-vault` and a
synced `config.json` point it at the golden cluster), otherwise the Kibana Scout ran against. On Buildkite (PR, weekly and on-demand builds) the same
links are added to a `kbn-evals-experiments-<suite>` build annotation, one row per model and
shard, so they show at the top of the build. Logged URLs never include credentials.

#### Requiring an evals decision on PRs

A suite can make PRs that touch its code decide whether to run its evals. Add
`requireDecisionOnPaths` and `defaultModelGroups` to its
[`evals.suites.json`](../../../../../.buildkite/pipelines/evals/evals.suites.json) entry:

```json
"defaultModelGroups": ["eis/anthropic-claude-5.5-sonnet"],
"requireDecisionOnPaths": {
  "include": ["x-pack/solutions/my_solution/plugins/my_plugin/server/**"],
  "exclude": ["**/*.test.ts", "x-pack/solutions/my_solution/plugins/my_plugin/server/routes/**"]
}
```

A matching PR gets a failing `evals gate` check until it has `evals:<suite-id>` (run) or
`evals:skip` (skip every gated suite; doesn't affect `smoke-tests`). A run label counts if it's added
before the PR's Kibana build finishes; after that, push or comment `/ci`.

Include whole plugins and exclude only folders that don't change agent behaviour, so new folders are
gated by default. Config tests fail if an include matches nothing or an exclude hides a prompt file.
`**` skips dot folders and dotfiles, so list those separately. When you opt in, add a few real paths
to [`evals_gate_scenarios.test.ts`](../../../../../.buildkite/pipelines/evals/evals_gate_scenarios.test.ts).
See [Nightshift Investigations](../../../../solutions/observability/packages/kbn-evals-suite-nightshift-investigations/README.md#pr-evals-gate)
for a worked example.

##### Regression gate

To also block merging on a regression, add `regressionGate` with one pre-registered metric:

```json
"regressionGate": {
  "dataset": "my-golden-dataset",
  "evaluator": "goal_pass",
  "minAbsoluteDrop": 0.1,
  "alpha": 0.05,
  "maxBaselineAgeDays": 3
}
```

The run is compared with the latest `main` baseline for the suite's first default model. It fails the
`evals gate` check only if the metric drops by at least `minAbsoluteDrop` with p < `alpha`; fix it or
add `evals:accept-regression` (`evals:skip` doesn't clear a regression on the same commit). A missing
or stale baseline, too few examples, or an infra failure counts as inconclusive and never fails it.
Other evaluators stay advisory. The check isn't required yet, so a failing verdict doesn't stop a
merge on its own.

A gated suite runs on every push, and the check only accepts a verdict measured on the head commit.
`models:*` labels add to the default model rather than replace it.

##### Pinned-baseline regression report

> **Experimental**: `regressionReportGates` and `--report-gates` are a temporary path and
> will be replaced by an extended `regressionGate`
> ([elastic/search-team#17503](https://github.com/elastic/search-team/issues/17503)). Do not
> adopt them in new suites; a suite cannot carry both configs. `--baseline-pinned` and the
> pinning workflow below are not affected by that change.

A regression suite can compare PR runs against a pinned baseline instead of the latest run on
`main`: an immutable snapshot of one blessed execution's scores, stored on the evaluations
cluster. Set `pinnedBaseline` on the suite entry, and optionally `regressionReportGates` to
supply the report thresholds (without it the CLI's built-in placeholders apply):

```json
"pinnedBaseline": true,
"regressionReportGates": {
  "defaults": { "failRelativeChange": 0.15, "warnRelativeChange": 0.08, "alpha": 0.05 },
  "evaluators": { "Factuality": { "warnRelativeChange": 0.05 } }
}
```

The PR comment then opens with a report-only verdict over every (dataset, evaluator) slice:
fail on a significant worsening of at least `failRelativeChange` of the baseline mean, warn at
`warnRelativeChange` or on any significant worsening. Unlike the merge gate above, the report
never blocks a PR. The thresholds are placeholders until the suite's noise floor is measured.

**Who pins, and how.** A baseline exists per (suite, task model) and is only created or moved
deliberately:

- The scheduled baseline pipeline runs the suite with `EVAL_PIN_BASELINE=1`, which pins the
  run's scores after a clean export (`run_suite.sh` refuses filtered, sharded, or
  export-incomplete runs).
- A suite owner can pin a specific green run by hand:
  `node scripts/evals ext pin-baseline --suite <suite-id> --execution-id <bk-BUILD::suite::model> --reason "..."`
  (needs `EVAL_KBN_URL`/`EVAL_KBN_API_KEY` for the evaluations cluster and the `manage_evals`
  privilege). Pass `--expect-scores <n>` to refuse the pin unless the baseline holds exactly
  that many scores.
- Pinning an already-pinned execution re-promotes its stored snapshot: that is the rollback
  path after a bad pin.

Until a baseline is pinned for each of the suite's models, a PR that runs the suite (its
own label, or `evals:all`) gets an informational "No pinned baseline" note instead of a
comparison. Seed the baselines before flipping `pinnedBaseline` on; `agent-builder-regression`
shipped with the flag on accepting that window, because the owner seeds its baselines as
soon as the registry routes deploy and nothing consumes the suite's comparisons until the
suite is announced.

#### Per-spec model groups

The weekly run normally runs every model in a suite against every spec. To run a spec against
fewer models, list it under `specModelGroups` in
[`evals.suites.json`](../../../../../.buildkite/pipelines/evals/evals.suites.json):

```jsonc
{
  "id": "significant-events",
  "weeklyEisModelGroups": ["eis/openai-gpt-5.4", "eis/anthropic-claude-4.6-opus", "eis/openai-gpt-5.4-mini"],
  "specModelGroups": [
    { "files": ["evals/discovery/discovery.spec.ts"], "models": ["eis/openai-gpt-5.4"] },
    { "files": ["evals/ki_feature_extraction/ki_feature_extraction.spec.ts"], "models": ["eis/openai-gpt-5.4-mini"] }
  ]
}
```

- `files` are paths relative to the suite's config directory.
- A spec without an entry (or without `models`) runs against the whole `weeklyEisModelGroups` list.
- Every model in `specModelGroups` must be in `weeklyEisModelGroups`, and every model there must
  be in the weekly step's `EVAL_MODEL_GROUPS` in `llm_evals.yml`. Both are checked in PR CI. The
  weekly run requests `EVAL_MODEL_GROUPS`; EIS provisions every model it discovers.
- `shards` are unrelated. They decide which specs share a CI step, not which models run. A shard
  can also set `judge` to an evaluation connector id (for example `"judge": "eis-openai-gpt-5-4"`)
  to pin the judge for its steps only; shards without one keep the suite-wide judge.
- Only the weekly run (`KBN_EVALS_WEEKLY=1`) applies this. PR and on-demand runs still run every
  model against every spec.

On every run, a suite's fanout steps share one Buildkite concurrency group across builds, limited
to `fanoutConcurrency` steps at once (4 when unset):

- A shard can set `concurrencyGroup` to a key of the suite's `concurrencyGroups` (for example
  `"concurrencyGroups": { "sandbox-heavy": 2 }`) to count against that limit instead, so expensive
  shards can be capped without holding back the rest. A step that runs every spec (a grep run, or a
  suite without shards) takes the group with the lowest limit.
- `stepTimeoutInMinutes` bounds each fanout step (120 when unset); `shardStepTimeoutInMinutes`, when
  set, bounds a one-shard step instead.
- A shard id of the form `<base>-<index>-of-<count>` marks slices of one shard. Every slice lists
  the same spec files, and the suite reads its part from the id.

`spec_model_groups.test.js` fails PR CI if an entry points at a missing file, lists a file twice,
names a model outside the weekly list, or leaves a spec on disk unlisted.

**Preview the fanout locally.** `get_fanout_matrix.js` prints one `{ connectorId, shardId,
specFiles, judge?, concurrencyGroup? }` line per CI step. It needs an endpoint for every weekly model, so fake them from the
suite config. Drop `KBN_EVALS_WEEKLY=1` to see the PR / on-demand fanout.

```bash
CI=x-pack/platform/packages/shared/kbn-evals/scripts/ci
export EVAL_SUITE_INFO="$(node $CI/get_suite_info.js nightshift-investigations)"
export EVAL_MODEL_GROUPS="$(jq -r '.weeklyEisModelGroups | join(",")' <<<"$EVAL_SUITE_INFO")"
export KIBANA_TESTING_INFERENCE_ENDPOINTS="$(jq -c '[.weeklyEisModelGroups[] | ltrimstr("eis/")]
  | map({ key: ("eis-" + gsub("[^a-zA-Z0-9]+"; "-")), value: { provider: "elastic", providerConfig: { model_id: . } } })
  | from_entries' <<<"$EVAL_SUITE_INFO")"
KBN_EVALS_WEEKLY=1 node $CI/get_fanout_matrix.js
```

**Run it on real agents.** Start an [on-demand build](#13-on-demand-evals-buildkite) with
`KBN_EVALS_WEEKLY=1` in the build environment, from any branch other than `main`. On `main`,
`KBN_EVALS_WEEKLY` makes the notify step post to the suite's team Slack channel, whether the run
passes or fails. A build on another branch never posts to Slack; on `refs/pull/<N>/head` a failure
is still posted as a comment on that PR.

---

### 1.3 On-demand evals (Buildkite)

Run a suite on any branch without a PR:

1. Open [kibana-evals-on-demand-llm-evals](https://buildkite.com/elastic/kibana-evals-on-demand-llm-evals)
2. Click **New build**, select branch/commit
3. Add environment variables:

| Variable                          | Required           | Description                                                                                                  |
| --------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `EVAL_SUITE_ID`                   | yes                | Suite id from `evals.suites.json`. Comma-separate to run several suites                                      |
| `EVAL_MODEL_GROUPS`               | yes                | Comma-separated model groups, e.g. `eis/openai-gpt-5.4,llm-gateway/gemini-3.7-flash`                         |
| `EVAL_INCLUDE_EIS_MODELS`         | for `eis/*` models | Set to `1` when using EIS models or an EIS judge                                                             |
| `EVAL_CONNECTOR_ID`               | no                 | LLM-as-judge connector override                                                                              |
| `EVAL_SERVER_CONFIG_SET`          | some suites        | From `serverConfigSet` in `evals.suites.json`                                                                |
| `EVAL_SCOUT_ARCH` / `EVAL_SCOUT_DOMAIN` | some suites  | From `scoutArch` / `scoutDomain` in `evals.suites.json` (default `stateful` / `classic`)                     |
| `KIBANA_BUILD_ID`                 | no                 | Reuse a Kibana build from another job (skips build step)                                                     |
| `EVAL_GREP`                       | no                 | Playwright test name filter (same as `node scripts/evals run --grep`)                                        |
| `EVAL_REPETITIONS`                | no                 | Repeat each example N times (same as `--repetitions`)                                                        |
| `EVAL_CONCURRENCY`                | no                 | Examples each experiment runs at once (same as `--concurrency`)                                              |
| `EVAL_SPACE_IDS`                  | no                 | Comma-separated spaces to assign datasets and scores to (same as `--space-ids`)                              |
| `EVAL_SLACK_NOTIFICATION_CHANNEL` | no                 | Slack channel or member ID to send the triage to. If unset, no Slack notification is sent for on-demand runs |

Example (single suite):

```text
EVAL_SUITE_ID=agent-builder
EVAL_MODEL_GROUPS=eis/openai-gpt-5.4
EVAL_INCLUDE_EIS_MODELS=1
```

Example (multiple suites):

```text
EVAL_SUITE_ID=agent-builder,observability-ai,streams
EVAL_MODEL_GROUPS=eis/openai-gpt-5.4
EVAL_INCLUDE_EIS_MODELS=1
```

#### Where the triage summary is sent (on-demand)

On-demand triage routing is "branch OR PR" (never both), plus an independent Slack opt-in:

- Run a **branch**: set the New Build **Branch** to branch (e.g. `main`). No PR comment is posted.
- Run a **PR**: set the New Build **Branch** to `refs/pull/<N>/head` (e.g. `refs/pull/123/head`), Commit `HEAD`.
- **Slack** is independent: set `EVAL_SLACK_NOTIFICATION_CHANNEL` to send the triage to a Slack channel.

Example (PR run + Slack)
Set Branch to `refs/pull/<N>/head`, Commit `HEAD`, then under Options -> Environment Variables:

```text
EVAL_SUITE_ID=observability-ai
EVAL_MODEL_GROUPS=eis/openai-gpt-5.4
EVAL_INCLUDE_EIS_MODELS=1
EVAL_SLACK_NOTIFICATION_CHANNEL=#my-test-channel
```

---

## 2. Creating a new evaluation suite

Each eval suite lives in its own `kbn-evals-suite-<name>` package. The package contains a Playwright config, evaluation specs, and optionally custom fixtures.

To scaffold a new suite, you can use the [`evals-create-suite`](../../../../../.agents/skills/evals-create-suite/SKILL.md) skill (available to AI coding agents) or follow its templates manually. Register suites in [`evals.suites.json`](../../../../../.buildkite/pipelines/evals/evals.suites.json) for CI labeling and `node scripts/evals list`.

### Suite-owned secrets (`scoutHook`)

A suite whose Scout server needs secrets from the evals config can map them into env with a hook in its own package, rather than teaching the shared evals tooling about them. Point `scoutHook` in its `evals.suites.json` entry at a repo-relative bash script:

```json
{
  "id": "my-suite",
  "configPath": "x-pack/.../kbn-evals-suite-my-suite/playwright.config.ts",
  "serverConfigSet": "evals_my_suite",
  "scoutHook": "x-pack/.../kbn-evals-suite-my-suite/scout/scout_hook.sh",
  "vaultSecret": "my-suite"
}
```

The hook reads a config JSON on stdin and prints `{ "env"?: Record<string, string> }`. `node scripts/evals start`/`run` and `run_suite.sh` export that env to Scout and the Playwright run, so the suite's server config set can read it. Kibana also resolves `${VAR}` references in YAML config files from its environment, so a config set can pass a suite-owned YAML file with `--config` and keep secrets out of files and process arguments. Scout restarts when the hook output changes. See [the Nightshift investigations hook](../../../../solutions/observability/packages/kbn-evals-suite-nightshift-investigations/scout/scout_hook.sh) for an example.

Give the suite its own Vault secret with `vaultSecret`, so rotating its credentials never rewrites the general config other suites read. The hook then reads that secret instead of the general config:

| Where                        | Hook input                                                                                    |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| CI (`run_suite.sh`)          | `kv/ci-shared/kbn-evals/<vaultSecret>` in the ci-prod Vault                                   |
| `--profile dev-vault`        | `secret/kibana-issues/dev/kbn-evals/<vaultSecret>` in the dev Vault                           |
| `--profile <file profile>`   | `config.<profile>.json`, which holds the suite's blocks next to the general keys              |
| No `vaultSecret` (any place) | The general config (`--profile` config locally, `KBN_EVALS_CONFIG_B64` in CI)                 |

CI forwards the initial hook input as `KBN_EVALS_SCOUT_HOOK_CONFIG_B64`. The native `evals run`
command reuses it when no evaluations-kbn profile is selected, so both hook invocations see the same
suite secret without another Vault read. Explicit profiles retain their own configuration.

Manage the secret with the Vault scripts' `--suite` flag, which keeps the local copy in a gitignored `vault/config.json` next to the suite's `playwright.config.ts` (copy `vault/config.example.json` to start):

```bash
node scripts/vault/retrieve_secrets.js --vault ci-prod --suite my-suite
node scripts/vault/upload_secrets.js --vault ci-prod --suite my-suite
```

### Serverless suites (`scoutArch` / `scoutDomain`)

Suites run on a stateful/classic Scout cluster unless their `evals.suites.json` entry says otherwise:

```json
{
  "id": "my-suite",
  "serverConfigSet": "evals_my_suite",
  "scoutArch": "serverless",
  "scoutDomain": "observability_complete"
}
```

Scout then starts with that arch and domain, locally and in CI, so the config set needs a matching `serverless/observability_complete.serverless.config.ts` (start from the serverless `evals_tracing` config). Serverless Elasticsearch runs in Docker, and GCS snapshot restores work as on stateful.

To run a suite on a different arch or domain locally, pass `--scout-arch` / `--scout-domain` to `node scripts/evals start`, for example `--scout-arch stateful`. Switching restarts Scout.

### Playwright config

```ts
import { createPlaywrightEvalsConfig } from '@kbn/evals';

export default createPlaywrightEvalsConfig({ testDir: __dirname });
```

This auto-discovers connectors and creates one Playwright project per model so the same test file runs against each.

#### `workers` — parallelising spec files

By default Playwright runs all spec files in the suite serially (`workers: 1`). If your spec files are independent you can run several in parallel:

```ts
export default createPlaywrightEvalsConfig({
  testDir: __dirname,
  workers: 3, // run up to 3 spec files simultaneously
});
```

Allowed values are `1` (default), `2`, or `3`.

**Before raising `workers`, verify that every spec file in the suite is isolation-safe:**

hints:

1. **Do two specs write to the same named index / data stream / saved-object namespace?** If yes, their cleanup windows can overlap and corrupt each other's data.
2. **Do any tests assert hard-coded expected values that depend on the index being empty of other fixtures?** If yes, a concurrently seeding spec will invalidate those assertions.
3. **Is `beforeAll` cleanup scoped to this run's resources only?** Cleanup via document IDs returned from the current `beforeAll` is safe; `deleteByQuery` on a shared alias without a run-specific filter is not.

### Writing evaluation tests

```ts
import { evaluate } from '@kbn/evals';

evaluate('the model should answer truthfully', async ({ inferenceClient, executorClient }) => {
  const dataset = {
    name: 'my-dataset',
    description: 'my-description',
    examples: [{ input: { content: 'Hi' }, output: { content: 'Hey' } }],
  };

  await executorClient.runExperiment(
    {
      datasets: [dataset],
      task: async ({ input }) => {
        const result = await inferenceClient.output({
          id: 'foo',
          input: input.content as string,
        });
        return { content: result.content };
      },
    },
    [
      {
        name: 'equals',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async ({ output, expected }) => ({
          score: output?.content === expected?.content ? 1 : 0,
          metadata: { output: output?.content, expected: expected?.content },
        }),
      },
    ]
  );
});
```

`direction` sets the optimization goal for this evaluator's score:

| Value      | When to use                          |
| ---------- | ------------------------------------ |
| `maximize` | Higher is better (quality, accuracy) |
| `minimize` | Lower is better (latency)            |
| `neutral`  | No clear better direction            |

### Writing multi-turn evaluations

A multi-turn example is one or more conversations with the agent. `createConversationTask` runs them, so a suite doesn't write its own loop, and returns a transcript that the executor grades turn by turn.

```ts
import {
  agentBuilderTarget,
  createConversationTask,
  evaluate,
  withScope,
} from '@kbn/evals';

evaluate('remembers the earlier session', async ({ executorClient, agentBuilderClient, evaluators }) => {
  await executorClient.runExperiment(
    {
      datasets: [
        {
          name: 'memory: sessions then a question',
          description: 'Earlier sessions followed by a final question',
          examples: [
            {
              input: {
                conversations: [
                  { id: 'session-1', turns: [{ id: 's1-t1', message: 'My name is Ana and I work on checkout.' }] },
                  { id: 'question', turns: [{ id: 'q1', message: 'Who works on checkout?' }] },
                ],
              },
              output: {
                expected: 'Ana works on checkout.',
                rubrics: ['Uses the name the user gave in the earlier session'],
                turns: [{ id: 'q1', expected: 'Ana' }],
              },
            },
          ],
        },
      ],
      task: createConversationTask({
        target: agentBuilderTarget({ client: agentBuilderClient, agentId: 'elastic-ai-agent' }),
        hooks: {
          beforeExample: ({ runKey }) => loadSessions(runKey),
          afterExample: ({ runKey }) => cleanUp(runKey),
        },
      }),
    },
    [
      evaluators.criteria([]), // final turn, with the example's rubrics
      withScope(evaluators.criteria([]), 'turn'), // every turn: "criteria (per turn)"
      ...Object.values(evaluators.traceBasedEvaluators), // summed over every turn
    ]
  );
});
```

**Dataset.** Set `input.turns` for one conversation or `input.conversations` for several. Turn ids must be unique across the example, because scores, expected answers and seeding data are keyed by them. `input.turns[].reference_reply` is the reply shown as history in fixed-history mode, `input.seeding_data` (`history_ref`, `turns[]`) is passed to the hooks, `output.expected` is the answer for the example, `output.turns[]` holds per-turn answers, and `output.rubrics` are the criteria the criteria judge reads when it is given none.

**Targets.**

| Target                 | Use for                                                                                                                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agentBuilderTarget`   | An Agent Builder agent. Each turn runs through `converse/async` with its own execution id and is never sent twice: a dropped connection or an "already exists" rejection follows the original turn, and a turn past its deadline is aborted. |
| `modelConnectorTarget` | A model connector. Supports `mode: 'live'` (the agent's replies are the history) and `mode: 'fixed_history'` (each turn is answered against the reference replies, so per-turn expected answers stay valid).                             |
| `customTarget`         | Any other system, such as an external agent.                                                                                                                                                                                             |

**User policies.** `scripted()` (the default) sends the example's messages in order. `reactive(fn)` picks the next message from what the agent did; it never sees expected answers or reference replies, and must return stable turn ids. Confirmations are approved automatically (`prompts: { autoConfirm: false }` turns that off), and a question from the agent is answered with the next scripted message, which keeps its turn id.

**Hooks and deadlines.** `beforeExample`, `beforeConversation`, `beforeTurn` (with the turn's `seeding_data.turns` entry) and `afterExample` (always runs) receive the run key. `maxTurns`, `turnTimeoutMs` and `exampleTimeoutMs` bound a run. A failure in setup, the agent call or choosing the next message is recorded in the transcript with the turns that completed; evaluators still run and the failure is stored with the results.

**Scopes and score names.** Each evaluator grades at a scope:

| Scope          | Default for                                   | What it grades                                                                 |
| -------------- | --------------------------------------------- | ------------------------------------------------------------------------------ |
| `final_turn`   | Judges                                        | The last reply, with that turn's expected answer (or `output.expected`)        |
| `summed`       | Token, latency, tool-call and cost evaluators | Every turn, added up into one score                                            |
| `conversation` | Conversation evaluators such as coherence     | The whole transcript once, with `output.expected`                              |
| `turn`         | Opt in with `withScope`                       | Every turn (or `withScope(e, 'turn', { turns: ['q1'] })`), combined by average |

An evaluator at its default scope keeps its name. Changing the scope, combining by the lowest (`{ combine: 'min' }`) or choosing turns gives a derived name, such as `groundedness (per turn)`, `groundedness (per turn, lowest)` or `groundedness (turns q1, q3)`, so a changed run is never compared with a baseline graded differently. The scores index keeps one score per example, repetition and evaluator; per-turn values go to the turn-scores stream, and the transcript is stored once per example and repetition. Open an example in the evals UI to see its transcript and drill down from a combined score to its turns.

Kibana-run evaluators from `evaluatorClient.toEvaluators()` grade the whole transcript in one `_evaluate` call and apply the same rules on the server. Pass `defaultScope: 'summed'` for trace metrics such as `latency`.

**Isolating runs.** Every task and hook gets a run key (`execution_id`, `model`, `example_id`, `repetition`). Map it to your own index name or memory scope so concurrent runs, models and repetitions don't share state. A suite that can't isolate runs sets `concurrency: 1` on `runExperiment` and `workers: 1` in `createPlaywrightEvalsConfig`. Warm-up shared by several examples belongs in `evaluate.beforeAll`.

A run fails its coverage check when a multi-turn example produced no result or no score; examples whose transcript records a failure are reported instead.

### Tagging datasets

Datasets can declare `tags` and a `maturity` level, which the dataset list in Kibana filters on. Declaring them alongside the examples keeps them current on every run:

```ts
const dataset = {
  name: 'my-dataset',
  description: 'my-description',
  tags: ['agent-builder', 'esql'],
  maturity: 'golden', // 'raw' | 'cleaned' | 'golden'
  examples: [{ input: { content: 'Hi' }, output: { content: 'Hey' } }],
};
```

Tags are lowercased and deduplicated when stored, so `ESQL` and `esql` are the same tag. Each tag must start with a letter or number and may otherwise contain letters, numbers and `: . _ -`; a tag with a space or comma in it fails the upsert with a 400, so keep them slug-like (`team:obs-ai`, `esql`). Leaving either field out preserves what the dataset already has, so a suite that doesn't declare them will not wipe tags curated in the UI.

### Typing datasets

```ts
import type { Example } from '@kbn/evals';

type MyExample = Example<
  { question: string },
  { expectedAnswer: string },
  { tags?: string[] } | null
>;
```

Use `selectEvaluators<MyExample, MyTaskOutput>(...)` for typed evaluator callbacks.

### Available fixtures

| Fixture            | Description                                                                |
| ------------------ | -------------------------------------------------------------------------- |
| `inferenceClient`  | Bound to the connector declared by the active Playwright project.          |
| `executorClient`   | Runs experiments (in-Kibana executor by default).                          |
| `evalsClient`      | Client for evals plugin APIs (scores, datasets, experiment stats).         |
| `reportModelScore` | Displays results in terminal (overridable for custom reporting).           |
| `traceEsClient`    | ES client for querying OTel traces (defaults to Scout `esClient` cluster). |

### Available evaluators

Built-in evaluator factories you can use directly or as inspiration for custom evaluators:

- **LLM-as-a-judge** -- the most common evaluator type. Built-in judge evaluators include:
  - `Criteria` -- scores output against user-defined criteria (most commonly used)
  - `Correctness` -- checks factual accuracy against expected output
  - `Groundedness` -- verifies claims are supported by provided context
- **Trace-based** -- `createTraceBasedEvaluator` (token usage, latency, tool calls), `createSkillInvocationEvaluator` (checks agent skill reads)
- **IR (information retrieval)** -- `createIrEvaluators` (Precision@K, Recall@K, F1@K, HitRate@K, MRR@K, NDCG@K, MAP@K)
- **Code evaluators** -- any inline `{ name, kind: 'CODE', direction, evaluate }` object

You can use these as-is or build your own directly in the suite.

#### LLM-as-a-judge

Judge evaluators receive the judge connector automatically. Without `--judge`, the [default judge](#default-judge) is used; set `--judge` to pick another model.

```bash
node scripts/evals start --suite agent-builder --judge eis-claude-4-5-sonnet
```

#### Default judge

Without `--judge` / `EVAL_CONNECTOR_ID`, the judge comes from `evaluationConnectorId` in the profile config (`dev-vault`, or a `config.<profile>.json` synced from Vault). Profiles without it, such as `local`, still prompt (or fail without a TTY).

#### Selecting evaluators at runtime

Wrap evaluators with `selectEvaluators()` then control which run via environment variable:

```bash
SELECTED_EVALUATORS="Factuality,Relevance" node scripts/evals run --suite agent-builder
```

### Customizing report display

Override `reportModelScore` to create custom reports:

```ts
import { evaluate as base, type EvalsClient } from '@kbn/evals';

export const evaluate = base.extend({
  reportModelScore: async ({}, use) => {
    await use(async (evalsClient: EvalsClient, experimentId, log) => {
      const experimentStats = await evalsClient.getExperimentStats(experimentId);
      log.info(`Model: ${experimentStats.taskModel.id}`);
      // Custom formatting, file output, etc.
    });
  },
});
```

Score ingestion happens before custom reporting and is not affected by it.

---

## 3. Seeding datasets into your environment

Use [`@kbn/es-snapshot-loader`](../kbn-es-snapshot-loader/) to restore snapshots and replay data streams within your eval suite. See that package's README for full API docs.

- **`restoreSnapshot`** -- restore indices directly from a GCS/URL/FS snapshot
- **`replaySnapshot`** -- restore with timestamp transformation, making historical data streams appear fresh

Typical usage in a suite (from [`kbn-evals-suite-observability-ai`](../../../../solutions/observability/packages/kbn-evals-suite-observability-ai)):

```ts
import { createGcsRepository, replaySnapshot } from '@kbn/es-snapshot-loader';

const result = await replaySnapshot({
  esClient,
  log,
  repository: createGcsRepository({ bucket: 'my-bucket', basePath: 'my-path' }),
  snapshotName: 'my-snapshot',
  patterns: ['logs-*', 'metrics-*', 'traces-*'],
});
```

Set `GCS_CREDENTIALS` (full JSON service account string) before starting Scout so Elasticsearch can access GCS repositories.

To read a single file from GCS in the eval itself, such as judge reference material that is not a dataset of examples, use `readGcsObject('gs://<bucket>/<object>')`. It reads with the same `GCS_CREDENTIALS` service account (read-only scope) and returns the object as text; pin and validate what you read, as the Nightshift ORCA rubrics do (`orca/rubrics.ts` in `kbn-evals-suite-nightshift-investigations`).

### Dataplex (optional)

Register snapshot datasets in Dataplex for discoverability. Aspects YAML files live in `snapshots/dataplex/<team>/`.

```bash
node scripts/evals dataplex sync            # Create/update entries from YAML
node scripts/evals dataplex sync --dry-run   # Preview changes
```

---

## 4. Developer details

### Connector definitions and inference endpoints

Model definitions come from two sources:

1. `KIBANA_TESTING_INFERENCE_ENDPOINTS` — **inference endpoint definitions** (base64-encoded or raw JSON, set by CI or exported by `node scripts/evals init`).
2. `KIBANA_TESTING_AI_CONNECTORS` or, locally, `xpack.actions.preconfigured` in `config/kibana.dev.yml` — **stack connector definitions** (Actions saved objects, e.g. the workflow suites' mock Slack/email connectors).

`KIBANA_TESTING_INFERENCE_ENDPOINTS` example (decoded):

```json
{
  "eis-anthropic-claude-sonnet-4-6": {
    "name": "EIS anthropic-claude-sonnet-4-6",
    "inferenceId": ".anthropic-claude-sonnet-4-6-chat_completion",
    "provider": "elastic",
    "taskType": "chat_completion",
    "providerConfig": { "model_id": "anthropic-claude-sonnet-4-6" }
  },
  "llm-gateway-gemini-3-7-flash": {
    "name": "LLM Gateway gemini-3.7-flash",
    "inferenceId": "llm-gateway-gemini-3-7-flash",
    "provider": "openai",
    "taskType": "chat_completion",
    "providerConfig": {
      "model_id": "gemini-3.7-flash",
      "url": "https://llm.idea.elastichosting.ai/v1/chat/completions"
    },
    "secrets": { "providerSecrets": { "api_key": "<gateway token>" } }
  }
}
```

#### Migrating `.gen-ai` definitions

**deprecated `.gen-ai` stack connector**, `.gen-ai` definitions are no longer recognized as LLM definitions.

Preferred replacement: an inference endpoint definition in `KIBANA_TESTING_INFERENCE_ENDPOINTS` (see the `llm-gateway-gemini-3-7-flash` entry above). If you would rather keep the model in `kibana.dev.yml`, use a preconfigured `.inference` stack connector, Kibana creates the underlying endpoint at startup and evals reuses the preconfigured connector:

```yaml
# Before
xpack.actions.preconfigured:
  my-haiku:
    name: My Haiku
    actionTypeId: .gen-ai
    config:
      apiUrl: https://llm.idea.elastichosting.ai/v1/chat/completions
      defaultModel: gemini-3.7-flash
    secrets:
      apiKey: '<api key>'

# After
xpack.actions.preconfigured:
  llm-gateway-gemini-3-7-flash:
    name: LLM Gateway gemini-3.7-flash
    actionTypeId: .inference
    config:
      provider: openai
      taskType: chat_completion
      inferenceId: llm-gateway-gemini-3-7-flash
      providerConfig:
        model_id: gemini-3.7-flash
        url: https://llm.idea.elastichosting.ai/v1/chat/completions
    secrets:
      providerSecrets:
        api_key: '<gateway token>'
```

### Automated label sync

`models:*` and `models:judge:*` labels are synced automatically:

- **Weekly** -- the weekly LLM evals pipeline includes a label sync step
- **On demand** -- add `ci:sync-model-labels` label to any PR

Stale labels are renamed to `deprecated:models:*` (kept for historical record).

The LLM Gateway labels (`models:llm-gateway/*` and `models:judge:llm-gateway/*`) only sync from the weekly pipeline. Listing gateway models needs a token, and the identity provider only gives one to the `kibana-evals` pipelines, not to `kibana-pull-request`. In a sync started with `ci:sync-model-labels` the token request is rejected and the log shows the error. The sync then updates the EIS labels only and does not rename stale labels, so existing gateway labels are kept.

### CI ops

Update all model + judge labels:

```bash
./scripts/create_models_labels.sh --repo elastic/kibana --update-all-labels
./scripts/create_models_labels.sh --repo elastic/kibana --update-all-labels --prune  # also deprecate stale
```

Update Vault config:

| `--vault` | Path                                        | Read by                 |
| --------- | ------------------------------------------- | ----------------------- |
| `ci-prod` | `kv/ci-shared/kbn-evals/golden` (KV v2)     | CI (`setup_job_env.sh`) |
| `dev`     | `secret/kibana-issues/dev/kbn-evals/golden` | `--profile dev-vault`   |

Log in to the matching Vault first; the scripts print the login command if your token is missing or expired. `--vault ci-prod` ignores `VAULT_ADDR`; set `KBN_EVALS_CI_PROD_VAULT_ADDR` to override its address.

`llmGateway.models` lists the LLM Gateway model ids evals support. To run a new gateway model, add its id here first and upload the config. A requested model that is not in the list is skipped with a warning.

```bash
# Sync scripts/vault/config.json from Vault, edit it, then upload it:
node scripts/vault/retrieve_secrets.js --vault ci-prod
node scripts/vault/upload_secrets.js --vault ci-prod

# Or print the vault command instead of running it. The command holds the whole config inline,
# so running it puts the secret in your shell history; prefer upload_secrets.js.
node scripts/vault/get_command.js --vault ci-prod
```

Upload writes the whole secret, so always retrieve first. The ci-prod path is KV v2 and keeps previous versions (numbered up by one per upload). To undo a bad upload, retrieve an earlier version and upload it again (add `--suite <id>` to both for a suite's secret). Retrieve validates the config and fails before touching `config.json` if the version can't be read:

```bash
node scripts/vault/retrieve_secrets.js --vault ci-prod --version <n>
node scripts/vault/upload_secrets.js --vault ci-prod
```

### CI telemetry

EIS inference requests are tagged with `X-Elastic-Product-Use-Case: kbn_evals`. Override via `KBN_EVALS_TELEMETRY_PLUGIN_ID`.

### Golden cluster privileges

A single API key covers all golden cluster operations (scores, traces, datasets). Create via Kibana Dev Tools using the privilege payload exported from [`@kbn/evals-common`](../kbn-evals-common/golden_cluster_privileges.ts).

Grants:

- Write/read `.evaluation-scores*` (results)
- Write/read `traces-*` (OTLP traces)
- Read evidence events from `logs-*`, restricted by document-level security
- Write/read/delete `.evaluation-dataset*` (managed datasets)
- Kibana `evals` feature privilege (`all`)

The log-event allowlist is embedded in the API key. Regenerate existing keys when support for a new log-backed instrumentation profile or event name is added.

With `--profile dev-vault`, these keys are read from Vault automatically.

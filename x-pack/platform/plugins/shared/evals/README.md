# Evals plugin

The **Evals plugin** provides an in-Kibana UI for browsing LLM evaluation experiment results, per-evaluator statistics, and OpenTelemetry traces produced by the `@kbn/evals` evaluation framework.

## Architecture

The evaluation system spans three packages:

- `@kbn/evals-common` — shared schemas (OpenAPI-generated Zod types), constants, and Elasticsearch query builders. Used by both the plugin server routes and the CLI tooling in `@kbn/evals`.
- `@kbn/evals` — dev-only CLI tooling for running offline evaluation suites against LLM-based workflows. Ingests evaluation score documents via the Kibana API and emits traces via OpenTelemetry.
- `@kbn/evals-runner` — server-safe runtime primitives shared between the plugin server and workflow steps (bounded-concurrency helpers, score-document builders, and the runner types). Unlike `@kbn/evals`, it is **not** dev-only, so it can be imported from production server code.
- `evals` plugin (this package) — Kibana server routes for experiment browsing, score ingestion, dataset management, tracing, and remote config; custom Kibana Workflows steps for running experiments on the server; plus a React UI.

```
┌──────────────────────────────────────────────────────────────┐
│  @kbn/evals  (CLI / dev-only)                                │
│  - runs evaluation suites                                    │
│  - ingests scores via POST /internal/evals/scores            │
│  - emits traces via OTLP                                     │
└──────────────────┬───────────────────────────────────────────┘
                   │ imports shared query builders & types
                   ▼
┌──────────────────────────────────────────────────────────────┐
│  @kbn/evals-common                                           │
│  - OpenAPI schemas (Zod)                                     │
│  - ES query builders                                         │
│  - constants (URLs, index patterns, API versions)            │
└──────────────────┬───────────────────────────────────────────┘
                   │ imports shared query builders & types
                   ▼
┌──────────────────────────────────────────────────────────────┐
│  evals plugin  (this package)                                │
│  - server: internal API routes for experiments, datasets,    │
│    scores, traces, tracing, and remotes                      │
│  - public: React UI (Experiments, Datasets, Tracing,         │
│    Remotes tabs)                                             │
│  - uses @kbn/llm-trace-waterfall for trace visualization     │
└──────────────────────────────────────────────────────────────┘
```

## Enabling the plugin

The plugin is **disabled by default**. To enable it locally, add the following to your `kibana.dev.yml`:

```yaml
# Enable the evals plugin, with the full evals product (UI, API and workflow steps)
xpack.evals.enabled: true
xpack.evals.mode: full

# Required: enable experimental agent-builder features
uiSettings:
  overrides:
    agentBuilder:experimentalFeatures: true

# Disable APM (conflicts with OTel tracing)
elastic.apm.active: false
elastic.apm.contextPropagationOnly: false

# Enable tracing so evaluation traces are collected
telemetry.enabled: true
telemetry.tracing.enabled: true
telemetry.tracing.sample_rate: 1
telemetry.tracing.exporters:
  - http:
      url: 'http://localhost:4318/v1/traces'
```

Then start the EDOT collector in a separate terminal:

```bash
node scripts/edot_collector
```

### Modes

`xpack.evals.enabled` decides whether Kibana loads the plugin at all. `xpack.evals.mode` decides how much of it loads:

| Mode | Loads |
| --- | --- |
| `runtime` (default) | Only what other plugins need to run evaluators in-process. No HTTP routes, `evals` feature or privileges, data streams, app, management section, or `ai.evals.*` workflow steps. |
| `full` | Also everything runtime mode leaves out: the evals UI and API that the `@kbn/evals` CLI, in-tool experiments, and the Agent Builder evals skills use. |

Runtime mode is for deployments that run evaluators in the background without exposing evals to users. Anything that uses the evals UI or API, including local development, Scout and FTR configs, and the golden cluster, sets `xpack.evals.mode: full` explicitly. Against a runtime-mode Kibana, the `@kbn/evals` CLI reports that the evals API is not available.

### Prerequisite data

The plugin reads from the following indices:

| Index pattern                  | Source                | Contents                   |
| ------------------------------ | --------------------- | -------------------------- |
| `.evaluation-scores`           | Score ingestion API   | Evaluation score documents |
| `.evaluation-datasets`         | Datasets API          | Dataset metadata           |
| `.evaluation-dataset-examples` | Datasets API          | Dataset examples           |
| `.evaluation-evaluators`       | Evaluators API        | User-defined evaluators    |
| `traces-*`                     | OTLP / EDOT collector | OpenTelemetry trace spans  |
| `logs-*`                       | OTLP / EDOT collector | OpenTelemetry log events   |

Run evaluation suites via the `@kbn/evals` CLI to populate the scores and traces indices. See the [`@kbn/evals` README](../../packages/shared/kbn-evals/README.md) for details.

## Score ingestion

The `@kbn/evals` CLI sends scores via `POST /internal/evals/scores` rather than writing directly to Elasticsearch. The plugin validates the payload and persists documents to the `.evaluation-scores` data stream.

By default each write waits for the next index refresh (`refresh=wait_for`), so its scores are searchable as soon as the request returns. The CLI sends `refresh=false` instead and calls `POST /internal/evals/scores/_refresh` once each experiment ends. A Kibana without that route ignores `refresh=false` and waits on every write, so a remote Kibana only gets the faster writes once it runs a build that has the route.

For a shared "golden cluster", set `EVAL_KBN_URL` (and optionally `EVAL_KBN_API_KEY`) to route score ingestion and dataset operations to a remote Kibana instance.

## Workflow-based experiment execution

In addition to the dev-only `@kbn/evals` CLI (which runs suites in CI), the plugin can run **experiments on the server** — from the "New experiment" UI, from Agent Builder, or from version-controlled workflow YAML. This is additive and does not change how evals run in CI.

An **experiment** evaluates one task model against one or more datasets. Running the same configuration against several models produces multiple experiments you can compare.

> Running experiments requires an **Enterprise** license (it runs on [Kibana Workflows](../../../../x-pack/platform/plugins/shared/workflows_management)). When Workflows is unavailable, experiment execution is disabled; the rest of the plugin (browsing, ingestion, datasets, tracing) is unaffected.

### Running experiments

#### From the UI

The **New experiment** button on the Experiments tab opens a form: choose one or more models to evaluate, what to evaluate (the task target), datasets, evaluators, and run options (repetitions, concurrency). Choosing two or more models produces one comparable experiment per model, and runs across many datasets are split up and run in parallel.

"Run now" launches the run and opens the experiment detail page, which shows live progress and lets you cancel. "Save as workflow" instead persists a reusable workflow you can re-run later.

#### From Agent Builder

An `eval-experiment-authoring` skill lets you do the same thing from an Agent Builder chat: discover datasets, evaluators, task targets, and connectors, preview the experiment, then run it or save it as a workflow. It is available only when `xpack.evals.enabled` is set and `xpack.evals.mode` is `full`.

#### From YAML

You can also version-control an experiment as a workflow file and (re-)run it through Workflows Management — no UI required. A minimal single-model experiment:

```yaml
version: '1'
name: Evaluate my-model
description: Saved evaluation experiment
enabled: true
tags:
  - evals
  - evals-experiment
settings:
  timeout: 24h
triggers:
  - type: manual
steps:
  - name: start
    type: ai.evals.startExperiment
    with:
      task_model:
        id: my-model-connector-id
  - name: evaluate
    type: ai.evals.evaluateDataset
    with:
      experiment_id: '{{ steps.start.output.experiment_id }}'
      execution_id: '{{ steps.start.output.execution_id }}'
      connector_id: my-model-connector-id
      dataset_ids:
        - my-dataset-id
      evaluators:
        - name: correctness
          connector_id: my-judge-connector-id # required for LLM evaluators
      repetitions: 1
      concurrency: 5
```

The full set of `ai.evals.*` steps:

| Step                           | Purpose                                                        |
| ------------------------------ | -------------------------------------------------------------- |
| `ai.evals.startExperiment`     | Create the experiment/execution ids that group a run's scores. |
| `ai.evals.resolveDataset`      | Load datasets and their examples.                              |
| `ai.evals.executeTask`         | Run the thing being evaluated against one example.             |
| `ai.evals.evaluateTrace`       | Grade one trace with one or more evaluators.                   |
| `ai.evals.ingestScores`        | Persist evaluator scores for one example.                      |
| `ai.evals.persistOnlineScores` | Persist an online evaluation's scores for one trace.           |
| `ai.evals.evaluateExample`     | Execute, evaluate, and ingest scores for a single example.     |
| `ai.evals.evaluateDataset`     | Resolve datasets and evaluate every example (the main step).   |
| `ai.evals.compareExperiments`  | Statistically compare two or more experiments.                 |

The Workflows YAML editor autocompletes and validates these steps and their inputs as you author.

### What you can evaluate

Each experiment runs one **task target** — the thing being evaluated for each example. Two are built in:

| Task target                | Runs                                 |
| -------------------------- | ------------------------------------ |
| Direct inference (default) | A direct model call.                 |
| Agent Builder agent        | An Agent Builder agent conversation. |

Other plugins can contribute their own production feature as an additional target, so the real feature — not a reimplementation — is what gets evaluated.

## Registering evaluators from a plugin

A plugin can ship its own evaluators through `registerEvaluator()` on the evals setup contract, so they live and version with the feature they grade.

```ts
evals.registerEvaluator({
  name: 'nightshift_rca_quality',
  version: '1.0.0',
  kind: 'llm',
  description: 'Grades a root cause analysis',
  direction: 'maximize',
  evaluate: async ({ round, inferenceClient }) => ({ scores: [/* ... */] }),
});
```

- A registered evaluator is treated like the ones Kibana ships: it is listed and resolved as `built_in` in every space, and its name is reserved, so a user-defined evaluator can't be created under it or shadow it.
- Names follow the same rules as user-defined ones, and versions must be semver. Registering several versions of one name is allowed; the latest is used unless a version is pinned.
- Registration throws for a name Kibana ships, a name and version already registered, or a call made after setup.
- Prefix names with the owning plugin, for example `nightshift_`. The registry can't tell which plugin registered a name, so two plugins could otherwise claim the same one. And when a registered name matches a user-defined evaluator already stored in a space, that stored evaluator is hidden and can no longer be updated or deleted, as happens for names Kibana ships.

## API routes

All routes are internal (`elastic-api-version: 1`). Read routes require the `read_evals` privilege; write routes require `manage_evals`.

- **Experiments** — list, detail, scores, and statistical comparison of two experiments. Dataset-level examples are returned as one unpaginated group with eager score and evaluator details but without complete inputs or outputs. Input/output previews are bounded to 2,048 characters, and complete input and output are retrieved for one example repetition on demand.
- **Experiment execution (Workflows)** — launch a run, save it as a reusable workflow, preview the generated YAML, list run templates, and poll or cancel a run. Requires an Enterprise license; otherwise returns `501`.
- **Datasets** — full CRUD for datasets and their examples, plus a bulk upsert endpoint. The listing accepts `tags` and `maturity` filters and returns facet counts for both (see [Dataset tags and maturity](#dataset-tags-and-maturity)). Supports remote forwarding to a configured golden-cluster Kibana.
- **Evaluators** — `/internal/evals/evaluators` lists every evaluator available in the space and creates, reads, updates, or deletes user-defined ones. Built-in names cannot be created, updated, or deleted, and cannot be used for a draft; each returns `409`. Four action routes operate on traces, and they do not all sit under the same path segment:

  | Route                                             | Purpose                                                              |
  | ------------------------------------------------- | -------------------------------------------------------------------- |
  | `/internal/evals/_evaluate`                       | Grade a trace with one or more saved evaluators                       |
  | `/internal/evals/evaluators/_test`                | Run an unsaved draft definition against a trace, before it exists     |
  | `/internal/evals/evaluators/_validate`            | Report whether a trace carries the evidence each evaluator declares   |
  | `/internal/evals/traces/_resolve_instrumentation` | Probe which instrumentation profiles a trace matches                  |

  Besides the `correctness` and `groundedness` judges, Kibana ships code evaluators that read metrics from the trace: `latency`, `input_tokens`, `output_tokens`, `tool_calls` and `estimated_cost_usd`. `estimated_cost_usd` shares its query and pricing with the `@kbn/evals` cost evaluator, pricing at Elastic Inference Service list prices from the live catalog at `cloud.elastic.co`, refreshed daily, or the bundled snapshot when the catalog can't be read. Rather than report an understated cost, it returns `unavailable`, with the reason in its explanation, when it can't price every model in the trace, when the trace didn't finish indexing in time, or when the trace has no token usage it can read. Partial query results return an `error`.

- **Scores** — bulk ingestion of evaluation score documents
- **Examples** — per-example score history across experiments
- **Traces** — span retrieval for a given trace ID
- **Tracing** — project-level aggregations (error rate, latency, token usage) and per-project trace listing with search
- **Remotes** — manage remote Kibana configurations for dataset forwarding

For full request/response schemas, see the OpenAPI definitions in [`@kbn/evals-common/impl/schemas/`](../../packages/shared/kbn-evals-common/impl/schemas/).

### Evaluating in-process

Server plugins can grade a trace without HTTP through `evaluate()` on the evals start contract. It runs the same evaluator execution as `_evaluate` and takes the same `subject` and `evaluators`, held to the same bounds.

```ts
const results = await evals.evaluate?.({
  request,
  subject: { traces: [{ trace_id: traceId }] },
  evaluators: [{ name: 'groundedness', connector_id: judgeConnectorId }],
});
```

- Evaluators are resolved in `spaceId` when given, otherwise in the request's space.
- `interactionId`, when given, is sent as the `X-Elastic-Inference-Interaction-Id` header on every judge model call, so the caller can attribute judge spend to the run it scored.
- Traces are read as the request's current user, and judges call their connector on behalf of the request. Whenever a trace is read, that identity needs read access to `traces-*` and `logs-*`. For a workflow step, it is the identity behind the step's fake request.
- Invalid input, an unknown evaluator, a trace that is not ready, or missing privileges to read the trace throws `EvaluationExecutionError`. A failing evaluator does not throw; it is returned as an `error` result next to the others.
- A caller with read access to only some of the matching indices gets no privilege error, because Elasticsearch narrows wildcard searches to the indices it can read. Its trace can then look not ready instead (see [Reading normalized trace evidence](#reading-normalized-trace-evidence)).

A caller that already holds the round can pass it as `evidence` instead of `subject`. Nothing is polled or read from traces, so this works whether or not content capture is on, and as soon as the round is complete.

```ts
const results = await evals.evaluate?.({
  request,
  evidence: {
    round: {
      input: { message: userQuery },
      steps: toolCalls.map(({ id, toolId, params, result }) => ({
        tool_call_id: id,
        tool_id: toolId,
        arguments: params,
        result,
      })),
      response: { message: finalResponse },
    },
    reference_data: { expected: groundTruth },
  },
  evaluators: [{ name: 'correctness', connector_id: judgeConnectorId }],
});
```

- The round uses the same normalized shape evaluators read from a trace (see [Reading normalized trace evidence](#reading-normalized-trace-evidence)), with up to 200 tool calls. Every evaluator receives it, including the built-in and user-defined judges.
- `reference_data` (optional) carries everything else the selected evaluators read: ground truth, or other inputs such as a transcript or a decision tree. An evaluator that declares a `referenceDataSchema` receives only what its schema accepts, and a mismatch is refused before any evaluator runs. Content isn't length-capped, so a judge is responsible for keeping its prompt within its model's context window.
- Evaluators that read the trace itself, such as `latency`, `input_tokens`, `output_tokens`, `tool_calls` and `estimated_cost_usd`, return an `error` result for evidence, without failing the others.
- Passing both `subject` and `evidence` throws `EvaluationExecutionError`.

## Dataset tags and maturity

Datasets carry two optional keyword fields for organization.

- **`tags`** - up to 20 labels of at most 64 characters matching `^[a-zA-Z0-9][a-zA-Z0-9:._-]*$`; anything else is a 400. Stored lowercased and deduplicated, so `ESQL` and `esql` are one tag. Filtering by several tags matches datasets carrying _all_ of them.
- **`maturity`** — `raw`, `cleaned`, or `golden`. Filtering by several levels matches _any_ of them.

Writes are patch-like: a field omitted from a create, update, or upsert keeps its current value, so a suite can upsert examples without wiping tags curated in the UI. Send `tags: []` or `maturity: null` to clear.

The listing also returns `facets` — the distinct tags and maturity levels with dataset counts. They follow the search term but ignore the active tag and maturity filters, so filter options stay stable as they are toggled.

Concurrent writes are guarded with optimistic concurrency, so a suite adding examples cannot roll back tags saved from the UI while it was running. If many writers contend for the same dataset and the retries run out, a write that only refreshes `examples_count` is skipped and logged (the count catches up on the next change), while a metadata change that could not be applied fails the request rather than disappearing.

## Instrumentation profiles

Evaluator routes reconstruct a normalized evidence round (`input.message`, `response.message`, `steps`) from a trace using an **instrumentation profile**. Pass `subject.instrumentation.profile` on `_validate` / `_evaluate` / `_test`; when omitted, **`elastic-inference`** is used. User-defined judges receive the same normalized round as built-in LLM evaluators, so a judge prompt describes what to assess rather than how to query a trace.

`_evaluate` and `_test` wait for a trace to finish exporting before grading it, so an in-flight response is not scored as if it were final. `_validate` deliberately does not wait: it reports the evidence present now, because "not indexed yet" is a useful answer when you are diagnosing instrumentation.

| Profile                       | `user_query`                                                | `agent_response`                                             | `tool_calls`                                |
| ----------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------- |
| `elastic-inference` (default) | LLM spans, `gen_ai.input.messages` (`genai_messages`)       | LLM spans, `gen_ai.output.messages` (`genai_messages`)       | TOOL spans via Elastic inference span kind  |
| `otel-genai-attributes`       | Trace attributes `gen_ai.input.messages` (`genai_messages`) | Trace attributes `gen_ai.output.messages` (`genai_messages`) | `execute_tool` spans                        |
| `openllmetry-langchain`       | Trace attributes `gen_ai.input.messages` (`genai_messages`) | Trace attributes `gen_ai.output.messages` (`genai_messages`) | `execute_tool` spans (`langchain_envelope`) |
| `otel-genai-events`           | Log event `gen_ai.user.message` (string)                    | Log event `gen_ai.choice` (string)                           | `execute_tool` spans                        |
| `claude-code`                 | Log event `user_prompt` (string)                            | Log event `api_response_body` (`anthropic_message`)          | `claude_code.tool` spans (`prefixed_json`)  |

`openllmetry-langchain` reads LangChain, LangGraph and deepagents traces from OpenLLMetry's `LangchainInstrumentor`. It matches only spans with `scope.name: opentelemetry.instrumentation.langchain`, and `langchain_envelope` unwraps the tool arguments (`inputs`), the `ToolMessage` content and the `tool_call_id` from LangChain's callback envelopes. Auto-detect tries it before `otel-genai-attributes`, so these traces resolve to clean steps; GenAI traces with any other `scope.name` still resolve to `otel-genai-attributes`. If `_validate` reports missing evidence, unset `TRACELOOP_TRACE_CONTENT` or set it to `true`.

Profile definitions live in [`server/evaluators/evidence/profiles.ts`](server/evaluators/evidence/profiles.ts).

### Reading normalized trace evidence

`GET /internal/evals/traces/{traceId}/evidence` returns the normalized single-turn evidence used by evaluators. Omit `profile` to auto-detect the instrumentation or pass one explicitly.

`wait` defaults to `none` for an immediate read. `stable` waits for non-empty evidence to remain unchanged for five seconds. `complete` also requires a response and root span; log-backed profiles normally take at least 7.5 seconds. Waits can run for about 28 seconds, including for a valid but missing trace ID, and return available evidence as `best_effort` on expiry.

`_evaluate` uses the same whole-round `complete` readiness check.

The endpoint requires `read_evals` and current-user read access to `traces-*` and `logs-*`. Explicit authorization failures return `403`; wildcard searches silently narrowed to authorized indices can still appear as `404`. Exhausted transient Elasticsearch failures return `503`. The endpoint returns full message and tool content, does not persist it, and supports one turn only.

## UI pages

The plugin UI is organized into five navigation tabs:

- **Experiments** — paginated listing of evaluation experiments, detail view with per-evaluator stats, and a comparison view that runs a paired hypothesis test per evaluator (McNemar for pass/fail scores, Wilcoxon signed-rank or paired t-test otherwise). The **New experiment** flow launches or saves workflow-based runs and streams live progress on the detail page (see [Workflow-based experiment execution](#workflow-based-experiment-execution)).
- **Datasets** — manage evaluation datasets and examples (CRUD, JSON editor), tag and set the maturity of a dataset, and filter the listing by tag or maturity
- **Evaluators** — a catalog of every evaluator in the space, searchable and filterable by kind (LLM judge or code) and origin (built-in or user-defined), showing each one's version and required inputs. Selecting a name opens a read-only view of the stored definition, including the versions saved before it. Built-ins are read-only; user-defined judges can be created, edited, and deleted here by users holding `manage_evals`. The editor collects the judge's prompts, the trace evidence it needs, and its output scores, and can run the draft against a real trace ID before saving — the connector chosen for that test is not stored on the definition.

#### Comparing experiments

A comparison runs one paired test per evaluator, and each example counts once: its repetitions are combined first, so N is the number of examples. Repetitions of one example share the same input, so they are not independent evidence.

`repetition_policy` sets how the repetitions are combined. The page takes it from its URL, which the CLI report link sets for `median`. The `ai.evals.compareExperiments` workflow step always uses the default.

- `mean` (default): the average of the example's valid scores.
- `median`: the median. Only for scores in [0, 1]. Other slices are left out and listed in `pairing.rejectedSlices`, and the request fails with 400 when none is left.

Under `mean`, pass/fail and whole-number scores become decimals when an example's repetitions disagree, so those rows get Wilcoxon signed-rank or the paired t-test instead of McNemar. With 5 or fewer examples, Wilcoxon cannot reach p < 0.05.

Each row also shows, per experiment, how many repetitions were used and how many had a null score, and the stability: the mean standard deviation of each paired example's repetitions, null when no example has two. A row is flagged (`repetitionWarning`, `N*` in the reports) when an example has a different number of valid repetitions in the two experiments, or a null score.

Compare selected picks the baseline for you: the run on `main`, or else the older run. To flip them, use Swap on the Compare page.

#### Score direction

Each score a user-defined judge declares carries its own `direction`, so one judge can maximize groundedness while minimizing a hallucination rate:

| Direction | Editor label | Comparisons read it as |
| --- | --- | --- |
| `maximize` | Higher is better | An increase is an improvement |
| `minimize` | Lower is better | A decrease is an improvement |
| `neutral` | Neutral | Informational; never an improvement or a regression |

Direction covers both numeric scores and the values assigned to categorical labels. A score that omits it is `maximize`, which is how every score was read before scores could declare one, so existing versions behave exactly as before. A numeric score's direction is also stated to the judge, so a lower-is-better score is not reported on an inverted scale.

`_evaluate` and `_test` return the direction on each score, and every score document is stamped with it. Experiment comparison reads it per score, so improvements and regressions are colored correctly even when one evaluator's scores point different ways. The evaluator-level `direction` remains the fallback for scores that do not set one, which is how built-in evaluators and older score documents are read. For a user-defined judge it is the direction its scores share, or `maximize` when they point different ways.

#### Evaluator versions

Every saved change writes a new immutable version; saving without changing anything writes nothing. An update may send `base_version`, the version the edit started from; if the evaluator has moved on since, the update is refused with `409` instead of being written over the newer version. The editor always sends it, so two people editing the same evaluator cannot silently undo each other's changes. An update without it is layered onto whatever the latest version is. The semver level is **derived from the edit rather than chosen by the author**, because a judge offers no way to verify a claim that a change was safe — a one-word rubric change can move every score.

| Level | What changed | Effect on past scores |
| --- | --- | --- |
| `patch` | Only the catalog description, which the judge never sees | Still comparable |
| `minor` | The judge's instructions: prompts, or the criteria attached to a score | Scores may shift, but still line up |
| `major` | The scores themselves (added, removed, renamed, retyped, relabelled, or given a different direction) or the required evidence and reference data keys | Earlier runs no longer line up |

A major is therefore a mechanical statement that results before and after cannot be compared, not an opinion about how large the edit was. Changing a score's direction is a major because the same movement would read the opposite way: when two experiments straddle the change, comparison uses the target experiment's direction for both sides. Re-saving a version that predates per-score direction, with every score left at Higher is better, is not a change and writes no version.

Order matters in one place only. Evidence and reference data keys are sets of requirements, so their order is normalized and reordering them alone writes no version at all. Score order is part of the definition a reader sees and the order the judge is asked for them, so reordering scores is a `minor` — the set of scores is unchanged, which is why it is not a `major`.
- **Tracing** — browse tracing projects with metrics, drill into individual traces with a waterfall view
- **Remotes** — configure remote Kibana instances for cross-cluster dataset management

The trace waterfall UI lives in the standalone `@kbn/llm-trace-waterfall` package. The evals plugin uses it for trace visualization but does not re-export it — other plugins can depend on `@kbn/llm-trace-waterfall` directly.

## Development

### Running tests

```bash
# Plugin unit tests
pnpm test:jest --config=x-pack/platform/plugins/shared/evals/jest.config.js

# Shared query builders tests
pnpm test:jest --config=x-pack/platform/packages/shared/kbn-evals-common/jest.config.js
```

### Regenerating OpenAPI schemas

The Zod types in `@kbn/evals-common` are generated from OpenAPI `.schema.yaml` files:

```bash
cd x-pack/platform/packages/shared/kbn-evals-common
pnpm openapi:generate
```

After regenerating, you may need to fix unused imports added by the generator:

```bash
node scripts/lint --fix x-pack/platform/packages/shared/kbn-evals-common/impl/schemas
node scripts/oxfmt x-pack/platform/packages/shared/kbn-evals-common/impl/schemas
```

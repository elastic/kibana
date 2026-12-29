# Rule Executor

> **Prerequisite:** Read the [server-level README](../../README.md) first for the plugin-wide architecture and terminology.

The rule executor is the hot path for alerting v2. It runs one rule on its Task Manager schedule, executes ES|QL, converts rows into rule events, enriches alert rules with episode state, and persists the final append-only documents into `.rule-events`.

See also: [Director](../director/README.md) and [Dispatcher](../dispatcher/README.md).

## What the rule executor owns

- Running one rule execution from start to finish
- Building the ES|QL request from rule configuration
- Streaming result rows through the execution pipeline
- Materializing breach / recovery rule events
- Invoking the director for alert rules
- Writing rule events to `.rule-events`

## What the rule executor does not own

- Notification matching or dispatch
- Policy throttling / suppression
- Long-lived alert action history

Those responsibilities belong to the dispatcher.

## Signal vs alert rules

Rules declare a `kind` of `signal` or `alert`.

- `signal` rules are observation-only. They produce rule events but skip episode lifecycle and dispatcher processing.
- `alert` rules participate in recovery semantics, episode lifecycle enrichment, and downstream notification dispatch.

That split is the most important branch in the executor.

## Architecture

The executor combines three mechanisms:

- **steps** for domain work
- **middleware** for global cross-cutting concerns
- **decorators** for step-specific wrapping when needed

```text
Task Manager
   |
   v
RuleExecutorTaskRunner
   |
   v
RuleExecutionPipeline
   |
   +--> middleware chain wraps each step
   |
   +--> WaitForResourcesStep
   +--> FetchRuleStep
   +--> ValidateRuleStep
   +--> FetchActiveGroupsStep
   +--> ExecuteRuleQueryStep
   +--> CreateAlertEventsStep
   +--> ClassifyAbsentGroupsStep
   +--> DirectorStep
   +--> SuppressRedundantNoDataEventsStep
   +--> StoreAlertEventsStep
   +--> PublishAlertStatusChangesStep
```

## The most important design detail: streaming

The executor pipeline is streaming. `ExecuteRuleQueryStep` may emit multiple result batches, and downstream steps see each batch as it flows through the pipeline.

That means:

- later steps must tolerate multiple `continue` emissions for one logical execution
- `esqlRowBatch` and `alertEventsBatch` are per-batch, not global full-run accumulators
- a step must not assume it will be called exactly once per rule run

If you are adding a new step after `ExecuteRuleQueryStep`, design it with batch semantics in mind.

Streaming makes _presence_ classification (a group breached) safe to do per batch, but it makes _absence_ classification (a group did **not** breach anywhere this run) unsafe per batch: a group missing from the current batch may still breach in a later one. Recovery and no-data are absence-based, so they cannot be decided until the whole breach set is known. `ClassifyAbsentGroupsStep` handles this by forwarding every breach batch unchanged while accumulating the full-run breach set, then emitting a single classification batch after the upstream stream drains (the same emit-on-drain pattern as `withAtLeastOne` in `stream_utils.ts`).

## How one execution works

Each run starts with Task Manager task params:

- `ruleId`
- `spaceId`
- schedule metadata

`RuleExecutorTaskRunner` turns that into `RuleExecutionInput` with:

- `ruleId`
- `spaceId`
- `scheduledAt`
- `executionContext` for cancellation and scoped cleanup

`RuleExecutionPipeline` then:

1. creates initial pipeline state
2. wraps every step with the middleware chain
3. streams state through the ordered steps
4. halts early on domain reasons when appropriate

`.rule-events` writes are append-only and issued with `refresh: false`, so there is **no** end-of-run refresh: a run never reads back its own freshly written events. Documents become searchable via Elasticsearch's periodic `refresh_interval`. The executor does not set `@timestamp`: the data stream's `index.final_pipeline` set's it with `_ingest.timestamp` when the document is indexed, so the timestamp is never older than one refresh interval when it becomes searchable. Downstream state resolution (director, dispatcher) instead relies on `LAST(status, @timestamp)` over previously persisted events, so the last-written event for a group wins once it is visible. This is what lets the absence-based classification defer to stream end without depending on within-run read-after-write visibility. It also means the duplicate pre-check in `FilterDuplicateEventsStep` cannot see documents written earlier in the same run; see "Rule-event deduplication".

## Rule configuration

Rules are saved objects. Relevant attributes include:

- `kind`
- `metadata`
- `schedule`
- `query` — the new nested shape (see below)
- `grouping`
- `state_transition`
- server-managed flags such as `enabled`

The persisted shape lives in `saved_objects/schemas/rule_saved_object_attributes/`. API schemas live in `@kbn/alerting-v2-schemas`.

### Query shape

`query` is one ES\|QL query plus an optional breach condition:

| Field | Required? | Behavior |
| --- | --- | --- |
| `base` | Yes | The detection query, and the only place a `FROM` lives. Also the fallback data-presence query. |
| `breach` | Optional | A pipe-less `segment` appended to `base`. Omit it to treat every row `base` returns as a breach. |

Recovery and no-data live in sibling objects that each own the ES\|QL they run. Both are always stored for `kind: alert` and never for `kind: signal`:

| Field | Members | Meaning |
| --- | --- | --- |
| `recovery` | `{ strategy: 'no_breach' }`, `{ strategy: 'condition', segment }`, `{ strategy: 'query', query }`, `{ strategy: 'manual' }` | How the executor detects recovery. `condition` appends `segment` to `query.base` and requires `query.breach`; `manual` disables automatic recovery entirely. |
| `no_data` | `{ strategy: 'ignore' }`, `{ strategy: 'keep_last' \| 'resolve' \| 'alert', query? }` | How the executor reacts when an active group is absent from the breach batch and the presence query reports no data. Without an explicit `query`, `query.base` is the presence query. See [No-data behavior](#no-data-behavior). |

## Operational parameters

| Parameter | Value | Source |
| --- | --- | --- |
| Task type | `alerting_v2:rule_executor` | [`task_definition.ts`](task_definition.ts) |
| Task timeout | `xpack.alerting_v2.rules.run.timeout`, defaults to `DEFAULT_RULE_EXECUTION_TIMEOUT` (`5m`) | [`task_definition.ts`](task_definition.ts) |
| Schedule | Per rule | [`schedule.ts`](schedule.ts) |
| Max alerts per run | `xpack.alerting_v2.rules.run.alerts.max`, default and ceiling `10000` | [`config.ts`](../../config.ts) |
| Max groups per execution | `xpack.alerting_v2.rules.run.maxGroupsPerExecution`, default and ceiling `10000` (tied to `alerts.max`). Caps the number of distinct groups per execution, not event volume. Already-active groups pass through but count toward the limit. | [`config.ts`](../../config.ts) |
| Max JSON query rows | Internal `NON_STREAMING_MAX_ROWS` (`1000`), declared as the JSON format's `maxRows`; applied as `LIMIT min(alerts.max, maxRows)` | [`json_format.ts`](../services/query_service/formats/json_format.ts) |
| ES\|QL response format | `alertingV2.esqlResponseFormat` feature flag; allowed values are the names in the format registry (`json`, `arrow`), falls back to `json` | [`registry.ts`](../services/query_service/formats/registry.ts) |

`xpack.alerting_v2.rules.run.timeout`, when set, applies uniformly to the rule executor task. The rule executor task definition owns this via its `resolveTimeout` hook, which resolves the value as `config → DEFAULT_RULE_EXECUTION_TIMEOUT`; other task types (dispatcher, telemetry, API-key invalidation) omit the hook and keep their static `timeout`. The resolved value is applied where tasks are registered with Task Manager in [`setup/bind_tasks.ts`](../../setup/bind_tasks.ts).

`ExecuteRuleQueryStep` unconditionally appends `\| LIMIT <max>` to the breach query before execution. The LIMIT is `alerts.max`, further capped by the active format's `maxRows` when it declares one — `alerts.max` on the Arrow path and `min(alerts.max, NON_STREAMING_MAX_ROWS)` on the JSON path, so a transport choice cannot silently change the product-level alerts cap. ES|QL takes the min across multiple `LIMIT` commands, so an author-supplied smaller limit still wins.

A rule's `grouping.fields` decide how rows map to series. When they are set, `buildGroupHash` derives one `group_hash` per distinct field-value tuple. When `grouping.fields` is **absent or empty**, the rule is a single-series rule: every row the query returns shares one fixed `group_hash` (`UNGROUPED_GROUP_HASH`), i.e. one series. Within a run all those rows map to the same episode (`alert.id`); because the hash is independent of the run and of row content, that series — and its open episode — stay correlated run over run instead of being re-created every run (a `STATS` with no `BY` behaves as one long-running series). The breach, recovery-query, and data-presence paths all go through `buildGroupHash`, so they agree on this hash. A user who wants per-key series opts in by supplying `grouping.fields`.

`CreateAlertEventsStep` caps the number of distinct `group_hash` values a single execution can produce at `maxGroupsPerExecution`. The cap applies to grouped rules of all kinds (`kind: 'alert'` and `kind: 'signal'`) and bounds distinct groups, not event volume: every row of an admitted group still becomes an event, up to the row limit. The batch builder tracks the group set across every streamed batch of one run; once the cap is reached, rows that would introduce a **new** group are dropped (rows for already-seen groups still pass) and a single warning is logged for the run. Ungrouped rules are a single group, so the cap never applies and is skipped for them (their row volume is already bounded upstream by `alerts.max`).

For `kind: 'alert'` rules, `FetchActiveGroupsStep` fetches the rule's active groups up front and threads them onto `state.activeGroups`; as already-active groups are encountered in the batch, their hashes are added to the set. This means the capacity for **new** groups is `maxGroupsPerExecution − active_groups_encountered`, not the full cap. `ClassifyAbsentGroupsStep` reuses the same pre-fetched result instead of re-querying.

The `alertingV2.esqlResponseFormat` feature flag selects how `QueryService.executeQueryStream` fetches results. `json` (the fallback) runs the single-shot JSON query, materializes the whole response in memory, then yields it in `JSON_STREAM_BATCH_SIZE` (`100`) row slices so downstream steps never copy the full result set at once; `arrow` streams self-contained Arrow record batches.

Which transport the framework uses is an implementation detail rather than something an operator can reason about, so it is a feature flag we roll out and roll back — not a `kibana.yml` setting. [`EsqlResponseFormatService`](../services/esql_response_format_service/esql_response_format_service.ts) subscribes to the flag once per process and resolves it to a registered format; a variation that names no registered format logs `QUERY_ESQL_RESPONSE_FORMAT_UNKNOWN` and falls back to `json`, because flag values are not schema-validated. A deployment with no flag provider attached — or one whose network blocks it — runs on `json`. To force a value locally or in tests, set `feature_flags.overrides` in `kibana.yml`, or `PUT /internal/core/_settings` with `coreApp.allowDynamicConfigOverrides: true`.

Note that the effective row ceiling moves with the flag: `min(alerts.max, NON_STREAMING_MAX_ROWS)` on `json`, `alerts.max` on `arrow`. `rules.run.query.maxResponseSize` (accepted range `1kb`–`200mb`, default `50mb`) guards only JSON-path queries: the breach query when the flag is `json`, and the recovery and data-presence queries always. Arrow's chunked transfer carries no `Content-Length` for the transport to check, so the Arrow breach query is bounded by `alerts.max` alone.

Formats are strategies under [`services/query_service/formats`](../services/query_service/formats). A format implements one method — `open(esClient, request, options)` returning decoded row batches plus optional cleanup — and optionally declares a `maxRows` cap. `QueryService` owns everything else: the execution context, the abort checks either side of `open` and between batches, dropping empty batches, wrapping decode failures as parse errors, logging, and cleanup. To add a format, create `formats/<name>_format.ts` and register it in [`formats/registry.ts`](../services/query_service/formats/registry.ts), then add its name as a variation of the `alertingV2.esqlResponseFormat` flag with the feature flag provider; the query row limit follows from the registry automatically.

## Pipeline state

`RulePipelineState` in `types.ts` is the data contract between steps.

| Field | Produced by | Meaning |
| --- | --- | --- |
| `input` | Pipeline / task runner | Rule id, space id, schedule, and execution context. |
| `rule` | `FetchRuleStep` | Current rule document. |
| `queryPayload` | `ExecuteRuleQueryStep` | ES\|QL query/filter/params for the current run. |
| `esqlRowBatch` | `ExecuteRuleQueryStep` | One streamed batch of ES\|QL rows. |
| `alertEventsBatch` | Event-creation steps and director | Materialized rule events for the current batch. |
| `activeGroups` | `FetchActiveGroupsStep` | The rule's active groups, fetched once for every `kind: 'alert'` rule (bounded by `alerts.max`) so the group cap never drops one; reused by `CreateAlertEventsStep` and `ClassifyAbsentGroupsStep`. |
| `previousAlertStateByGroupHash` | `DirectorStep` | Latest persisted lifecycle state per `group_hash` for the groups in the batch, as loaded by the director. Lets `SuppressRedundantNoDataEventsStep` compare each enriched event against what is already persisted without a second `.rule-events` round trip. |

## Execution steps

Step order is defined in `setup/bind_rule_executor.ts`.

| # | Step | Responsibility |
| --- | --- | --- |
| 1 | `WaitForResourcesStep` | Wait for the `.rule-events` and `.alert-actions` data streams the rule executor uses (`RULE_EXECUTOR_RESOURCE_KEYS`). Other resources cannot delay or fail a run. Stops waiting when Task Manager cancels the run. |
| 2 | `FetchRuleStep` | Load the current rule saved object. |
| 3 | `ValidateRuleStep` | Halt early if the rule cannot run, for example because it is disabled. |
| 4 | `FetchActiveGroupsStep` | Fetch the rule's active groups once for every `kind: 'alert'` rule (bounded by `alerts.max`) and thread them onto `state.activeGroups`. |
| 5 | `ExecuteRuleQueryStep` | Build and run ES\|QL, emitting streamed row batches. |
| 6 | `CreateAlertEventsStep` | Turn a row batch into breached rule events (per batch). |
| 7 | `ClassifyAbsentGroupsStep` | Forward every breach batch unchanged while accumulating the full-run breach set. Once the stream drains, run the data-presence and recovery queries once and emit recovery / `no_data` / continued-`breached` events for the active groups absent from that set, as a single final batch. No-op for `signal` rules and when `recovery.strategy` is `'manual'` and `no_data.strategy` is `'ignore'`. |
| 8 | `DirectorStep` | Enrich alert-type events with episode state (1:1 — never drops events) and thread the prior state it loaded onto `state.previousAlertStateByGroupHash`. |
| 9 | `FilterDuplicateEventsStep` | Drop breached events whose deterministic `_id` (from the row's `_deduplication_id`, scoped to the episode and lifecycle phase the director assigned) already exists in `.rule-events`. Pass-through when no row carries the column. |
| 10 | `SuppressRedundantNoDataEventsStep` | Write policy: drop director-enriched `no_data` events that carry no lifecycle change for a group already held in no-data (previous persisted event was `no_data` and episode id / `alert.status` / `status_count` are unchanged), so a held group writes one transition marker instead of one event per run. `breached` / `recovered` are never dropped. Pass-through when no prior state was threaded (`signal` rules). |
| 11 | `StoreAlertEventsStep` | Persist the batch into `.rule-events` and thread the acknowledged events onto `state.storedAlertEvents`. |
| 12 | `PublishAlertStatusChangesStep` | Publish the batch's alert status changes (recorded by the director) whose events were stored, once per run, for the `alerting.alertStatusChanged` workflow trigger. Nothing is published until an integration opts in. |

The rule executor runs whenever the plugin is enabled (`xpack.alerting_v2.enabled`). The `alerting:v2:enabled` advanced setting gates only the user-facing surface (UI + APIs), not core engine execution, so rules keep producing events even while the UI and APIs stay hidden. This is intentional: Kibana cannot subscribe to UI setting changes, and a bail-out inside the executor would also stop internally created rules that must always run. The setting's description tells users to disable their rules before turning it off.

## Rule-event deduplication

Rules run on lookback windows that overlap on purpose, so a query re-matches the same rows on consecutive runs. Deduplication of those re-matches is **opt-in by the query author, through a result column**: a row that carries a `_deduplication_id` column (`DEDUPLICATION_ID_COLUMN` in `build_alert_events.ts`) produces one rule event per distinct value; a row without it writes an event on every run, as before. The executor never inspects or rewrites the stored query, so the author decides what "the same event" means with ordinary ES|QL:

- match-based: `FROM logs-* METADATA _id, _index | WHERE … | EVAL _deduplication_id = CONCAT(_index, "|", _id)`. `_id` is unique only within an index, so a pattern that spans several needs `_index` in the value or two unrelated documents that share an `_id` collapse into one event. Fold `_version` in as well if a re-indexed document should alert again;
- fan-out: `… | MV_EXPAND host.ip | EVAL _deduplication_id = CONCAT(_index, "|", _id, "|", TO_STRING(host.ip))`, and likewise for a `LOOKUP JOIN` by folding in the joined columns. `CONCAT` takes strings only, so wrap `ip`, numeric and date columns in `TO_STRING`;
- aggregating: `… | STATS … BY host.name, bucket | EVAL _deduplication_id = CONCAT(host.name, "|", TO_STRING(bucket))`, or just `EVAL _deduplication_id = host.name` to write one event per group per episode (see below).

Once a row opts in, the mechanism is the same as the detection engine's ES|QL rule type:

1. `resolveRuleEventId` in `build_alert_events.ts` gives a `breached` event whose row carries a non-empty `_deduplication_id` a deterministic id. For `alert` rules it is `sha256(space_id | rule.id | alert.id | alert.status | alert.status_count | phase_started_at | _deduplication_id)`, where `alert.id` / `alert.status` / `alert.status_count` are what the director assigned and `phase_started_at` is the director's `last_episode_phase_started_at` for the group (the entry time of the latest counted `pending` / `recovering` phase, read from `state.previousAlertStateByGroupHash`). For `signal` rules, which have no episodes, it is `sha256(space_id | rule.id | _deduplication_id)`. A string value is used verbatim; a number, boolean or multi-value array is serialised with a stable encoding. Recovered / no_data / continued-breach events, which carry no row data, and rows whose column is absent, `null` or `""`, fall back to an Elasticsearch-generated id.
2. `FilterDuplicateEventsStep` runs an `ids` query against `.rule-events` for the events that resolved an id and drops those that already exist, so the write and the metrics only see rows that will persist. It sits after `DirectorStep`, which has assigned the episode and status that scope the id, and before the write. A dropped event leaves no trace: the director derives its prior state from the persisted events of `.rule-events` on every batch, never from in-memory state. A batch with no opted-in row passes through without touching Elasticsearch.
3. `StoreAlertEventsStep` passes the same id as the bulk `create` `_id`, computed from the same event and the same threaded prior state. Anything the pre-check could not see, including documents written earlier in the same run, collides here with a 409. `StorageService` treats 409s as expected and `PersistedRuleEventsRecorder` counts them into `ruleEventsDeduplicated` alongside the pre-check drops.

Scoping to the lifecycle phase is what makes a stable value safe for `alert` rules. With `EVAL _deduplication_id = host.name`:

- a re-match while the episode holds one status (`active` → `active`) has the same id and is dropped;
- a breach that moves the episode (`pending` → `active`, or `recovering` → `active` after a counted recovering phase) has a new id and is written, so the transition the director computed is persisted and the alert activates and notifies;
- every evaluation of a counted `pending` phase (`state_transition.pending.count > 0`) has its own id because `status_count` is part of the scope: the lifecycle asks to count repeated evaluations, so they are not duplicates. Once the episode is `active`, which carries no `status_count`, re-matches collapse again;
- a breach after the group recovered (episode `inactive`) opens a new episode and is written.

Without the lifecycle in the id, a group's first breach would claim the id forever and every later breach of that group, including the `pending` → `active` transition, would be silently lost. A `signal` rule has no lifecycle, so there a stable value does mean "once, ever" for that rule.

Two rows in one run with the same `_deduplication_id` collapse to one rule event (the second is counted as deduplicated), which is the intended reading of "same id". An author who wants every row persisted must make the value distinct per row.

Known limitations:

- Deduplication is only as visible as the query: a query that omits the column, misspells it, or projects it away with `KEEP` silently runs without it. Surfacing the column's presence to authors at save time is a follow-up.
- The column is stored on the rule event under `data._deduplication_id` like any other result column.
- A rule with no `state_transition` at all runs the basic lifecycle, whose phases carry no `status_count` and therefore no `phase_started_at`. For such a rule a stable value tells two `active` phases of one episode apart only by status, so a second `recovering` → `active` re-breach within the same episode is dropped and the episode closes on the next recovery; the following breach opens a new episode normally. Fold a time bucket into the value if every breach must be recorded.

## How recovery and no-data fit together

For an alert rule with recovery and/or no-data enabled, `ClassifyAbsentGroupsStep` sets the correct rule-event `status` for every active group that is absent from the **full-run** breach set (all groups that breached in any batch this run, not just the last batch). It runs the three sub-classifications — data-presence detection, recovery, and no-data — once, after the breach stream drains. The `recovery` strategy is the rule executor's job (it decides `recovered` vs continued `breached`); the `no_data` strategy is the director's job (it maps a `no_data` event to an episode status).

Three signals drive the decision per active group:

- **B** — the group breached anywhere this run (present in the accumulated full-run breach set, from any `CreateAlertEventsStep` batch).
- **R** — the group matched the recovery query (`recovery.strategy: 'condition'` or `'query'` only).
- **N** — the group is reported as still having data by the presence query, run once via the `detectDataPresence` helper.

### Decision tables (source of truth)

`1` means the query returned the group; `0` means it did not. For `N`, `1` = data present, `0` = no data.

**Table 1 — `recovery.strategy: 'no_breach'`**

| B | N | Rule event | Why |
| --- | --- | --- | --- |
| 0 | 0 | `no_data` | Not breaching, and no data at all. |
| 0 | 1 | `recovered` | Not breaching, but data confirmed present — recovering. |
| 1 | 0 | `breached` | Breach matched even though the no_data query reported no data. Breach wins. |
| 1 | 1 | `breached` | Ordinary breach. |

**Table 2 — `recovery.strategy: 'condition'` / `'query'`**

| B | R | N | Rule event | Why |
| --- | --- | --- | --- | --- |
| 0 | 0 | 0 | `no_data` | No underlying data exists. |
| 0 | 0 | 1 | `breached` | Data exists but neither breach nor recovery matched (e.g. a value in the gap between thresholds). Keep breaching until the recovery threshold is met. |
| 0 | 1 | 0 | `recovered` | Recovery query matched; a concrete query wins over the no_data check. |
| 0 | 1 | 1 | `recovered` | Ordinary recovery. |
| 1 | x | x | `breached` | Breach wins. `110` / `111` (breach and recovery both match) indicate a misconfigured rule. |

Mismatch rows where a concrete query wins (`10` in table 1; `100` / `010` / `110` in table 2) need no special handling: a breaching group is never "absent" from the full-run breach set, and a recovery-query match writes `recovered` first, so the no-data classification then skips it.

The three sub-classifications below all run inside `ClassifyAbsentGroupsStep` once the breach stream drains — they are no longer separate pipeline steps.

## Data-presence detection (`detectDataPresence` helper)

Runs once at drain, before recovery. For `kind: alert` rules it executes the data-presence query and returns the set of group hashes that still have data:

1. A rule with an explicit `no_data.query` runs that query.
2. Otherwise `query.base` is the presence query — `breach.segment` is what filters `base` down to breaching rows, so any group that appears in `base` results has data.

The helper is not invoked (and the query is skipped for performance) when `no_data.strategy` is `'ignore'`, or defensively when a stale saved object carries no `no_data` at all. In those cases the data-presence set stays `undefined` and the classifier falls back to its data-presence-agnostic behavior.

## Recovery behavior

Recovery runs after data-presence detection, so the data-presence set is available. It only applies to `kind: alert` rules — a rule with `recovery.strategy: 'manual'` never emits recovery events.

### `no_breach` recovery

Selected when `recovery.strategy === 'no_breach'`. The executor:

1. queries `.rule-events` for group hashes that still have non-inactive episode state (once, via `fetchActiveAlertGroupHashes`)
2. emits one `recovered` event for each active group that is absent from the full-run breach set **and still has data** — table 1 row `01`

Absent groups with no data (row `00`) are left for the no-data classification. When no data-presence result is available (`no_data.strategy: 'ignore'`), it falls back to recovering every absent group. This mode runs no recovery query of its own.

### `condition` / `query` recovery

Selected when `recovery.strategy === 'condition'` or `'query'`. The executor runs the configured recovery query — `query.base` + `recovery.segment` for `condition`, or the standalone `recovery.query` — via the `executeRecoveryQuery` helper and emits `recovered` events for rows whose computed `group_hash` matches an active group, **excluding any group that breached anywhere this run** (breach wins — table 2 rows `110` / `111`). It does not consult data presence: a concrete recovery-query match recovers even if the presence query disagrees (row `010`).

Recovered documents are added to the final classification batch alongside the no-data results, then flow through `DirectorStep` and storage.

## No-data behavior

No-data classification runs after recovery and classifies the active groups that are still absent from the full-run breach set, using the data-presence set. It only runs for `kind: alert` rules and is skipped entirely when no data-presence result is available (`no_data.strategy: 'ignore'`, or a stale saved object with no `no_data` at all).

### Recovery takes priority

Groups already resolved this run — present in the full-run breach set or in the `recovered` set produced above — are excluded. Only **unresolved** absent groups are classified:

- **No data** (absent from the data-presence set): emit a `no_data` event (table 1 row `00`, table 2 row `000`). The director's FSM maps it to an episode status based on `no_data.strategy`.
- **Data present** and a recovery query ran (`condition` / `query`): emit a continued `breached` event with an empty `data` payload (table 2 row `001`) so the rule keeps breaching until the user's recovery threshold is met. Under `no_breach` these groups already recovered above.

### `no_data.strategy` outcomes

For a `no_data` event, the director's FSM decides the next episode status. There is no `'no_data'` episode status; the branch lives in `BasicTransitionStrategy.getNextState`.

| `no_data.strategy` | Episode status the FSM lands on |
| --- | --- |
| `'alert'` | Sets the episode to `'active'` so downstream consumers (dispatcher, actions) keep treating the group as live during the data gap. |
| `'keep_last'` | Preserves the prior episode status (e.g. an `active` episode stays `active`). Only the first `no_data` after a `breached` / `recovered` event is persisted; later identical holds are dropped by `SuppressRedundantNoDataEventsStep` (see the director README, "Held groups write one marker"). |
| `'resolve'` | Mirrors the `'recovered'` FSM transitions, moving the episode toward `inactive` via the normal lifecycle. |
| `'ignore'` | The presence query is skipped and no `no_data` event is produced; the episode drifts out of lookback windows over time. With `.rule-events` retention enabled and manual, condition or query recovery, an episode with no new events expires once its last event leaves the retention window, without a recovery event or notification. |

## Severity behavior

Severity is a best-effort enrichment applied when the executor materializes
breached rule events in `CreateAlertEventsStep`.

The framework supports the following fixed severity values:

- `info`
- `low`
- `medium`
- `high`
- `critical`

Rules do **not** define arbitrary framework severities. Instead, the rule's
ES\|QL query is expected to map source data into one of the supported values and
emit that result as a `severity` column.

### How extraction works

For each breached ES\|QL row, the executor:

1. Looks for a `severity` column in the row payload returned by the ES\QL query.
2. Skips enrichment if the value is not a string.
3. Lowercases the string value.
4. Checks whether the normalized value matches the fixed supported set.
5. If it matches, writes it to the top-level event field `severity`.
6. If it does not match, leaves the top-level field unset.

### Important constraints

- Severity is only considered for `breached` events.
- `recovered` events do not carry severity.
- The original ES\|QL row is still stored in `data`, so `data.severity`
  is preserved even when the top-level `severity` field is absent or normalized.
- Unsupported values never fail the rule execution.

## Halt reasons

`HaltReason` is defined in `types.ts`.

| Reason | Meaning |
| --- | --- |
| `rule_deleted` | The saved object no longer exists. |
| `rule_disabled` | The rule is present but disabled. |
| `state_not_ready` | A step ran without required upstream state. Usually indicates ordering or stream wiring misuse. |

## Reason codes

`kibana.task.data.reason` says why a run did not simply succeed. The vocabulary lives in `execution_outcome/execution_reason.ts` and is a published contract: dashboards and the execution history API filter on these values.

The codes are deliberately not step names or halt reasons. `STEP_EXECUTION_REASONS` and `HALT_EXECUTION_REASONS` translate internal names into published codes, so the pipeline stays free to rename its parts without changing what a run reports.

| Code | Published when |
| --- | --- |
| `rule_disabled` | The rule is present but disabled. |
| `rule_deleted` | The saved object no longer exists. |
| `state_not_ready` | A step ran without required upstream state. |
| `query_failed` | `execute_rule_query` threw. |
| `recovery_query_failed` | The recovery query threw. |
| `no_data_failed` | The data-presence query threw. |
| `store_failed` | `store_alert_events` threw. |
| `director_failed` | `director` threw. |
| `task_manager_cancelled` | Task Manager aborted the run, whatever was in flight at the time. The abort signal does not say why, so this covers both an expired task timeout and a claim conflict. |
| `unexpected_error` | A step that owns no code of its own threw. |

For a run that threw, a cancellation outranks everything, then a code tagged at the failing operation via `tagFailureReason`, then the code owned by the step. An error reaching the task runner with no step tag reports no reason at all.

`recovery_query_failed` and `no_data_failed` are finer than a step — both belong to `classify_absent_groups` — so `detectDataPresence` and `executeRecoveryQuery` tag them at the call site instead.

## Middleware vs decorators

| Mechanism | Use it for | Current examples |
| --- | --- | --- |
| Middleware | Global cross-cutting behavior for every step | cancellation, APM, error handling |
| Decorators | Optional wrapping for selected steps | step-specific extensions without changing middleware scope |

Choose the smallest tool that matches the concern.

## When to add a new step

Add a step when you need a new domain phase in the rule execution pipeline, especially if it:

- introduces a new piece of pipeline state
- needs to happen in a precise order relative to recovery or storage
- should remain understandable as a standalone unit of work

Do **not** add a step when:

- the logic is really global middleware
- the logic belongs inside the director
- the logic is only about notifications after events are written

## Creating a new rule executor step

### Step 1: Create the step class

```typescript
import { injectable } from 'inversify';
import type { PipelineStateStream, RuleExecutionStep } from '../types';
import { mapStep, requireState } from '../stream_utils';
import type { RuleResponse } from '../../rules_client';

@injectable()
export class MyNewStep implements RuleExecutionStep {
  public readonly name = 'my_new_step';

  public executeStream(input: PipelineStateStream): PipelineStateStream {
    return mapStep(input, async (state) => {
      const logger = state.logger.withLabels({ step: this.name });
      const requiredState = requireState(state, ['rule']);

      if (!requiredState.ok) {
        logger.debug({ message: 'State not ready, halting' });
        return requiredState.result;
      }

      const { rule } = requiredState.state;
      const myResult = await this.doSomething(rule);

      return {
        type: 'continue',
        state: { ...requiredState.state, myNewField: myResult },
      };
    });
  }

  private async doSomething(_rule: RuleResponse): Promise<Record<string, unknown>> {
    return {};
  }
}
```

### Step 2: Extend pipeline state if needed

```typescript
export interface RulePipelineState {
  readonly input: RuleExecutionInput;
  readonly rule?: RuleResponse;
  readonly queryPayload?: QueryPayload;
  readonly esqlRowBatch?: ReadonlyArray<Record<string, unknown>>;
  readonly alertEventsBatch?: ReadonlyArray<AlertEvent>;
  readonly myNewField?: Record<string, unknown>;
}
```

### Step 3: Export and bind it in order

Add the export to `steps/index.ts`, then register it in `setup/bind_rule_executor.ts`.

```typescript
bind(RuleExecutionStepsToken).to(WaitForResourcesStep).inSingletonScope();
bind(RuleExecutionStepsToken).to(FetchRuleStep).inRequestScope();
bind(RuleExecutionStepsToken).to(ValidateRuleStep).inSingletonScope();
bind(RuleExecutionStepsToken).to(FetchActiveGroupsStep).inRequestScope();
bind(RuleExecutionStepsToken).to(ExecuteRuleQueryStep).inRequestScope();
bind(RuleExecutionStepsToken).to(CreateAlertEventsStep).inSingletonScope();
bind(RuleExecutionStepsToken).to(MyNewStep).inSingletonScope();
bind(RuleExecutionStepsToken).to(ClassifyAbsentGroupsStep).inRequestScope();
bind(RuleExecutionStepsToken).to(DirectorStep).inSingletonScope();
bind(RuleExecutionStepsToken).to(StoreAlertEventsStep).inSingletonScope();
bind(RuleExecutionStepsToken).to(PublishAlertStatusChangesStep).inRequestScope();
```

Binding order is execution order. Match neighboring scope conventions unless you have a clear reason not to.

### Step 4: Give it a published reason code

Add an entry to `STEP_EXECUTION_REASONS` in `execution_outcome/execution_reason.ts`, naming the code the event log publishes when the step throws. Reach for `UNEXPECTED_ERROR` unless the failure is worth telling apart from any other.

```typescript
export const STEP_EXECUTION_REASONS: Readonly<Record<string, RuleExecutionReason>> = {
  create_alert_events: RULE_EXECUTION_REASONS.UNEXPECTED_ERROR,
  my_new_step: RULE_EXECUTION_REASONS.UNEXPECTED_ERROR,
  classify_absent_groups: RULE_EXECUTION_REASONS.UNEXPECTED_ERROR,
};
```

`execution_reason.test.ts` fails until the entry exists, and fails again if the step is later renamed without the key moving with it.

### Step 5: Add focused tests

```typescript
import { MyNewStep } from './my_new_step';
import {
  collectStreamResults,
  createPipelineStream,
  createRulePipelineState,
  createRuleResponse,
} from '../test_utils';

describe('MyNewStep', () => {
  it('continues with data when successful', async () => {
    const step = new MyNewStep();

    const stream = step.executeStream(
      createPipelineStream([createRulePipelineState({ rule: createRuleResponse() })])
    );

    const [result] = await collectStreamResults(stream);

    expect(result.type).toBe('continue');
    expect(result.state).toHaveProperty('myNewField');
  });
});
```

## Creating new middleware

Middleware is the right extension point for global concerns like tracing, timing, or cancellation-aware instrumentation.

```typescript
import { inject, injectable } from 'inversify';
import type { RuleExecutionMiddlewareContext, RuleExecutionMiddleware } from './types';
import type { PipelineStateStream } from '../types';
import {
  LoggerServiceToken,
  type LoggerServiceContract,
} from '../../services/logger_service/logger_service';

@injectable()
export class StepCompletionMiddleware implements RuleExecutionMiddleware {
  public readonly name = 'step_completion';

  private readonly logger: LoggerServiceContract;

  constructor(@inject(LoggerServiceToken) loggerService: LoggerServiceContract) {
    this.logger = loggerService.forSubsystem('ruleExecutor');
  }

  public execute(
    ctx: RuleExecutionMiddlewareContext,
    next: (input: PipelineStateStream) => PipelineStateStream,
    input: PipelineStateStream
  ): PipelineStateStream {
    const stream = next(input);
    const logger = this.logger.withLabels({ step: ctx.step.name });

    return (async function* () {
      try {
        for await (const result of stream) {
          yield result;
        }
      } finally {
        logger.debug({ message: 'Step completed' });
      }
    })();
  }
}
```

Middleware wraps the stream rather than mapping over state, so it injects the logger service directly — unlike steps, which log through `state.logger`. Keep timings out of messages and labels; `ApmMiddleware` already spans each step.

Register middleware in `setup/bind_rule_executor.ts` on `RuleExecutionMiddlewaresToken`. Binding order defines wrapping order.

## Current middleware

| Middleware | Purpose |
| --- | --- |
| `CancellationBoundaryMiddleware` | Cooperative cancellation / abort handling |
| `ApmMiddleware` | APM spans around step execution |
| `ErrorHandlingMiddleware` | Centralized logging for step failures |

## Testing guidance

Useful coverage points:

- `steps/*.test.ts` for step-local logic
- `execution_pipeline.test.ts` for pipeline ordering and halt semantics
- middleware tests for cross-cutting behavior
- `build_alert_events.test.ts`, `queries.test.ts`, and related helpers for event/query correctness

## Safe contribution guidelines

- Preserve the streaming contract. That is the easiest place to introduce subtle bugs.
- Prefer `requireState(...)` and explicit halts over assuming a field exists.
- Keep rule execution focused on event production. If a change is really about lifecycle transitions, move toward the director. If it is really about notifications, move toward the dispatcher.
- If you change stored event shape, verify the resources schema and downstream readers together.

## Migration from v1

### `minimumScheduleInterval.enforce` removed

Alerting v1 exposed `xpack.alerting.rules.minimumScheduleInterval.enforce` (defaulted to `false`). With `enforce: false`, rules with intervals shorter than `minimumScheduleInterval` produced a warning but were allowed to run. Alerting v2 always enforces the minimum — the `enforce` field does not exist and rules with shorter intervals are rejected at create/update/enable time.

Deployments migrating from a v1 configuration that relied on `enforce: false` (or never set the field, picking up the lenient default) will encounter stricter validation. Rules with short intervals must be updated to a compliant schedule before enabling alerting v2.

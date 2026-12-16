# Dispatcher

> **Prerequisite:** Read the [server-level README](../../README.md) first for the plugin-wide architecture and terminology.

The dispatcher is the action dispatch pipeline for alerting v2. It reads alerts from `.rule-events`, reads user/system action history from `.alert-actions`, decides what should dispatch now, dispatches eligible groups, and records the outcome back into `.alert-actions`.

It runs on its own Task Manager schedule, separate from per-rule execution.

## What the dispatcher owns

- Loading candidate alerts for the current execution window
- Applying suppression semantics from alert actions
- Matching alerts to action policies
- Grouping matched alerts
- Throttling repeated delivery
- Dispatching to destinations
- Recording the final decision set in `.alert-actions`

## What the dispatcher does not own

- Running ES|QL for rules
- Creating breach, recovery, or no-data events
- Calculating alert state transitions

Those responsibilities are intentionally upstream in the rule executor and director.

## Mental model

```text
Rule executor / director               Dispatcher
    writes alerts                      reads alerts + actions
           |                                   |
           v                                   v
     `.rule-events` ----------------> policy evaluation
           ^                                   |
           |                                   v
           +--------------------------- `.alert-actions`
                           durable suppression / throttle / outcome history
```

Signal events never enter this pipeline. The dispatcher only processes alert-type rule events that carry `alert.*` state.

### Alert identity: the subject

Alerts are keyed by a `subject`, computed identically in ES|QL (`SUBJECT_EVAL` in `queries.ts`) and in TypeScript (`alertSubject` in `steps/utils/subject.ts`):

- internal alerts (`source` is `internal` or absent): `subject = rule_id`
- external alerts (any other `source`): `subject = ${space_id}::${source}`

The subject, not `group_hash`, is what makes a series unique. `group_hash` is only a grouping key — `buildGroupHash` hashes the grouping fields and their values, so the same hash occurs across rules and spaces. A rule id is a globally unique saved-object id and therefore implies a space; a vendor name does not, so the space is folded into external subjects to keep alert aggregation, throttling and suppression isolated per space.

## How one execution works

Each dispatcher run resolves the persisted `eventWatermark`, enforcing a `24h` staleness floor (`MAX_STALENESS_HORIZON_MS`) once a transient-failure streak has lasted that long, before deriving the bounded scan window:

```
stalenessFloor    = startedAt − MAX_STALENESS_HORIZON_MS
streakExpired     = transientFailingSince ≤ stalenessFloor
                      && startedAt − lastTransientHaltAt ≤ TRANSIENT_STREAK_GAP_MS
resolvedWatermark = streakExpired && eventWatermark < stalenessFloor
                      ? stalenessFloor + OVERLAP_WINDOW_MINUTES
                      : eventWatermark
{ overlap, span }  = getScanWindowMs(windowShrinkLevel)   // OVERLAP_WINDOW_MINUTES / 2^level, MAX_WINDOW_MINUTES / 2^level
windowStart       = resolvedWatermark − overlap
windowEnd         = min(windowStart + span, startedAt − SETTLE_BUFFER_SECONDS)
```

**Adaptive scan window.** The alert scan's cost grows with every rule event in the window, because `LIMIT` runs after `INLINE STATS` and `STATS`, so a dense slice (an event burst) can keep `FetchAlertsStep` past the soft deadline on every retry. When the deadline interrupts `FetchAlertsStep` itself (`DispatcherPipelineResult.abortedStep === 'fetch_alerts'`), `windowShrinkLevel` increments (up to `MAX_WINDOW_SHRINK_LEVEL`, `5`), halving both the overlap and the span: `15m` → `7.5m` → … → `~28s`, with forward progress `5m` → … → `~9s` per tick. `FetchAlertsStep` sets the query's transport timeout to `xpack.alerting_v2.dispatcher.run.timeout`, because the default `elasticsearch.requestTimeout` (`30s`) would otherwise throw before the soft deadline aborts the scan, and a thrown scan holds the level. Each tick that runs to an outcome after a completed scan (any `scan` in the final state, or `no_alerts`) decrements the level by one, so the window grows back gradually once the watermark is past the slice. Growing widens the overlap too, so the next scan re-reads up to the larger overlap behind the watermark; content-addressed dedup keeps those re-reads from re-notifying. Every other transient halt holds the level: a Task Manager cancellation, a deadline that fired outside `FetchAlertsStep` (including a later step after the scan completed, which would otherwise retry the same watermark with a larger window), a `commit_failed`, or `inline_stats_too_large`. Only when the smallest window still times out is Elasticsearch itself too slow; the dispatcher then holds the watermark and backs off, bounded by the `24h` transient-failure streak.

**Transient-failure streak.** Task state keeps two timestamps: `transientFailingSince`, the start of the current streak, and `lastTransientHaltAt`, the end of its latest halt. A tick that halts without progress (`commit_failed`, `aborted` before `DispatchStep` concluded any group, or an escape-hatch write failure) starts the streak, or extends it by moving `lastTransientHaltAt` to the tick's end. A non-transient stuck tick (the watermark did not advance, for example a truncated stall or `inline_stats_too_large`) never starts a streak but extends an ongoing one, so an escape hatch whose write keeps failing stays bounded. Any other tick outcome clears both. A tick that throws, and a paused tick, leave both unchanged. At the start of a tick, a gap longer than `TRANSIENT_STREAK_GAP_MINUTES` (`15m`) since `lastTransientHaltAt` ends the streak. So a full Elasticsearch outage (Task Manager cannot claim the task), a pause, or a run of thrown ticks longer than `TRANSIENT_STREAK_GAP_MINUTES` never counts toward the horizon (a shorter one inside a streak still counts, because the streak is measured from `transientFailingSince`): after any of them, however long, the dispatcher replays the whole backlog late, in `5m` windows. Two caveats apply. A replay older than `xpack.alerting_v2.retention.alertActions.dispatcher.dataRetention` can find its dedup records deleted and notify again. A throw that repeats on every retry (for example a `circuit_breaking_exception` or `429` on a dense window) is not bounded (#308640).

If the streak has lasted `MAX_STALENESS_HORIZON_MS` (`24h`) and `eventWatermark` lags `startedAt` by more than that, `DispatcherService` logs `DISPATCHER_WATERMARK_STALENESS_SKIPPED` at `warn` level, resets `stuckTicks` to `0`, and clamps `resolvedWatermark` to `stalenessFloor + OVERLAP_WINDOW_MINUTES` (`startedAt − 23h50m`). At full window size that places `windowStart` at `startedAt − 24h` (skipping rule events older than `24h`; a shrunk window starts up to `OVERLAP_WINDOW_MINUTES` later) while providing `OVERLAP_WINDOW_MINUTES` (`10m`) of hysteresis so subsequent halted retry ticks neither re-emit `DISPATCHER_WATERMARK_STALENESS_SKIPPED` nor shift `windowStart` past unattempted alerts.

The window caps **event** rows only. Action rows are not upper-bounded, so `last_fired` still sees records `DispatchStep` just wrote (ES sets their `@timestamp` at ingest, i.e. after the settle buffer). The scan reads only the action types that feed `last_fired` (`fire`, `suppress`, `unmatched`): `notified` and episode action rows carry an `alert_id`, so reading them would add an aggregation bucket per historical record.

`eventWatermark` is a **content-addressed** progress marker — it advances only after alerts in the window have received `.alert-actions` records, never based on wall-clock alone:

| Tick outcome                                    | `nextWatermark`                                     |
| ----------------------------------------------- | --------------------------------------------------- |
| Truncated (`dispatcher.run.alerts.max` rows returned) | `last_event_timestamp` of the last returned alert   |
| Deferred (`HydrateAlertDataStep` tick budget reached), any outcome but the no-advance halts | `last_event_timestamp` of the last kept alert, which is at or before the oldest deferred one |
| `no_alerts` or `no_actions` halt                | `windowEnd`                                         |
| `aborted` halt                                  | `eventWatermark` (no advance)                       |
| `commit_failed` halt                            | `eventWatermark` (no advance)                       |
| `inline_stats_too_large` halt                   | `eventWatermark` (no advance)                       |
| Normal completion                               | `windowEnd`                                         |

`nextWatermark` never regresses: the final value is `max(computed, eventWatermark)`.

Cold start (no persisted watermark) is logged at info level (no code) and the watermark is seeded to `startedAt − OVERLAP_WINDOW_MINUTES`.

The scan window, persisted action history, and content-addressed dedup let the dispatcher decide which alerts are new or still relevant without blindly replaying everything on every run.

The pipeline then moves through these phases:

1. Wait for the data streams the dispatcher reads and writes to be ready
2. Fetch candidate alerts (keys-only scan — no `data` payload)
3. Fetch suppression facts
4. Split into dispatchable vs suppressed alerts
5. Hydrate `data` payload for dispatchable alerts only
6. Load rule metadata for dispatchable alerts
7. Load enabled action policies
8. Evaluate policy matchers
9. Build action groups
10. Set aside alerts an earlier, aborted tick already handled
11. Apply throttling
12. Dispatch eligible groups and record the outcomes: first the records that need no dispatch, then each chunk's records as soon as the chunk returns, and the execution history once at the end

### Decision outcomes written to `.alert-actions`

By the end of a dispatcher run, every alert that reached the later pipeline stages falls into one of these buckets:

| Outcome      | What happened                                                                                              | Action documents written                             |
| ------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `dispatch`   | The alert matched a policy, survived suppression and throttling, and was selected for delivery.            | `fire` per alert, plus `notified` per (action group, alert), written after each dispatch chunk |
| `already notified` | An earlier tick handled this alert's content for the group (scheduled it, or failed to) but aborted before recording the alert. | `fire` with an `already notified by policy` reason   |
| `throttled`  | The alert matched a policy, but the action group was held back by throttling.                              | `suppress` with a throttle-related reason            |
| `suppressed` | The alert was explicitly filtered out by suppression logic such as ack, snooze, or deactivate semantics.   | `suppress` with the suppression reason               |
| `unmatched`  | The alert remained dispatchable but matched no enabled action policy.                                      | `unmatched`                                          |

`fire`, `suppress` and `unmatched` carry no `alert_id`, and the scan dedups them per series (`subject`, `group_hash`): one record hides every policy and every episode of its series. `DispatchStep` therefore writes them per series, through `SeriesLedger` (`steps/utils/series_ledger.ts`), only once every (dispatched group, alert) pair of that series has concluded. A group concludes when its chunk returns or when it fails before scheduling. Series with no group to dispatch are written in a first commit, before any scheduling. `notified` is keyed by (`action_group_id`, `alert_id`), so it is written right after each chunk; `ApplyAlreadyNotifiedStep` reads it back on later ticks.

`notified` means the group concluded, not that a workflow ran: a group whose scheduling failed (license, API key, workflow lookup, schedule error) gets `notified` too, and its failure is reported as a `dispatch_failed` event. A failed attempt is therefore not retried, on an aborted tick as on a completed one, and it starts the group's throttle interval like a successful dispatch.

The full action taxonomy, including user-written actions such as `ack` and `snooze`, is documented in [`../../resources/README.md`](../../resources/README.md).

## Architecture

The dispatcher combines:

- a Task Manager boundary (`DispatcherTaskRunner`)
- a service boundary (`DispatcherService`)
- a sequential pipeline (`DispatcherPipeline`)
- explicit step contracts (`DispatcherStep`)

```text
Task Manager
   |
   v
DispatcherTaskRunner
   |
   v
DispatcherService
   |
   v
DispatcherPipeline
   |
   +--> WaitForResourcesStep
   +--> FetchAlertsStep             (keys-only scan)
   +--> FetchSuppressionsStep
   +--> ApplySuppressionStep
   +--> HydrateAlertDataStep        (lazy data fetch for survivors)
   +--> FetchRulesStep
   +--> ApplyMaintenanceWindowStep
   +--> FetchPoliciesStep
   +--> EvaluateMatchersStep
   +--> BuildGroupsStep
   +--> ApplyAlreadyNotifiedStep
   +--> ApplyThrottlingStep
   +--> DispatchStep                (dispatch, record, execution history)
```

Unlike the rule executor, the dispatcher is not streaming. Each step receives one immutable-looking state snapshot and returns either:

- `continue` with a partial state merge, or
- `halt` with a `DispatcherHaltReason`

## Action policy model

An action policy is a saved object scoped to a Kibana space. Policies are not embedded into the rule. Instead, the dispatcher loads enabled policies for the space and evaluates each policy against the candidate alerts.

Each policy defines:

- `matcher`: optional KQL filter evaluated against the alert context and `data.*`
- `grouping`: how matched alerts are batched
- `throttle`: when repeated actions are allowed
- `destinations`: where matching groups should go
- `snoozedUntil`: optional time-based suppression
- `apiKey`: optional credential used to dispatch

An empty matcher is a catch-all.

`BuildGroupsStep` derives each action group's `groupKey` from `grouping.mode`: `per_alert` keys on `{ groupHash, alertId }` (one group per alert), `per_field` keys on the `grouping.fields` values, and `all` uses `{}` (one group per policy). The group id is a hash of the policy id and `groupKey`, so changing the key shape changes the ids that throttling compares against.

## Operational parameters

| Parameter                   | Value                          | Source                                                                                                                                                                                                                                  |
| --------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task schedule               | `5s`                           | [`schedule_task.ts`](schedule_task.ts)                                                                                                                                                                                                  |
| Task timeout                | `1m` (configurable `1m`–`5m`)  | `xpack.alerting_v2.dispatcher.run.timeout`, default `DISPATCHER_TASK_TIMEOUT` in [`constants.ts`](constants.ts); applied through the task definition's `resolveTimeout`                                                                 |
| Soft deadline               | task timeout − `15 s` (`45 s` at `1m`) | `getTickDeadlineMs` / `TICK_DEADLINE_MARGIN_MS` in [`constants.ts`](constants.ts) — pipeline is aborted at this point so the returned `RunResult` is always within the TM window |
| Alerts per tick             | `10 000` (configurable `1 000`–`10 000`) | `xpack.alerting_v2.dispatcher.run.alerts.max` — `LIMIT` on the alert scan; a truncated scan advances the watermark to the last returned row, not to `now`                                                                               |
| Query row cap               | `10 000` rows                  | `ESQL_QUERY_ROW_LIMIT` in [`queries.ts`](queries.ts) — `LIMIT` on every other dispatcher query, whose results are bounded by the scanned batch                                                                                          |
| Overlap re-read             | `10` minutes                   | `OVERLAP_WINDOW_MINUTES` — each scan re-reads this far behind the watermark; content-addressed dedup makes re-reads free                                                                                                                |
| Max scan window             | `15` minutes                   | `MAX_WINDOW_MINUTES` — caps forward progress per tick; must be `> OVERLAP_WINDOW_MINUTES`                                                                                                                                               |
| Scan window shrink          | up to `5` halvings (`15m` → `~28s`) | `MAX_WINDOW_SHRINK_LEVEL` / `getScanWindowMs` in [`constants.ts`](constants.ts) — each soft-deadline abort inside `FetchAlertsStep` halves overlap and span (`windowShrinkLevel` in task state); each tick that runs to an outcome after a completed scan restores one level. See [How one execution works](#how-one-execution-works) |
| Max staleness horizon       | `24` hours                     | `MAX_STALENESS_HORIZON_HOURS` / `MAX_STALENESS_HORIZON_MS` — after a `24h` transient-failure streak, clamps `windowStart` forward to `startedAt − 24h` (`resolvedWatermark = startedAt − 24h + OVERLAP_WINDOW_MINUTES`, `DISPATCHER_WATERMARK_STALENESS_SKIPPED`) and resets `stuckTicks`, bounding halts that keep failing. Outages and pauses do not count |
| Transient streak gap        | `15` minutes                   | `TRANSIENT_STREAK_GAP_MINUTES` / `TRANSIENT_STREAK_GAP_MS` — a gap longer than this since `lastTransientHaltAt` ends the transient-failure streak. See [How one execution works](#how-one-execution-works) |
| Settle buffer               | `5` seconds                    | `SETTLE_BUFFER_SECONDS` — excludes the most recent slice to avoid scanning mid-write                                                                                                                                                    |
| Tick backoff                | `10 s → 20 s → 40 s → 60 s`    | `TICK_BACKOFF_BASE_MS` / `TICK_BACKOFF_MAX_MS` / `getTickBackoffMs` in [`constants.ts`](constants.ts) — consecutive transient halts without progress (`commit_failed`, or `aborted` before `DispatchStep` concluded any group), unhandled step errors (`DISPATCH_STEP_FAILED`), or escape-hatch write failures increment `backoffTicks` and schedule `RunResult.runAt = Date.now() + backoffMs` |
| Stuck-tick limit            | `10` ticks (≥ 50 s)            | `STUCK_TICK_LIMIT` — after this many consecutive non-transient stuck ticks (never `aborted` or `commit_failed`), the escape hatch fires. Task Manager starts the next tick when the previous one ends, at most every `5 s`: ~50 s when stuck ticks fail fast, up to ~10 min when each runs to the soft deadline |
| Pre-fetch force-advance lag | `15` minutes                   | `PRE_FETCH_STUCK_ADVANCE_LAG_MS` — if the pre-fetch hatch fires (for example on `inline_stats_too_large`) with no known alerts and lag exceeds this, skip the unread window                                                             |
| Dispatch chunk size         | `250` items                    | `DISPATCH_CHUNK_SIZE` — max items per `bulkScheduleWorkflow` call. Workflows are prefetched with a single `getWorkflowsByIdsForRequests` call (one lookup per space and API key) and scheduled in chunks batched by policy API key. A group's items never span two chunks. Each chunk is followed by one `.alert-actions` commit, and the next chunk is scheduled only after it. The tick signal is checked between chunks. |
| Matcher language            | KQL                            | `@kbn/eval-kql`                                                                                                                                                                                                                         |

### Mitigation levers

Three `kibana.yml` settings (Serverless: a per-project config override) let an operator mitigate a dispatcher incident without a code change. All three require a Kibana restart, and their defaults match the values above.

| Setting | Use it when | Effect and trade-off |
| ------- | ----------- | -------------------- |
| `xpack.alerting_v2.dispatcher.paused: true` | Notifications must stop now: duplicates, or a failing step that re-sends on every run | Every tick is a no-op. `eventWatermark`, `stuckTicks`, `backoffTicks`, `windowShrinkLevel`, and the transient-failure streak are held without setting `runAt`. After a pause of any length, removing the setting drains the backlog in `5m` windows without deadline-abort skipping (transient `aborted` / `commit_failed` ticks hold the watermark and back off instead of feeding the escape hatch); a pause longer than `TRANSIENT_STREAK_GAP_MINUTES` ends any transient-failure streak, so it never counts toward the `24h` horizon. Two cases can still skip alerts: (1) if no watermark was persisted yet, resume cold-starts `OVERLAP_WINDOW_MINUTES` back; (2) after a pause longer than `MAX_WINDOW_MINUTES` (`15m`), if `STUCK_TICK_LIMIT` consecutive ticks hit `inline_stats_too_large`, the pre-fetch escape hatch force-advances and skips the unread window. `DISPATCHER_PAUSED` is logged at `warn` once per Kibana start, so remove the override after the incident. |
| `xpack.alerting_v2.dispatcher.run.alerts.max` | Ticks keep hitting `DISPATCHER_TICK_DEADLINE_EXCEEDED` under alert overload | Fewer alerts per tick (`1 000`–`10 000`; every truncated tick logs `DISPATCHER_ALERT_SCAN_TRUNCATED` and increments `kibana.alerting_v2.dispatcher.alert_scan_truncated.count`), so each tick finishes before its deadline and the watermark advances to the truncation edge. The edge cannot move past the watermark when more alerts than this share one `@timestamp` (one rule run's bulk write): those ticks count as stuck even though the batches are dispatched, and after `STUCK_TICK_LIMIT` of them the escape hatch logs `DISPATCHER_WATERMARK_STUCK` and records the current batch as `unmatched`; any of its alerts the tick did not dispatch are dropped. The drain rate is about this many alerts per ~5 s tick; set too low under sustained load, lag grows until the escape hatch skips alerts. Does not help `inline_stats_too_large`: the INLINE STATS runs before `LIMIT`. |
| `xpack.alerting_v2.dispatcher.run.timeout` | Slow Elasticsearch makes healthy-sized ticks hit the deadline | Raises the TM timeout (`1m`–`5m`); the soft deadline stays 15 s before it. A hung tick then holds the singleton task longer, delaying every notification. |

## Important pipeline state

The dispatcher carries state forward through `DispatcherPipelineState` in `types.ts`. Most fields are value objects (classes under `state/`) that name a pipeline concept and carry the behavior that belongs to it.

| Field              | Type               | Produced by                                                                        | Meaning                                                                                                                                                        |
| ------------------ | ------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input`            | plain object       | Pipeline                                                                            | Window anchors (`eventWatermark`, `windowStart`, `windowEnd`) and execution context.                                                                            |
| `scan`             | `AlertScan`        | `FetchAlertsStep`; narrowed by `HydrateAlertDataStep` (`withDeferredTail`) when it defers series | Candidate alerts fetched within `[windowStart, windowEnd]` plus the truncation flag; `truncationEdge()` is the watermark target on a truncated tick.            |
| `suppressions`     | `SuppressionIndex` | `FetchSuppressionsStep`                                                             | Suppression facts from `.alert-actions`, indexed for per-alert reason lookup.                                                                                   |
| `triage`           | `AlertTriage`      | `ApplySuppressionStep`; enriched by `HydrateAlertDataStep` (`mapDispatchable`), re-partitioned by `ApplyMaintenanceWindowStep` (`suppressDispatchableWhere`)   | The evolving verdict: alerts that may still notify (`dispatchable`) vs those that must not (`suppressed`, with reasons).                                        |
| `rules`            | `RuleCatalog`      | `FetchRulesStep`                                                                    | Rule metadata (name, routing tags, grouping fields) keyed by rule id; owns the orphaned-internal-alert guard.                                                   |
| `policies`         | `PolicyCatalog`    | `FetchPoliciesStep`                                                                 | Enabled action policies keyed by id and grouped by space.                                                                                                       |
| `matched`          | plain array        | `EvaluateMatchersStep`                                                              | Concrete `(alert, policy)` matches.                                                                                                                            |
| `groups`           | plain array        | `BuildGroupsStep`; narrowed by `ApplyAlreadyNotifiedStep`                           | Action groups to consider for delivery (transient — consumed by `ApplyThrottlingStep`).                                                                        |
| `alreadyNotified`  | plain array        | `ApplyAlreadyNotifiedStep`                                                          | Groups narrowed to the alerts an earlier, aborted tick already handled; recorded as `fire`, never dispatched again.                                           |
| `plan`             | `DispatchPlan`     | `ApplyThrottlingStep`                                                               | Delivery decision: `toDispatch` vs `throttled`, the `alreadyNotified` groups, plus the `unmatched` alerts that landed in no group.                            |
| `outcome`          | `DispatchOutcome`  | `DispatchStep`                                                                      | What happened: workflow execution ids per group and failed (group, destination) attempts; `deliveredDestinationsFor()` filters totally-failed groups.           |

## Execution steps

Step order is defined in `setup/bind_dispatcher_executor.ts`.

| #   | Step                         | Responsibility                                                                                   |
| --- | ---------------------------- | ------------------------------------------------------------------------------------------------ |
| 1   | `WaitForResourcesStep`       | Wait for the `.rule-events` and `.alert-actions` data streams (`DISPATCHER_RESOURCE_KEYS`).      |
| 2   | `FetchAlertsStep`            | Load alerts via a keys-only scan (no `_source`/`data` payload). Halts on empty result.           |
| 3   | `FetchSuppressionsStep`      | Load alert-action facts needed for suppression decisions (see [Suppression queries](#suppression-queries)). |
| 4   | `ApplySuppressionStep`       | Mark each alert as dispatchable or suppressed, preserving reasons.                               |
| 5   | `HydrateAlertDataStep`       | Fetch `data` payloads for the surviving dispatchable alerts only, via `getAlertDataQuery`. Each response is capped at `xpack.alerting_v2.dispatcher.run.hydration.maxResponseSize` (default `50mb`, `10mb` on Serverless; must not exceed `elasticsearch.maxResponseSize`, which a per-request cap overrides); a batch that exceeds it is halved and retried, after a full batch the size grows to what its widest row projects to fit in 80% of the cap (never back to a size that failed in the same tick), and the batch size carries over to the next tick; an alert whose `data` alone exceeds it is dispatched without `data` (`HYDRATE_ALERT_DATA_STEP_OVERSIZED_DATA_SKIPPED`, counted by `kibana.alerting_v2.dispatcher.oversized_alert_data_skipped.count`; `data.*` matchers and maintenance-window filters do not match these alerts). The `data` a tick holds is capped at twice that cap: series that do not fit are dropped from the triage (suppressed alerts included, since records are per series) and the scan is narrowed with `withDeferredTail`, so the watermark stops before them and the next tick picks them up (`HYDRATE_ALERT_DATA_STEP_TICK_BUDGET_REACHED`). The first series is always hydrated, so every tick makes progress. |
| 6   | `FetchRulesStep`             | Load rule metadata for the remaining dispatchable set.                                           |
| 7   | `ApplyMaintenanceWindowStep` | Suppress alerts whose timestamp falls within an active maintenance window in the same space.     |
| 8   | `FetchPoliciesStep`          | Load enabled action policies in the spaces of the dispatchable alerts. Skipped when no alert is dispatchable. |
| 9   | `EvaluateMatchersStep`       | Evaluate each policy matcher against each alert context.                                         |
| 10  | `BuildGroupsStep`            | Build `ActionGroup` objects based on policy grouping settings.                                   |
| 11  | `ApplyAlreadyNotifiedStep`   | Move the alerts whose `notified` record (per group and alert) covers their current content out of their groups, into `alreadyNotified`. |
| 12  | `ApplyThrottlingStep`        | Compare candidate groups with action history and split them into dispatch vs throttled.          |
| 13  | `DispatchStep`               | Perform delivery side effects for eligible groups, commit the `.alert-actions` records each chunk made safe, and emit per-policy `dispatched` / `throttled` / `unmatched` / `dispatch_failed` event-log summaries once. Halts `commit_failed` when a commit cannot be written, and `aborted` while groups are left unattempted. |

### Suppression queries

`FetchSuppressionsStep` reads `.alert-actions` with two scope-specific queries, run in parallel and merged into one `SuppressionIndex`:

| Query                           | Scope   | Actions                                        | Filter                                  | Grouped by                          |
| ------------------------------- | ------- | ---------------------------------------------- | --------------------------------------- | ----------------------------------- |
| `getAlertSuppressionsQueries`   | alert   | `ack` / `unack`, `deactivate` / `activate`     | `alert_id IN (<batch alert ids>)`       | `subject`, `group_hash`, `alert_id` |
| `getSeriesSuppressionsQueries`  | series  | `snooze` / `unsnooze`                          | `(rule_id \| source, group_hash)` pairs of the batch, `alert_id IS NULL` | `subject`, `group_hash`             |

Neither query has a time bound: an indefinite snooze or an ack stays in effect however old it is. Each query returns at most one row per literal of its `IN` chunk, so result size is bounded by the batch, not by how much history `.alert-actions` has accumulated. Alert ids are chunked up to `ESQL_QUERY_ROW_LIMIT` per request; series pairs are chunked by `SUPPRESSIONS_IN_CLAUSE_LITERAL_BUDGET_BYTES` to stay under the ES|QL statement size cap. Reaching the row limit on any chunk logs `FETCH_SUPPRESSIONS_STEP_ROW_LIMIT_REACHED`, which indicates that invariant broke.

When both an alert-level and a series-level record suppress an alert, `SuppressionIndex` reports the alert-level reason: an acked alert on a snoozed series reports `ack`.

### Throttling lookup

`ApplyThrottlingStep` reads the latest `notified` record of each candidate group (`getLastNotifiedTimestampsQueries`), but only as far back as its decision can use:

| Policy                                                                         | Lookup                                                                                              |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `every_time`, or an aggregated policy (`per_field`, `all`) without an interval | None: the group dispatches either way.                                                              |
| Aggregated policy with an interval, or `per_status_interval`                   | Records with `@timestamp ≥ startedAt − interval`: an older record cannot change the decision.       |
| `on_status_change`, or an interval that does not parse                         | Every record of the group.                                                                          |

An aggregated group keeps the same id from tick to tick and gets one `notified` record per alert it dispatches, so an unbounded lookup would grow with everything the policy ever sent. A `per_alert` group belongs to one alert episode, so its full history stays small.

## Halt reasons

| Reason                   | Meaning                                                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no_alerts`              | Nothing relevant was found for this run; watermark advances to `windowEnd`.                                                                                      |
| `no_actions`             | The run produced no stored outcomes after evaluation; watermark advances to `windowEnd`.                                                                         |
| `aborted`                | The pipeline was stopped early by the TM signal or the soft deadline (`getTickDeadlineMs`), or `DispatchStep` stopped with groups left unattempted. Transient: the watermark and `stuckTicks` are held, committed records keep partial progress, and `backoffTicks` increments (`runAt` backs off `10 s → 20 s → 40 s → 60 s`) unless `DispatchStep` concluded at least one group first (`progressed`), which resets it to `0` so a tick that is behind runs on the normal schedule. The deadline warning names the interrupted step (`abortedStep`, including `dispatch`); when it is `FetchAlertsStep`, `windowShrinkLevel` also increments so the next scan reads a window half the size. |
| `commit_failed`          | `DispatchStep` could not write a commit's `.alert-actions` records (the bulk request threw, or ES rejected every record) and stopped scheduling. Logged once as `DISPATCH_COMMIT_FAILED`. Transient: the watermark and `stuckTicks` are held, and `backoffTicks` increments (`runAt` backs off `10 s → 20 s → 40 s → 60 s`). |
| `inline_stats_too_large` | ES rejected the INLINE STATS pre-fetch query with `illegal_argument_exception: sub-plan execution results too large`. Non-transient: watermark held, `backoffTicks` reset to `0`, and `stuckTicks` increments toward `STUCK_TICK_LIMIT` (see below). |

Every ES|QL query in the pipeline is sent with the tick signal, so it is cancelled when the TM signal or the soft deadline fires. `FetchRulesStep`, `FetchPoliciesStep` and `ApplyMaintenanceWindowStep` read saved objects through a point-in-time finder, and the saved objects client takes no abort signal: an in-flight lookup runs to completion, then the pipeline sees the signal before the next step and halts `aborted`. `WaitForResourcesStep` stops waiting when the tick signal fires, so a tick still waiting for resource initialization at the deadline halts `aborted` and the next tick waits again. In-flight `bulkScheduleWorkflow` chunks are not cancelled either (see `Dispatch chunk size` in [Operational parameters](#operational-parameters)).

## Watermark contract

The invariant maintained across all ticks:

> `scanLowerBound ≤ min(@timestamp of any rule-event not yet marked in .alert-actions)`

`eventWatermark` is written to Task Manager state only via the returned `RunResult`. If the TM timeout elapses before `run()` returns, TM discards the state write entirely — the watermark freezes. The soft deadline (`TICK_DEADLINE_MARGIN_MS`, 15 s before the task timeout, `getTickDeadlineMs`) ensures the pipeline always stops and returns a safe `RunResult` well within the TM window.

### Stuck-watermark escape hatch

Transient halts (`aborted` and `commit_failed`) and unhandled step errors (`DISPATCH_STEP_FAILED`, caught at the `DispatcherTaskRunner` boundary and surfaced via `taskRunError`) never increment `stuckTicks` or trigger the escape hatch — they hold `eventWatermark` (bounded by the `24h` transient-failure streak; thrown ticks are not bounded) while `backoffTicks` paces retries (`10 s → 20 s → 40 s → 60 s`). Any non-transient tick, and any `aborted` tick in which `DispatchStep` concluded at least one group, resets `backoffTicks` to `0`. A scan that keeps timing out on a dense slice is not escape-hatched either: the adaptive scan window halves it until it fits within the soft deadline.

If the watermark does not advance for `STUCK_TICK_LIMIT` consecutive **non-transient** ticks (default 10: ~50 s when each tick fails fast, up to ~10 min when each runs to the soft deadline), the dispatcher:

1. Logs `DISPATCHER_WATERMARK_STUCK` at error level.
2. Force-records the fetched batch's alerts as `unmatched` in `.alert-actions` so the content-addressed dedup mark moves past them.
3. Advances `nextWatermark` to `max(truncationEdge, eventWatermark)` on a truncated batch (with an `Invalid Date` guard so corrupt timestamps clamp to `eventWatermark` without skipping the deferred tail) or `input.windowEnd` otherwise.
4. Resets `stuckTicks` and `backoffTicks` to `0` (or, if the `bulkIndexDocs` write throws or rejects every item, logs `DISPATCHER_ESCAPE_HATCH_WRITE_FAILED`, holds `eventWatermark`, resets `stuckTicks` to `0`, and increments `backoffTicks`).

On a completed truncated scan where more than `dispatcher.run.alerts.max` alerts share a single `@timestamp`, the fetched batch was already evaluated by `DispatchStep` before `escapeStuckWatermark` writes terminal `unmatched` marks for any remaining unrecorded series in that batch.

If no alerts were fetched on a non-transient stuck tick (the scan was rejected with `inline_stats_too_large`), there is nothing to mark. While watermark lag is within `PRE_FETCH_STUCK_ADVANCE_LAG_MS` (one max scan window), the hatch holds the watermark, logs `DISPATCHER_ESCAPE_HATCH_PRE_FETCH_STUCK`, and resets `stuckTicks` and `backoffTicks` so the scan can recover. Once lag exceeds that threshold, it logs `DISPATCHER_ESCAPE_HATCH_PRE_FETCH_FORCED_ADVANCE` and advances to `windowEnd` anyway — unread events in that window are skipped so the dispatcher cannot stall forever. Both logs include the tick's `halt_reason`.

#### `inline_stats_too_large` recovery timeline (on-call reference)

When cardinality exceeds the Serverless INLINE STATS sub-plan cap (~20.4 MB), the dispatcher enters the pre-fetch stuck path. Every failing tick logs `DISPATCHER_INLINE_STATS_TOO_LARGE` with the scanned window, the held watermark, and its lag. Holding the watermark does not shrink the query: `.alert-actions` rows are only lower-bounded by `windowStart`, so the error persists until cardinality drops.

| Phase | Ticks | Wall clock (~5 s/tick) | Logs |
|-------|-------|------------------------|------|
| Stuck accumulation | 1–9 | ~0–45 s | `DISPATCHER_INLINE_STATS_TOO_LARGE` only |
| First hatch fire (lag ≤ 15 min) | 10 | ~50 s | `DISPATCHER_ESCAPE_HATCH_PRE_FETCH_STUCK` (`halt_reason: inline_stats_too_large`) — counter resets, watermark held |
| Hatch fires again every 10 stuck ticks while lag ≤ 15 min | 20, 30, … | grows | same |
| First force-advance (lag > 15 min on a hatch-firing tick) | ~190 | ~15–16 min after freeze | `DISPATCHER_ESCAPE_HATCH_PRE_FETCH_FORCED_ADVANCE` — watermark advances to `windowEnd`, i.e. by `MAX_WINDOW_MINUTES − OVERLAP_WINDOW_MINUTES` (5 min); unread events skipped |
| Steady state while the error persists | every ~60 | every ~5 min | same force-advance; lag oscillates between ~10 and ~16 min; no alerts dispatched   |

Alerts in the skipped window are **not dispatched** (accepted data loss). Once the query succeeds again, the dispatcher catches up normally from `eventWatermark − OVERLAP_WINDOW_MINUTES`. The root fix is reducing cardinality or splitting the INLINE STATS query.

## Delivery guarantees and limits

- Delivery is effectively at-least-once. `DispatchStep` records each chunk right after it returns, so an abort leaves no scheduled chunk unrecorded; a crash, or a commit write that fails, re-delivers at most the chunk in flight. Records not yet searchable can still be delivered again (see `refresh: false` below). A failed commit write stops scheduling for the rest of the tick, which halts `commit_failed`. When the first commit (the series with no group to dispatch) fails, nothing is scheduled. A commit with only some records rejected logs `DISPATCH_COMMIT_DEGRADED` and scheduling continues.
- An aborted tick keeps its progress: concluded series get their `fire` / `suppress` / `unmatched` records, so the next scan does not return them, and `ApplyAlreadyNotifiedStep` drops the (group, alert) pairs whose `notified` record covers their content.
- Commits use `refresh: false`: records become searchable only after the next `.alert-actions` refresh, which depends on the deployment's refresh settings (`index.refresh_interval`: 1 s by default, 5 s on Serverless, where a QA probe measured records up to about 5.2 s from commit to searchable while the index was being written). The next tick can start right after one that ran to its deadline, so its guard query can run before the previous tick's last commits are searchable. Each tick re-reads the last `OVERLAP_WINDOW_MINUTES` (10) of events, so any record of the previous tick that is not searchable yet when the next tick queries can be delivered again, whether that tick completed or aborted. In practice this exposes the last commits of the previous tick.
- Destination handlers should therefore be idempotent.
- Workflow destinations are scheduled in `DISPATCH_CHUNK_SIZE` (250) batches via `bulkScheduleWorkflow`, not per-group `pLimit(3)`.
- The alert query is capped at `xpack.alerting_v2.dispatcher.run.alerts.max` (default 10 000) rows per run. A truncated tick advances the watermark only to the last returned row's timestamp; the deferred tail is scanned next tick.
- Sustained backlog is drained over multiple ticks at up to `MAX_WINDOW_MINUTES − OVERLAP_WINDOW_MINUTES` minutes per tick.
- Per-tick observability is emitted at `debug` level: `halt_reason`, `watermark_lag_ms`, `window_span_ms`, `truncated`, `alert_count`, `stuck_ticks`, `backoff_ticks`, `window_shrink_level`.
- A truncated alert scan is also visible at `warn` level and as a metric: `FetchAlertsStep` logs `DISPATCHER_ALERT_SCAN_TRUNCATED` (`alerts.max`, truncation edge, window bounds) on every truncated tick and increments the `kibana.alerting_v2.dispatcher.alert_scan_truncated.count` counter (no attributes). A sustained rate means the dispatcher is falling behind; alert on the counter rather than the log.

## When to add a new dispatcher step

Add a step when you need a new distinct phase in the action dispatch pipeline, especially when that phase:

- introduces new pipeline state
- must run in a specific order relative to suppression, grouping, or dispatch
- is reusable and understandable as a standalone responsibility

Do **not** add a step when:

- you only need a small change to an existing step's local behavior
- the change really belongs in the rule executor or director
- the change is only a new destination type within `DispatchStep`

## Creating a new dispatcher step

### Step 1: Create the step class

```typescript
import { injectable } from 'inversify';
import type {
  Alert,
  DispatcherPipelineState,
  DispatcherStep,
  DispatcherStepOutput,
} from '../types';
import type { LoggerServiceContract } from '../../services/logger_service/logger_service';

@injectable()
export class MyNewStep implements DispatcherStep {
  public readonly name = 'my_new_step';

  constructor(@inject(LoggerServiceToken) private readonly logger: LoggerServiceContract) {}

  public async execute(state: Readonly<DispatcherPipelineState>): Promise<DispatcherStepOutput> {
    // Every state VO has an `empty()` null object, so steps never null-check state fields.
    const { scan = AlertScan.empty() } = state;
    if (scan.isEmpty()) {
      this.logger.debug({ message: `[${this.name}] No alerts available` });
      return { type: 'continue' };
    }

    const myResult = await this.doSomething(scan.alerts);

    return {
      type: 'continue',
      data: { myNewMetadata: myResult },
    };
  }

  private async doSomething(_alerts: readonly Alert[]): Promise<string> {
    return 'ok';
  }
}
```

The pipeline hands each step a logger already labelled with the step name and the tick's `task_id`, so keep messages static and put anything variable in labels instead.

### Step 2: Extend pipeline state if needed

If the step produces new state, add a field to `DispatcherPipelineState` in `types.ts`. Prefer a value object (a class under `state/` with a private constructor and static factories, like `AlertScan` or `DispatchPlan`) when the new state groups related data or carries behavior; a plain field is fine for a single scalar or pass-through array:

```typescript
export interface DispatcherPipelineState {
  readonly input: DispatcherPipelineInput;
  readonly scan?: AlertScan;
  readonly suppressions?: SuppressionIndex;
  readonly triage?: AlertTriage;
  readonly rules?: RuleCatalog;
  readonly policies?: PolicyCatalog;
  readonly matched?: MatchedPair[];
  readonly groups?: ActionGroup[];
  readonly plan?: DispatchPlan;
  readonly outcome?: DispatchOutcome;
  readonly myNewMetadata?: string;
}
```

### Step 3: Export and bind in order

Export the step from `steps/index.ts`, then register it in `setup/bind_dispatcher_executor.ts` where it should execute.

```typescript
import { MyNewStep } from '../lib/dispatcher/steps';

bind(DispatcherExecutionStepsToken).to(FetchAlertsStep).inSingletonScope();
bind(DispatcherExecutionStepsToken).to(MyNewStep).inSingletonScope();
bind(DispatcherExecutionStepsToken).to(FetchSuppressionsStep).inSingletonScope();
```

Binding order is execution order.

### Step 4: Add focused tests

```typescript
import { MyNewStep } from './my_new_step';
import {
  createAlert,
  createDispatcherPipelineState,
  createStepLogger,
} from '../fixtures/test_utils';

describe('MyNewStep', () => {
  it('adds state when alerts exist', async () => {
    const step = new MyNewStep();

    const result = await step.execute(
      createDispatcherPipelineState({
        alerts: [createAlert({ rule_id: 'rule-1' })],
      }),
      createStepLogger()
    );

    expect(result.type).toBe('continue');
    if (result.type !== 'continue') return;
    expect(result.data).toMatchObject({ myNewMetadata: 'ok' });
  });
});
```

To assert on log output, pass `createLoggerService().loggerService` instead and inspect its `mockLogger`.

## Adding a new destination type

If you are not adding a new pipeline phase, but instead want to support a new delivery target, start with:

- `types.ts` to extend `ActionPolicyDestination`
- `steps/dispatch_step.ts` to add the new dispatch branch
- any saved object / route validation that defines allowed destinations

Current production delivery is workflow-based. `DispatchStep` uses the policy API key to craft a fake request, prefetches workflows with `getWorkflowsByIdsForRequests`, and schedules them through `bulkScheduleWorkflow` on the request-scoped workflows management client (`getClient(request)`).

Workflow delivery requires an active Enterprise (or trial) license. When the license does not allow action policies, `DispatchStep` schedules no workflow and records one `license_not_supported` failure per (group, workflow destination), which it emits as `dispatch_failed` events. Every other step runs unchanged, so `.alert-actions` still receives the same `fire` / `suppress` / `notified` / `unmatched` docs and throttling, deduplication, and watermark behavior match a licensed cluster.

## Testing

Useful coverage points:

- `steps/*.test.ts` for step-local behavior
- `execution_pipeline.test.ts` for ordering and halt semantics
- `dispatcher.test.ts` for service-level behavior
- `queries.test.ts` for ES|QL generation

## Safe contribution guidelines

- Keep side effects concentrated in `DispatchStep`. Earlier steps should mostly classify and shape data.
- Do not mutate existing state objects in place; return new partial state instead.
- If you add new action semantics, verify both the query side (`queries.ts`) and the write side (`SeriesLedger` and `DispatchStep`).
- If you change grouping or throttling identity, treat it as a behavioral change that needs explicit tests because it affects future deduplication.

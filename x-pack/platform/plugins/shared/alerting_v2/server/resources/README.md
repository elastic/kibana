# Elasticsearch resources

This folder defines the managed Elasticsearch resources for alerting v2:

- data streams with explicit mappings and data stream lifecycle
- ES|QL views layered over those streams
- the startup registration path that initializes them at plugin start

If you change stored document shape, retention behavior, or ES|QL views, this folder is part of the change.

## What this folder owns

| Area | Files |
| --- | --- |
| Datastream definitions | `datastreams/alert_events.ts`, `datastreams/alert_actions.ts` |
| Ingest timestamp pipeline | `datastreams/ingest_timestamp_pipeline.ts` |
| Datastream registration | `datastreams/register.ts` |
| ES\|QL view definitions | `esql_views/` |
| Startup initialization | `register_resources.ts` |

`register_resources.ts` registers datastreams and ES|QL views, then asks `ResourceManager` to start initialization during plugin start.

Initialization runs in the background and retries transient Elasticsearch errors with `STARTUP_RETRY_POLICY` (`lib/services/retry_service/retry_policies.ts`): full jitter backoff from 1s, capped at 30s, for 12 retries. That is about 2 minutes on average and 4 at most, enough to survive the Elasticsearch unavailability seen during rollouts. Permanent errors (e.g. an invalid mapping) fail the resource at once. While a resource initializes:

- the rule executor and the dispatcher wait for it, and stop waiting when Task Manager cancels the run or the dispatcher tick deadline passes;
- the alert action and alert event clients do not wait: they fail at once with a retryable 503 `ALERTING_NOT_READY`. The alert event client waits only when the caller passes an abort signal, as the Create Alert and Create Signal workflow steps do, so the caller can stop the wait.

A resource that failed does not answer with `ALERTING_NOT_READY`: the clients and the wait fail with the error it failed with.

Writes require a data stream (`require_data_stream`), so a write that arrives before the index template exists is rejected instead of creating a plain index.

## Design principles

| Topic | Behavior |
| --- | --- |
| Append-only storage | Both streams are written as immutable history; consumers derive state from history rather than in-place updates. |
| Strict mappings | Both data streams use `dynamic: false`. Only declared fields are indexed. |
| Runtime schema alignment | Zod schemas mirror the intended application-level document shape. |
| Versioned evolution | Datastream resources carry a version; bump it when template changes require rollover. |
| ES-owned `@timestamp` | Each stream has a versioned ingest pipeline wired as `index.final_pipeline` that sets `@timestamp` from `_ingest.timestamp` when the document does not carry one. Writers omit `@timestamp`; only the public alert events API passes a caller-supplied value through. |
| Backward compatibility | Existing fields may not be removed, renamed, or have incompatible type changes. |

## The two core streams

### `.rule-events`

Purpose: append-only rule events produced by the rule executor.

This stream is the durable history of rule evaluation.

| Field | ES type | Notes |
| --- | --- | --- |
| `@timestamp` | `date` | When the document was indexed; set by ES via the final pipeline. |
| `scheduled_timestamp` | `date` | When the rule run was scheduled. |
| `rule.id` | `keyword` | Rule identifier. |
| `rule.version` | `long` | Rule version at execution time. |
| `config.type` | `keyword` | The kind of config that produced an event with no rule, such as `external_source`. Not the vendor; the vendor stays on `source`. See [`config.type` naming](#configtype-naming). The `config` object is optional, but when it is set, `type`, `id`, and `version` are all required. Mapped in v13. |
| `config.id` | `keyword` | The id of that config. Mapped in v13. |
| `config.version` | `long` | The config version in effect when the event was created, a positive integer. Configs without versioning write `1`. Mapped in v13. |
| `group_hash` | `keyword` | Per-rule series identity. |
| `data` | `flattened` | ES\|QL row payload. |
| `status` | `keyword` | `breached`, `recovered`, or `no_data`. |
| `source` | `keyword` | Origin marker. |
| `type` | `keyword` | `signal` or `alert`. |
| `alert.id` | `keyword` | Alert id for alert-type events. |
| `alert.status` | `keyword` | `inactive`, `pending`, `active`, or `recovering`. |
| `alert.status_count` | `long` | Consecutive count within the current alert status. |
| `episode.id`, `episode.status`, `episode.status_count` | `alias` | Aliases of the `alert.*` fields, so queries on the pre-v8 names keep working. Aliases are not stored in `_source` and cannot be written. |
| `severity` | `keyword` | Optional. Best-effort severity extracted from the ES\|QL `severity` column on breached events. One of `info`, `low`, `medium`, `high`, `critical`. |
| `routing.tags` | `keyword` | Optional, `ignore_above: 128`. Action-policy routing tags, nested under `routing`. Top-level so events with no `rule` object can set it. Mapped in v11. `createAlertEvent` writes them when the caller sends `routing.tags`. The rule executor copies `metadata.routing_tags` onto new alert-kind events when the rule has routing tags. The dispatcher matches `routing.tags` from the latest event, and falls back to the rule's `metadata.routing_tags` when that event has none. A rule-less alert has no rule to fall back to, so it matches a tag policy only when the event carries `routing.tags`. |
| `reason` | `keyword` | Optional, `ignore_above: 1024`. The rule's `reason` template rendered against the query row. Only set on `breached` events built from a query row, at most 1,024 characters (`MAX_REASON_TEMPLATE_LENGTH`), so every reason is indexed and ES\|QL reads it in full. The `ignore_above` only guards against a longer value making Elasticsearch reject the whole event. |
| `reason.text` | `text` | Sub-field of `reason` for full-text search by words (`match`, or `MATCH(reason.text, "...")` in ES\|QL). Mapped in v12. |

Writers:

- `lib/rule_executor/steps/store_alert_events.ts`
- `lib/alert_events_client/alert_events_client.ts` (`createAlertEvent`)

Readers:

- `lib/director/queries.ts`
- `lib/dispatcher/queries.ts`
- UI and APIs that surface alert history / episodes

Runtime schema: `alertEventSchema` in `datastreams/alert_events.ts`

#### `config.type` naming

A `config.type` value:

- Represents a domain-level concept.
- Uses lowercase snake_case. The schema enforces `^[a-z][a-z0-9_]*$`, up to 128 characters.
- Remains stable across implementation changes.
- Is meaningful to users querying the data through Discover.
- Is independent of the underlying persistence mechanism, such as a saved object type.
- Uniquely identifies the configuration kind across producers.

| Good | Avoid |
| --- | --- |
| `external_source` | `alerting_external_source` |
| `anomaly_detector` | `ml_saved_object_v2` |
| `workflow` | `workflow_so` |
| `significant_event` | `observability_plugin_config` |

### `.alert-actions`

Purpose: append-only action history for alerts and notification groups.

This stream is the dispatcher's durable memory and also stores user/system actions such as acknowledgement or snoozing.

| Field | ES type | Notes |
| --- | --- | --- |
| `@timestamp` | `date` | Action time; stamped by ES via the final pipeline. |
| `last_series_event_timestamp` | `date` | Timestamp of the related series event. |
| `expiry` | `date` | Optional expiry for temporary actions such as snooze. |
| `actor.type` | `keyword` | `user`, or `internal` for writes made by Kibana itself (e.g. the dispatcher). |
| `actor.profile_uid` | `keyword` | User profile uid of a `user` actor. Absent for `internal` actors and for users without a resolvable profile. |
| `action_type` | `keyword` | `fire`, `suppress`, `notified`, `ack`, `deactivate`, and related values. |
| `group_hash` | `keyword` | Series identity. |
| `alert_id` | `keyword` | Optional episode scope. Null for series-level actions such as `snooze`. Named `episode_id` before v8. |
| `alert_status` | `keyword` | Optional episode status captured with the action. Named `episode_status` before v8. |
| `rule_id` | `keyword` | Rule identifier. |
| `tags` | `keyword` | Tag set of a `tag` action. |
| `assignee_uid` | `keyword` | User profile uid set by an `assign` action; null when unassigned. |
| `action_group_id` | `keyword` | Action group of a `notified` record. With `alert_id`, the key read by throttling and the already-notified lookup. |
| `source` | `keyword` | Origin marker. |
| `reason` | `text` | Human-readable explanation. |

Writers:

- `lib/dispatcher/steps/dispatch_step.ts` (with `lib/dispatcher/steps/utils/series_ledger.ts`)
- `lib/dispatcher/dispatcher.ts` (`unmatched` records written by the stuck-watermark escape hatch)
- alert action routes under `server/routes/alert_actions/`

Readers:

- `lib/dispatcher/queries.ts`
- alert action clients and APIs

Runtime schema: `alertActionSchema` in `datastreams/alert_actions.ts`

## Alert action taxonomy

`action_type` is the main vocabulary carried by `.alert-actions`. In practice the current system writes two broad categories of actions.

### User or API initiated actions

These actions are created through the alert action routes and clients. They change how later dispatcher runs interpret an alert or episode.

| Action type | Written by | Meaning |
| --- | --- | --- |
| `ack` | User/API | Marks an alert or episode as acknowledged. |
| `unack` | User/API | Clears a previous acknowledgement. |
| `snooze` | User/API | Temporarily suppresses notification handling, usually with an expiry. |
| `unsnooze` | User/API | Clears an active snooze. |
| `deactivate` | User/API | Disables the alert or episode from active notification handling. |
| `activate` | User/API | Reverses a previous deactivation. |
| `assign` | User/API | Sets the episode's assignee (`assignee_uid`, null to unassign). The latest `assign` wins. Not read by the dispatcher. |
| `tag` | User/API | Replaces the episode's tags with the given set (`tags`). The latest `tag` wins. Not read by the dispatcher. |

### Dispatcher outcome actions

These actions are written by `DispatchStep` to record what the dispatcher decided during a run, after each dispatch chunk (and `unmatched`, by the escape hatch in `dispatcher.ts`). `fire`, `suppress` and `unmatched` are written for a series only once every action group holding one of its alerts has concluded, because one of these records hides every event of the series up to its `last_series_event_timestamp`.

| Action type | Written by | Meaning |
| --- | --- | --- |
| `fire` | Dispatcher | The series was dispatched in this run, or its content was already notified by an earlier run. Series-level: no `alert_id`. |
| `notified` | Dispatcher | The action group concluded for this alert: its workflows were scheduled, or their scheduling failed (reported as a `dispatch_failed` event, not retried). Written once per (`action_group_id`, `alert_id`) right after the dispatch chunk, with `last_series_event_timestamp` set to the alert's event time. Used for throttling and to skip content an aborted tick already handled. Records written before this carry no `alert_id`. |
| `suppress` | Dispatcher | The series was intentionally not fired in this run, for example because a user action (ack, snooze, deactivate), a maintenance window or throttling held it back. Series-level: no `alert_id`. |
| `unmatched` | Dispatcher | The series stayed dispatchable but matched no enabled action policy. Also written by the stuck-watermark escape hatch for every alert of a window it skips. Series-level: no `alert_id`. |

### Why both `fire` and `notified` exist

The dispatcher records both per-series and per-group outcomes:

- `fire` means the series reached the dispatch stage. It carries no `alert_id`, and the scan uses it to skip the series on later ticks
- `notified` means an action group concluded for one alert (scheduled, or failed to schedule), keyed by (`action_group_id`, `alert_id`). It is the durable record that throttling and the already-notified guard read; whether a workflow actually ran is in the `dispatched` / `dispatch_failed` events

That distinction is why `.alert-actions` stores both series-scoped and action-group-scoped fields.

## ES|QL views

The views below are defined in `esql_views/` but not registered: `getEsqlViewDefinitions()` in `esql_views/register.ts` returns an empty list, so Kibana does not create them. Once registered, a failed view does not block Kibana startup or alerting tasks: the rule executor and the dispatcher wait only for the resources they name (`ResourceManager.waitForResources()`), and neither depends on a view. This lets Kibana run on clusters without ES|QL view support.

| Key | View name | Summary |
| --- | --- | --- |
| `view:rule-events` | `$.rule-events` | Direct view of `.rule-events` |
| `view:alert-actions` | `$.alert-actions` | Direct view of `.alert-actions` |
| `view:alert-episodes` | `$.alert-episodes` | Episode-oriented projection over rule events |

Definitions live in `esql_views/`. The richest example is `esql_views/alert_episodes.ts`.

### `$.alert-episodes` cardinality bound

Its `INLINE STATS ... BY episode.id` grows with total episode count, so the definition starts with `WHERE @timestamp > NOW() - 90 days`. Do not remove it: an unbounded scan exceeds the ES|QL sub-plan size limit (~20.4 MB) and returns a non-retryable HTTP 400 (`sub-plan execution results too large`).

## Changing a datastream schema safely

Schema evolution must be backward compatible.

Allowed changes:

- adding a new optional field
- adding new application-side parsing for an existing optional field
- creating a new optional view over existing data

Disallowed changes:

- removing or renaming existing fields
- changing field types incompatibly
- making an existing optional field required

### Change recipe

1. Update the datastream mapping in `datastreams/alert_events.ts` or `datastreams/alert_actions.ts`.
2. Update the corresponding Zod schema in the same file.
3. Bump the corresponding datastream version constant when the template change requires rollover.
4. Update writers and readers that need to understand the new field.
5. Update the relevant README if the field changes the architecture or contributor mental model.

## Example: adding a new optional alert event field

If you add a new optional field to `.rule-events`, the minimum change set is usually:

- `datastreams/alert_events.ts` for the mapping
- `datastreams/alert_events.ts` for `alertEventSchema`
- the writer in the rule executor or director
- any reader in dispatcher / UI / route code that consumes the field

That keeps stored schema, runtime validation, and application code aligned.

## Lifecycle and retention

Both streams use data stream lifecycle (DSL), not ILM. Rollover follows the Elasticsearch DSL defaults. `.alert-actions` has no DSL retention; a cleanup task deletes its dispatcher docs instead (see below).

`.rule-events` retention is set in `kibana.yml`:

| Setting | Default | Notes |
| --- | --- | --- |
| `xpack.alerting_v2.retention.ruleEvents.enabled` | `false` | |
| `xpack.alerting_v2.retention.ruleEvents.dataRetention` | `90d` | Units `d`, `h`, `m`, `s` or `ms` (no `w`). Minimum `30d`. |

`DatastreamInitializer` applies the `.rule-events` lifecycle with `PUT _data_stream/.rule-events/_lifecycle` on every startup (`manageLifecycle: true`), because `@kbn/data-streams` only updates it on a template version bump. Changes take effect on restart, disabling retention removes `data_retention`, and any retention set by hand on `.rule-events` is overwritten. `.alert-actions` is left untouched. A failed update fails the stream's initialization, so a previous, retention is never silently kept.

The lifecycle and the `index.final_pipeline` and `index.auto_expand_replicas` settings of existing backing indices are only written when the deployed index template version (`_meta.version`) is not newer than the Kibana's own. During a rolling upgrade or after a rollback, an older Kibana leaves them as a newer Kibana set them, and its own retention config is not applied until it runs the same or a newer version. Bump the data stream version whenever a code change affects the lifecycle or these settings.

Caveats:

- An active episode that stops getting new events expires once its last event is older than the window, with no recovery event or notification. This happens for rules using `no_data: ignore` with manual, condition or query recovery, and for rules that are disabled or keep failing.
- Retention applies to the whole stream, not per rule, source or space. Significant Events shares this stream.
- DSL deletes whole backing indices measured from rollover, so documents can live a little longer than the window.

### `.alert-actions` cleanup

The `alerting_v2:alert_actions_cleanup` task runs daily and deletes the dispatcher's bookkeeping docs (`action_type` of `fire`, `suppress` or `unmatched`) older than the retention. All other action types, including user actions and `notified`, are kept.

| Setting | Default | Notes |
| --- | --- | --- |
| `xpack.alerting_v2.retention.alertActions.dispatcher.enabled` | `false` | When `false`, the task is removed at startup. |
| `xpack.alerting_v2.retention.alertActions.dispatcher.dataRetention` | `90d` | Minimum `1d`. |

Deleted docs only free disk space once their segments merge.

### Alert deletion

The `alerting_v2:alert_deletion` task deletes whole alerts in one space: every `.rule-events` doc with the alert's `alert.id` and every `.alert-actions` doc with its `alert_id`. An alert is selected by its latest `alert.status` (`internal` source only):

- `pending`, `active` or `recovering`, with its first event older than the active threshold
- `inactive`, with its last event older than the inactive threshold

The task pages through alerts in the space 500 at a time, then runs a delete-by-query throttled to 1,000 docs/s for each page: `.alert-actions` first, then `.rule-events`. It waits for each delete-by-query before moving on. Each run works for about a minute, then saves its place in task state and runs again, so a large cleanup spans several runs. Only one cleanup runs per space at a time.

Each run sets `kibana.task.data.alert_deletion` (`space_id`, `mode`, `status`, `alerts_deleted`, `started_at`) on its event log doc. `status` is `in_progress`, `completed` or `failed`. A finished or failed cleanup writes one audit event (`alerting_v2_alert_delete`). Transient Elasticsearch errors don't fail a cleanup: it keeps its progress and resumes a minute later, and a delete-by-query task that disappears (for example after a node restart) is started again. A cleanup that hasn't finished after a day fails. On failure the delete-by-query is cancelled, alerts already deleted stay deleted, and `alerts_deleted` counts only completed pages.

`.alert-actions` docs without an `alert_id` (series-level actions) are not deleted.

## Related server code

| Area | Role |
| --- | --- |
| `lib/services/resource_service/` | Resource registration and initialization orchestration |
| `lib/rule_executor/steps/store_alert_events.ts` | Writes `.rule-events` |
| `lib/dispatcher/steps/dispatch_step.ts` | Writes `.alert-actions` |
| `lib/dispatcher/queries.ts` | Reads from `.rule-events` and `.alert-actions` |
| `lib/director/queries.ts` | Reads latest alert state from `.rule-events` |

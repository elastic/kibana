/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERT_ACTION_NO_OP_CODE,
  INVALID_ALERT_STATE_TRANSITION_CODE,
  RULE_NOT_FOUND_CODE,
} from '@kbn/alerting-v2-schemas';

/**
 * This file hosts two distinct catalogs:
 *
 * - {@link ALERTING_ERROR_CODES} — codes that travel out over HTTP. Part
 *   of the public API contract; see the README at
 *   `x-pack/platform/plugins/shared/alerting_v2/server/lib/errors/README.md`
 *   for status / details shape per code.
 * - {@link ALERTING_LOG_CODES} — codes attached to `logger.error(...)` /
 *   `logger.warn(...)` calls for fire-and-forget failure paths (degraded but
 *   recoverable). Stable identifiers for log-based monitoring; never
 *   serialized into HTTP responses.
 *
 * Both catalogs treat renaming or removing a code as a breaking change to
 * downstream consumers (API clients in one case, observability tooling in
 * the other). Adding new codes is backwards compatible.
 */
export const ALERTING_ERROR_CODES = {
  // ────────────────────────── Rules ──────────────────────────
  /** A rule with the given identifier does not exist. */
  RULE_NOT_FOUND: RULE_NOT_FOUND_CODE,
  /** A rule with the given identifier already exists. */
  RULE_ALREADY_EXISTS: 'RULE_ALREADY_EXISTS',
  /** A rule was modified by another writer since it was loaded. */
  RULE_VERSION_CONFLICT: 'RULE_VERSION_CONFLICT',
  /** The submitted rule body failed schema validation. */
  INVALID_RULE_DATA: 'INVALID_RULE_DATA',
  /** A registered artifact's `data` failed its type-specific schema validation. */
  INVALID_ARTIFACT_DATA: 'INVALID_ARTIFACT_DATA',
  /** `state_transition` cannot be applied to the rule's `kind`. */
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  INVALID_STATE_TRANSITION_CONFIG: 'INVALID_STATE_TRANSITION_CONFIG',
  /** A signal rule's merged shape violates signal constraints. */
  INVALID_SIGNAL_RULE: 'INVALID_SIGNAL_RULE',
  /** An alert rule's merged shape is missing a required lifecycle object. */
  INVALID_ALERT_RULE: 'INVALID_ALERT_RULE',
  /**
   * A rule's merged shape has a `recovery` or `no_data` block that does not
   * compose with its `query`.
   */
  INVALID_RULE_QUERY_CONFIG: 'INVALID_RULE_QUERY_CONFIG',
  /** A rule's `reason.template` is not a valid template. */
  INVALID_REASON_TEMPLATE: 'INVALID_REASON_TEMPLATE',
  /**
   * A by-query bulk operation was submitted with `force: true` and the filter
   * matched more resources than a single request may process. Rejected before
   * any resource is mutated so the caller sees an all-or-nothing outcome (no
   * partial execution) — the caller must narrow the filter or split the
   * operation into multiple requests.
   */
  BULK_QUERY_MATCH_LIMIT_EXCEEDED: 'BULK_QUERY_MATCH_LIMIT_EXCEEDED',
  /**
   * A builder rule's query was changed without explicitly clearing
   * `metadata.builder`. The transition to ES|QL mode must be explicit.
   */
  BUILDER_TYPE_NOT_CLEARED: 'BUILDER_TYPE_NOT_CLEARED',
  /** `metadata.builder.type` is not a registered builder. */
  BUILDER_TYPE_UNKNOWN: 'BUILDER_TYPE_UNKNOWN',
  /** PUT body changed a field flagged as immutable. */
  IMMUTABLE_FIELDS_CHANGED: 'IMMUTABLE_FIELDS_CHANGED',
  /** Filter expression is not valid KQL. */
  INVALID_FILTER_SYNTAX: 'INVALID_FILTER_SYNTAX',
  /** Filter expression referenced an unknown field. */
  INVALID_FILTER_FIELD: 'INVALID_FILTER_FIELD',
  /** Filter expression used an unsupported KQL function. */
  UNSUPPORTED_FILTER_FUNCTION: 'UNSUPPORTED_FILTER_FUNCTION',
  /** The rule's `schedule.every` is shorter than the configured minimum interval. */
  SCHEDULE_INTERVAL_TOO_SHORT: 'SCHEDULE_INTERVAL_TOO_SHORT',
  /** Scheduling the rule would exceed the configured maximum rule runs per minute. */
  MAX_SCHEDULES_PER_MINUTE_EXCEEDED: 'MAX_SCHEDULES_PER_MINUTE_EXCEEDED',
  /**
   * A bulk operation persisted the rule saved object, but the paired Task
   * Manager call failed, leaving the rule's task state diverged from its saved object.
   * The saved-object change already committed; this entry flags the drift so the client
   * can detect and (optionally) retry.
   */
  TASK_MANAGER_DRIFT: 'TASK_MANAGER_DRIFT',
  /** A manual "run now" was requested for a disabled rule (it has no executor task to run). */
  RULE_DISABLED: 'RULE_DISABLED',
  /** A manual "run now" was requested for a rule whose executor task is already running. */
  RULE_ALREADY_RUNNING: 'RULE_ALREADY_RUNNING',
  /** A manual "run now" raced with another writer updating the executor task; retry. */
  RULE_RUN_CONFLICT: 'RULE_RUN_CONFLICT',
  /**
   * A manual "run now" failed for an unexpected reason (e.g. the executor task
   * is missing despite the rule being enabled). Catch-all for `runSoon` errors
   * that are not already-running or conflict.
   */
  RULE_RUN_ERROR: 'RULE_RUN_ERROR',
  /** A rule change-history event with the given identifier does not exist. */
  RULE_CHANGE_NOT_FOUND: 'RULE_CHANGE_NOT_FOUND',
  /**
   * The rule change-history data stream is not initialized (or change history
   * is disabled), so history cannot be read.
   */
  RULE_CHANGE_HISTORY_UNAVAILABLE: 'RULE_CHANGE_HISTORY_UNAVAILABLE',

  // ────────────────────── Rule templates ─────────────────────
  /** A rule template with the given identifier does not exist. */
  RULE_TEMPLATE_NOT_FOUND: 'RULE_TEMPLATE_NOT_FOUND',

  // ────────────────────── Action policies ────────────────────
  /** An action policy with the given identifier does not exist. */
  ACTION_POLICY_NOT_FOUND: 'ACTION_POLICY_NOT_FOUND',
  /** An action policy with the given identifier already exists. */
  ACTION_POLICY_ALREADY_EXISTS: 'ACTION_POLICY_ALREADY_EXISTS',
  /** An action policy was modified by another writer since it was loaded. */
  ACTION_POLICY_VERSION_CONFLICT: 'ACTION_POLICY_VERSION_CONFLICT',
  /** The submitted action policy body failed schema validation. */
  INVALID_ACTION_POLICY_DATA: 'INVALID_ACTION_POLICY_DATA',
  /** A user-supplied date string failed ISO-8601 parsing. */
  INVALID_DATE_STRING: 'INVALID_DATE_STRING',
  /**
   * A delete could not queue the action policy's API key for invalidation, so
   * the policy was left in place rather than deleted. The single delete throws
   * it; bulk delete reports it per item.
   */
  API_KEY_INVALIDATION_FAILED: 'API_KEY_INVALIDATION_FAILED',
  /**
   * The current license does not support action policies. Action policies
   * dispatch to Workflows, which require an active Enterprise license, so
   * create / update / upsert / enable are rejected. Reading, disabling,
   * snoozing and deleting existing policies stay available.
   */
  ACTION_POLICY_LICENSE_NOT_SUPPORTED: 'ACTION_POLICY_LICENSE_NOT_SUPPORTED',
  /**
   * An action policy was written with a user-created Cloud API key (a raw `essu_`
   * credential). Such a key has no key id and cannot be stored or used by the
   * dispatcher, so create / update / upsert / API key rotation are rejected.
   */
  ACTION_POLICY_CLOUD_API_KEY_NOT_SUPPORTED: 'ACTION_POLICY_CLOUD_API_KEY_NOT_SUPPORTED',
  /** A test notification targeted workflows that are not destinations of the action policy. */
  ACTION_POLICY_TEST_INVALID_DESTINATIONS: 'ACTION_POLICY_TEST_INVALID_DESTINATIONS',

  // ─────────────────────── External sources ────────────────────
  /** An external source with the given identifier does not exist. */
  EXTERNAL_SOURCE_NOT_FOUND: 'EXTERNAL_SOURCE_NOT_FOUND',
  /** An external source with the given identifier already exists. */
  EXTERNAL_SOURCE_ALREADY_EXISTS: 'EXTERNAL_SOURCE_ALREADY_EXISTS',
  /** An external source was modified by another writer since it was loaded. */
  EXTERNAL_SOURCE_VERSION_CONFLICT: 'EXTERNAL_SOURCE_VERSION_CONFLICT',
  /** The submitted external source body failed schema validation. */
  INVALID_EXTERNAL_SOURCE_DATA: 'INVALID_EXTERNAL_SOURCE_DATA',

  // ──────────────────────── Alert actions ────────────────────
  /**
   * The supplied `series_id` is not a well-formed series identifier: not
   * base64url, an unsupported version or an unparseable payload.
   */
  INVALID_SERIES_ID: 'INVALID_SERIES_ID',
  /**
   * No alert event matched the supplied `series_id` in the request's space
   * (this includes a series id minted for another space).
   */
  ALERT_EVENT_NOT_FOUND: 'ALERT_EVENT_NOT_FOUND',
  /**
   * No alert event matched the supplied `series_id` in the request's space.
   * Bulk-only refinement of `ALERT_EVENT_NOT_FOUND` that pins the miss to the
   * series (rather than a superseded episode) so a client can tell the two
   * apart per item.
   */
  ALERT_GROUP_NOT_FOUND: 'ALERT_GROUP_NOT_FOUND',
  /**
   * No alert event matched the supplied `alert_id`. On the legacy bulk
   * route it also covers a targeted `alert_id` superseded by a newer
   * episode of the group.
   */
  ALERT_EPISODE_NOT_FOUND: 'ALERT_NOT_FOUND',
  /**
   * The episode exists but is not the latest episode of its series. Lifecycle
   * actions (`activate` / `deactivate`) only accept the latest episode.
   */
  ALERT_EPISODE_NOT_LATEST: 'ALERT_NOT_LATEST',
  /**
   * The requested action is a no-op against the alert's current state machine:
   * `activate` / `deactivate` of an alert already in that lifecycle state,
   * `ack` / `unack` of an alert already on that side of acknowledgement, or
   * `unsnooze` of a series with no snooze in effect.
   */
  INVALID_EPISODE_STATE_TRANSITION: INVALID_ALERT_STATE_TRANSITION_CODE,
  /**
   * The requested action would write the value the alert already carries —
   * `assign` to the current assignee, `tag` with the current set, or `snooze`
   * with the expiry of the snooze already in effect. Distinct
   * from `INVALID_ALERT_STATE_TRANSITION` because no state machine is
   * involved: the write is simply identical to what is already recorded.
   */
  ALERT_ACTION_NO_OP: ALERT_ACTION_NO_OP_CODE,

  // ──────────────────── Rule doctor insights ─────────────────
  /** A rule doctor insight with the given identifier does not exist. */
  INSIGHT_NOT_FOUND: 'INSIGHT_NOT_FOUND',

  // ───────────────────────── Engine state ────────────────────
  /**
   * The alerting engine is administratively disabled via the
   * `alerting:v2:enabled` advanced setting. Emitted by every HTTP route
   * with status 503 before any route-specific work runs.
   */
  ALERTING_DISABLED: 'ALERTING_DISABLED',
  /**
   * An Elasticsearch resource the request needs (e.g. a data stream) is not
   * initialized yet, typically while Kibana is starting. Emitted with status
   * 503; the request can be retried.
   */
  ALERTING_NOT_READY: 'ALERTING_NOT_READY',

  // ──────────────────────────── Generic ──────────────────────
  /** Catch-all 5xx code when no domain-specific code applies. */
  INTERNAL_SERVER_ERROR: 'INTERNAL_SERVER_ERROR',
} as const;

export type AlertingV2ErrorCode = (typeof ALERTING_ERROR_CODES)[keyof typeof ALERTING_ERROR_CODES];

/**
 * Catalog of stable, machine-readable codes attached to `logger.error(...)` /
 * `logger.warn(...)` calls for fire-and-forget failure paths. These never
 * become part of an HTTP response — they exist so log-based monitoring can
 * group and alert on specific degraded code paths without parsing free-form
 * `message` strings.
 *
 * Naming convention: `<DOMAIN>_<WHAT_HAPPENED>`.
 *
 * The domain matches the subsystem that owns the failure, so an operator can
 * filter a whole area with a prefix: `ROUTES_*`, `RULE_*` (rule executor /
 * rules client), `DIRECTOR_*`, `DISPATCH_*`, `POLICY_*` / `ACTION_POLICY_*`,
 * `EXTERNAL_SOURCE_*`, `EXECUTION_HISTORY_*`, `EVENTS_*`, `STORAGE_*`,
 * `QUERY_*`, `RESOURCES_*`, `RETRY_*`, `MAINTENANCE_WINDOW_*`,
 * `SAVED_OBJECTS_*`, `AGENT_BUILDER_*`, `TASKS_*`, `TELEMETRY_*`.
 *
 * The suffix encodes the outcome, from a closed vocabulary:
 * - `warn` (degraded but continued): `_FAILED`, `_SKIPPED`, `_TIMED_OUT`,
 *   `_NOT_FOUND`, `_LOOKUP_FAILED`, `_DEGRADED`, `_INVALID`, `_UNMAPPED`.
 * - `error` (operation could not complete): `_FAILED`, `_UNAVAILABLE`,
 *   `_INVALID`, `_UNRECOVERABLE`.
 */
export const ALERTING_LOG_CODES = {
  // ─────────────────────────────── Dispatcher steps ──────────────────────
  /**
   * Hydrate alert data step: some alerts had no matching .rule-events row;
   * data will be absent for those alerts
   */
  HYDRATE_ALERT_DATA_STEP_MISSING_RULE_EVENTS_ROW:
    'HYDRATE_ALERT_DATA_STEP_MISSING_RULE_EVENTS_ROW',
  /**
   * Hydrate alert data step: a single alert's `data` exceeded the hydration
   * response size cap on its own, so it cannot be split further. The alert is
   * dispatched without `data`; matchers and payloads that read it see nothing.
   */
  HYDRATE_ALERT_DATA_STEP_OVERSIZED_DATA_SKIPPED: 'HYDRATE_ALERT_DATA_STEP_OVERSIZED_DATA_SKIPPED',
  /**
   * Hydrate alert data step: the tick's `data` budget was reached, so the
   * remaining series were deferred to the next tick and the watermark stops
   * before them. Sustained occurrences mean alert data is too wide for the
   * dispatcher to drain at the rate it is written.
   */
  HYDRATE_ALERT_DATA_STEP_TICK_BUDGET_REACHED: 'HYDRATE_ALERT_DATA_STEP_TICK_BUDGET_REACHED',
  /**
   * Fetch suppressions step: a suppressions query chunk returned the ES|QL row
   * limit, so rows past it were dropped. Alerts whose ack, snooze or
   * deactivate state was in the dropped rows may be dispatched.
   */
  FETCH_SUPPRESSIONS_STEP_ROW_LIMIT_REACHED: 'FETCH_SUPPRESSIONS_STEP_ROW_LIMIT_REACHED',
  // ──────────────── Action policy API key invalidation ───────────────
  /**
   * A delete refused to remove one or more action policies because their API
   * keys could not be queued for invalidation. Nothing was destroyed, so the
   * keys are still referenced and a retry can invalidate them — but the
   * pending-invalidation saved object store is failing writes and needs
   * attention.
   */
  ACTION_POLICY_DELETE_BLOCKED_BY_API_KEY_INVALIDATION:
    'ACTION_POLICY_DELETE_BLOCKED_BY_API_KEY_INVALIDATION',
  /**
   * A delete queued action policy API keys for invalidation and then failed
   * to remove the matching policies. The policies survive with keys that are
   * about to be invalidated, so they will stop being able to dispatch until
   * their keys are rotated.
   */
  ACTION_POLICY_API_KEY_INVALIDATION_DIVERGED: 'ACTION_POLICY_API_KEY_INVALIDATION_DIVERGED',

  // ─────────────── Execution history (graceful degradation) ──────────────
  /**
   * One or more `task-run` hits returned by Elasticsearch on the rule
   * executions read path failed structural normalization (missing hit id,
   * malformed `kibana.task.id`, missing `event.start`, unrecognized
   * `event.outcome`). The upstream filter on `kibana.task.type` is meant
   * to prevent this. Emission of this code signals that the invariant
   * has been violated and the read path silently shrank a page.
   */
  EXECUTION_HISTORY_NORMALIZER_DEGRADED: 'EXECUTION_HISTORY_NORMALIZER_DEGRADED',
  /**
   * Action-policy id resolution failed while building the search filter for
   * the action-policy execution-history search. The search proceeds without
   * policy-id matches contributed by the search term.
   */
  EXECUTION_HISTORY_SEARCH_POLICY_LOOKUP_FAILED: 'EXECUTION_HISTORY_SEARCH_POLICY_LOOKUP_FAILED',
  /**
   * Rule id resolution failed while building the search filter for the
   * action-policy execution-history search. The search proceeds without
   * rule-id matches contributed by the search term.
   */
  EXECUTION_HISTORY_SEARCH_RULE_LOOKUP_FAILED: 'EXECUTION_HISTORY_SEARCH_RULE_LOOKUP_FAILED',
  /**
   * Action-policy name lookup failed while enriching a page of action-policy
   * execution events. The page is still returned; affected policy names
   * degrade to `null`.
   */
  EXECUTION_HISTORY_POLICY_LOOKUP_FAILED: 'EXECUTION_HISTORY_POLICY_LOOKUP_FAILED',
  /**
   * Rule name lookup failed while enriching a page of action-policy
   * execution events. The page is still returned; affected rule names
   * degrade to `null`.
   */
  EXECUTION_HISTORY_RULE_LOOKUP_FAILED: 'EXECUTION_HISTORY_RULE_LOOKUP_FAILED',
  /**
   * Workflow name lookup failed while enriching a page of action-policy
   * execution events. The page is still returned; affected workflow names
   * degrade to `null`.
   */
  EXECUTION_HISTORY_WORKFLOW_LOOKUP_FAILED: 'EXECUTION_HISTORY_WORKFLOW_LOOKUP_FAILED',

  // ────────── Domain event bus, subscribers & publishers (fan-out) ─────────
  /**
   * The underlying event-bus emitter surfaced an `'error'` event (e.g. an
   * unhandled rejection captured by `captureRejections`). Caught by the bus's
   * permanent defensive listener so it can never crash the process.
   */
  EVENTS_BUS_EMITTER_FAILED: 'EVENTS_BUS_EMITTER_FAILED',
  /**
   * A subscribed handler threw (sync throw or rejected promise) while
   * processing a published domain event. The failure is isolated: sibling
   * handlers for the same event still run and the publisher is unaffected.
   */
  EVENTS_BUS_HANDLER_FAILED: 'EVENTS_BUS_HANDLER_FAILED',
  /**
   * The rule-lifecycle → workflow subscriber failed to emit a workflow event
   * for a rule domain event. The originating rule operation already
   * succeeded; only the workflow fan-out for this event was lost.
   */
  EVENTS_RULE_WORKFLOW_SUBSCRIBER_FAILED: 'EVENTS_RULE_WORKFLOW_SUBSCRIBER_FAILED',
  /**
   * Releasing a per-space DI scope after an internal disable failed. The
   * disable itself already succeeded; only the scope cleanup was lost.
   */
  INTERNAL_RULES_CLIENT_SCOPE_RELEASE_FAILED: 'INTERNAL_RULES_CLIENT_SCOPE_RELEASE_FAILED',
  /**
   * The alert-action → workflow subscriber failed to emit a workflow event
   * for an alert-action domain event. The originating action already
   * succeeded; only the workflow fan-out for this event was lost.
   */
  EVENTS_ALERT_ACTION_WORKFLOW_SUBSCRIBER_FAILED: 'EVENTS_ALERT_ACTION_WORKFLOW_SUBSCRIBER_FAILED',
  /**
   * The rule-executor → workflow subscriber failed to emit a workflow event
   * for a rule-execution domain event. The rule run already completed; only
   * the workflow fan-out for this event was lost.
   */
  EVENTS_RULE_EXECUTOR_WORKFLOW_SUBSCRIBER_FAILED:
    'EVENTS_RULE_EXECUTOR_WORKFLOW_SUBSCRIBER_FAILED',
  /**
   * The alert-status-changed → workflow subscriber failed to emit the
   * `alerting.alertStatusChanged` workflow event. The status change is already
   * persisted; only the workflow fan-out for this change was lost.
   */
  EVENTS_ALERT_STATUS_CHANGED_WORKFLOW_SUBSCRIBER_FAILED:
    'EVENTS_ALERT_STATUS_CHANGED_WORKFLOW_SUBSCRIBER_FAILED',
  /**
   * The alert events client stored an alert event but failed to publish its
   * status change. The write already succeeded; only the workflow fan-out for
   * this change was lost.
   */
  EVENTS_ALERT_STATUS_CHANGED_PUBLISH_FAILED: 'EVENTS_ALERT_STATUS_CHANGED_PUBLISH_FAILED',
  /**
   * The rule-changes-history subscriber failed to record a change entry for a
   * rule domain event. The rule operation itself already succeeded; only the
   * audit entry for this change was lost.
   */
  EVENTS_RULE_CHANGES_HISTORY_SUBSCRIBER_FAILED: 'EVENTS_RULE_CHANGES_HISTORY_SUBSCRIBER_FAILED',
  /**
   * A domain event was refused by the bus because its `type` collides with a
   * reserved emitter event name. The publisher continued; no subscriber ran.
   */
  EVENTS_BUS_PUBLISH_SKIPPED: 'EVENTS_BUS_PUBLISH_SKIPPED',
  /**
   * An alert action carried an `action_type` with no domain-event mapping, so
   * no event was published for it. The action itself already applied; only
   * the workflow fan-out for that action type is missing, which happens when
   * the action-type vocabulary grows ahead of the publisher's mapping.
   */
  EVENTS_ALERT_ACTION_TYPE_UNMAPPED: 'EVENTS_ALERT_ACTION_TYPE_UNMAPPED',
  /**
   * An integration's `alerting.alertStatusChanged` opt-in check threw. It is
   * treated as disabled and the remaining opt-ins are still asked; the rule
   * run or alert write is unaffected.
   */
  EVENTS_ALERT_STATUS_CHANGED_OPT_IN_FAILED: 'EVENTS_ALERT_STATUS_CHANGED_OPT_IN_FAILED',
  /**
   * The action policy client could not read the policies around a bulk write
   * or a bulk delete. The write already succeeded; its domain events are
   * published with the policy ids only, so subscribers receive no policy fields.
   */
  EVENTS_ACTION_POLICY_READ_FAILED: 'EVENTS_ACTION_POLICY_READ_FAILED',

  // ───────────────────── Event-based telemetry (EBT) ─────────────────────
  /**
   * Core analytics refused an EBT event: the event type was not registered or,
   * in dev mode, the payload did not match its schema. The operation that
   * produced the event already succeeded; only the telemetry event was lost.
   */
  TELEMETRY_EBT_REPORT_FAILED: 'TELEMETRY_EBT_REPORT_FAILED',

  // ──────────────────────────── Dispatcher ───────────────────────────
  /**
   * The action policy backing a dispatch group has no API key, so the group
   * cannot be dispatched under the policy owner's credentials. The group is
   * skipped; the rest of the dispatch tick continues.
   */
  DISPATCH_POLICY_MISSING_API_KEY: 'DISPATCH_POLICY_MISSING_API_KEY',
  /**
   * The workflow referenced by an action policy destination no longer exists.
   * The group is skipped; the rest of the dispatch tick continues.
   */
  DISPATCH_WORKFLOW_NOT_FOUND: 'DISPATCH_WORKFLOW_NOT_FOUND',
  /**
   * The workflow referenced by an action policy destination exists but is
   * disabled. The group is skipped until an operator enables the workflow.
   */
  DISPATCH_WORKFLOW_DISABLED: 'DISPATCH_WORKFLOW_DISABLED',
  /** Scheduling a workflow execution for a dispatch group failed. */
  DISPATCH_WORKFLOW_SCHEDULE_FAILED: 'DISPATCH_WORKFLOW_SCHEDULE_FAILED',
  /**
   * Writing the `.alert-actions` records of a dispatch commit failed (the
   * request threw, or Elasticsearch rejected every record), so scheduling
   * stopped and the tick halts `commit_failed` with the watermark held. The
   * groups of that commit were dispatched but not recorded, and the next tick
   * dispatches them again.
   */
  DISPATCH_COMMIT_FAILED: 'DISPATCH_COMMIT_FAILED',
  /**
   * Elasticsearch rejected some, but not all, records of a dispatch commit;
   * scheduling continues. Their series are
   * fetched again on the next tick, and a group whose `notified` record was
   * rejected can be dispatched again.
   */
  DISPATCH_COMMIT_DEGRADED: 'DISPATCH_COMMIT_DEGRADED',
  /**
   * The cluster license does not allow action policies. Alert actions are still
   * recorded, but no workflow is scheduled until the license is upgraded.
   */
  DISPATCH_LICENSE_NOT_SUPPORTED: 'DISPATCH_LICENSE_NOT_SUPPORTED',
  /**
   * A dispatch group failed for a reason not covered by a more specific code
   * (outer catch of the per-group dispatch loop). Sibling groups still run.
   */
  DISPATCH_GROUP_UNHANDLED_ERROR: 'DISPATCH_GROUP_UNHANDLED_ERROR',
  /**
   * A dispatch pipeline step threw. The failing step's name is carried in
   * `labels.step` — this code stays stable across steps so a single filter
   * returns every step failure.
   */
  DISPATCH_STEP_FAILED: 'DISPATCH_STEP_FAILED',
  /**
   * An action policy's `throttle.interval` could not be parsed, so the group
   * was treated as if the interval had elapsed. Throttling is effectively
   * bypassed for that policy until the interval is corrected.
   */
  DISPATCH_THROTTLE_INTERVAL_INVALID: 'DISPATCH_THROTTLE_INTERVAL_INVALID',
  /**
   * An action policy could not be read while assembling the policies for a
   * dispatch tick. The policy is excluded from dispatch consideration; the
   * remaining policies still dispatch.
   */
  DISPATCH_POLICY_LOOKUP_FAILED: 'DISPATCH_POLICY_LOOKUP_FAILED',
  /**
   * The self-imposed tick deadline (15s before
   * `xpack.alerting_v2.dispatcher.run.timeout`) fired before the pipeline
   * completed. The pipeline was aborted cooperatively; the returned watermark
   * is safe. This is expected under sustained high load — it is not an error.
   */
  DISPATCHER_TICK_DEADLINE_EXCEEDED: 'DISPATCHER_TICK_DEADLINE_EXCEEDED',
  /**
   * The watermark has not advanced for STUCK_TICK_LIMIT consecutive ticks.
   * The dispatcher will write terminal `unmatched` records for the blocking
   * alerts (which will NOT be dispatched) and force-advance the watermark.
   */
  DISPATCHER_WATERMARK_STUCK: 'DISPATCHER_WATERMARK_STUCK',
  /**
   * The persisted eventWatermark is not a valid ISO date string. The dispatcher
   * will fall back to cold-start behaviour (scan from now − OVERLAP_WINDOW_MINUTES).
   */
  DISPATCHER_INVALID_WATERMARK: 'DISPATCHER_INVALID_WATERMARK',
  /**
   * The escape hatch fired but no alerts were fetched for the window (the
   * pipeline was aborted before or during FetchAlertsStep, or the scan query
   * was rejected, e.g. `inline_stats_too_large`), and watermark lag is still
   * within one max scan window. The watermark is held; the stuck counter is
   * reset so the scan can recover without dropping the window. The message
   * carries the tick's `halt_reason`.
   */
  DISPATCHER_ESCAPE_HATCH_PRE_FETCH_STUCK: 'DISPATCHER_ESCAPE_HATCH_PRE_FETCH_STUCK',
  /**
   * The escape hatch fired with no fetched alerts and watermark lag already
   * exceeds one max scan window. The window is force-advanced without knowing
   * its alerts; unread events in that window are skipped so the dispatcher
   * cannot stall indefinitely. The message carries the tick's `halt_reason`.
   */
  DISPATCHER_ESCAPE_HATCH_PRE_FETCH_FORCED_ADVANCE:
    'DISPATCHER_ESCAPE_HATCH_PRE_FETCH_FORCED_ADVANCE',
  /**
   * The escape hatch attempted to write `unmatched` records but the bulkIndexDocs
   * call failed. The watermark is held so alerts will be retried next tick.
   */
  DISPATCHER_ESCAPE_HATCH_WRITE_FAILED: 'DISPATCHER_ESCAPE_HATCH_WRITE_FAILED',
  /**
   * ES rejected the INLINE STATS pre-fetch query with HTTP 400
   * `illegal_argument_exception: sub-plan execution results too large`. This is a
   * deterministic, non-retryable failure at the current cardinality level. The
   * tick returns a halt (watermark held) so the existing stuck-tick counter
   * increments; the escape hatch force-advances the watermark on its first fire
   * after lag exceeds PRE_FETCH_STUCK_ADVANCE_LAG_MS, skipping the window. See
   * the dispatcher README for the recovery timeline.
   */
  DISPATCHER_INLINE_STATS_TOO_LARGE: 'DISPATCHER_INLINE_STATS_TOO_LARGE',
  /**
   * `xpack.alerting_v2.dispatcher.paused` is true: every dispatcher tick is a
   * no-op and the watermark is held, so no alerting v2 notification is sent.
   * The backlog is dispatched late once the setting is removed, except events
   * older than the cold-start seed when no watermark was persisted yet.
   * Logged once per Kibana start; remove the override after the incident.
   */
  DISPATCHER_PAUSED: 'DISPATCHER_PAUSED',
  /**
   * The alert scan returned `xpack.alerting_v2.dispatcher.run.alerts.max` rows,
   * so a tail of alerts was deferred to the next tick and the watermark advances
   * only to the truncation edge. Logged on every truncated tick; a sustained rate
   * means the dispatcher is falling behind.
   */
  DISPATCHER_ALERT_SCAN_TRUNCATED: 'DISPATCHER_ALERT_SCAN_TRUNCATED',

  // ────────────────────────────── Director ───────────────────────────
  /**
   * Releasing the per-run alert-state cache failed after processing. Logged
   * and swallowed so it can never mask the error that ended the run.
   */
  DIRECTOR_CLEANUP_FAILED: 'DIRECTOR_CLEANUP_FAILED',
  /**
   * A rule's `pending_timeframe` / `recovering_timeframe` could not be
   * parsed, so the timeframe threshold was ignored and the transition fell
   * back to count-only semantics.
   */
  DIRECTOR_TIMEFRAME_INVALID: 'DIRECTOR_TIMEFRAME_INVALID',

  // ────────────────────────── Action policies ────────────────────────
  /**
   * An action policy's KQL matcher failed to evaluate against an alert event.
   * The policy is treated as a no-match so one malformed matcher cannot block
   * the evaluation of the remaining policies.
   */
  POLICY_MATCHER_KQL_INVALID: 'POLICY_MATCHER_KQL_INVALID',
  /**
   * A superseded action policy API key could not be queued for invalidation.
   * The policy update itself already committed, so the old credential stays
   * valid until an operator revokes it.
   */
  POLICY_API_KEY_INVALIDATION_FAILED: 'POLICY_API_KEY_INVALIDATION_FAILED',
  /**
   * An action policy's stored auth could not be decrypted, so its API key
   * could not be identified for invalidation. The superseded credential stays
   * valid until an operator revokes it.
   */
  POLICY_API_KEY_LOOKUP_FAILED: 'POLICY_API_KEY_LOOKUP_FAILED',
  /**
   * A workflow test run of a test notification could not be started. The error is returned to the
   * caller for that destination; the other destinations still run.
   */
  ACTION_POLICY_TEST_RUN_FAILED: 'ACTION_POLICY_TEST_RUN_FAILED',

  // ─────────────────────────── External sources ────────────────────────
  /**
   * A stored external source has no `connector` saved object reference. Reads
   * fall back to the `connector_id` attribute, which can point at the wrong
   * connector after a saved object import or copy to space. The next update
   * of the external source writes the reference again. Operator should check how the
   * external source was written, since the external source client always writes it.
   */
  EXTERNAL_SOURCE_CONNECTOR_REFERENCE_NOT_FOUND: 'EXTERNAL_SOURCE_CONNECTOR_REFERENCE_NOT_FOUND',
  /**
   * The connector created for an external source could not be deleted after the
   * external source failed to save. The request still returns its own error, so
   * the connector is left behind. Operator should delete the connector named in
   * `connector_id` from the connectors page.
   */
  EXTERNAL_SOURCE_CONNECTOR_DELETE_FAILED: 'EXTERNAL_SOURCE_CONNECTOR_DELETE_FAILED',
  /**
   * Releasing the per-space DI scope after a connector event was handled failed. The event
   * already succeeded or failed on its own; only the scope cleanup was lost.
   */
  EXTERNAL_SOURCE_EVENT_SCOPE_RELEASE_FAILED: 'EXTERNAL_SOURCE_EVENT_SCOPE_RELEASE_FAILED',
  /**
   * A connector event was received for an external source but could not be turned into an alert
   * or signal, because its payload does not have the shape the source type documents. The event
   * is dropped. Operator should check the sending system's webhook payload.
   */
  EXTERNAL_SOURCE_EVENT_SKIPPED: 'EXTERNAL_SOURCE_EVENT_SKIPPED',
  /**
   * Handling a connector event for an external source failed, for example when looking up the
   * external source or writing the alert or signal. The event is dropped, because bus delivery is
   * at most once.
   */
  EXTERNAL_SOURCE_EVENT_FAILED: 'EXTERNAL_SOURCE_EVENT_FAILED',
  /**
   * More than one external source of the same type uses a connector in a space. A connector event
   * is written through the first one, so the others receive nothing. Operator should delete the
   * extra external sources, since an external source normally has a connector of its own.
   */
  EXTERNAL_SOURCE_DUPLICATE_FOR_CONNECTOR_DEGRADED:
    'EXTERNAL_SOURCE_DUPLICATE_FOR_CONNECTOR_DEGRADED',

  // ─────────────────────────── Rule executor ─────────────────────────
  /**
   * A rule-execution pipeline step threw. The failing step's name is carried
   * in `labels.step` — this code stays stable across steps so a single filter
   * returns every step failure.
   */
  RULE_EXECUTION_STEP_FAILED: 'RULE_EXECUTION_STEP_FAILED',
  /**
   * A metrics recorder threw while observing a pipeline step. Instrumentation
   * only: the rule execution itself is unaffected.
   */
  RULE_EXECUTION_METRICS_RECORDER_FAILED: 'RULE_EXECUTION_METRICS_RECORDER_FAILED',
  /**
   * A rule-execution lifecycle event could not be published because the
   * pipeline finished without the state the event is built from.
   */
  RULE_EXECUTION_EVENT_PUBLISH_SKIPPED: 'RULE_EXECUTION_EVENT_PUBLISH_SKIPPED',
  /**
   * Publishing a rule-execution lifecycle event to the domain event bus
   * failed. The rule run itself already completed.
   */
  RULE_EXECUTION_EVENT_PUBLISH_FAILED: 'RULE_EXECUTION_EVENT_PUBLISH_FAILED',
  /**
   * Publishing the alert status changes of a stored batch failed. The batch
   * is already stored and the run continues; only the workflow fan-out for
   * those changes was lost.
   */
  RULE_EXECUTION_ALERT_STATUS_CHANGES_PUBLISH_FAILED:
    'RULE_EXECUTION_ALERT_STATUS_CHANGES_PUBLISH_FAILED',
  /** A run hit `maxGroupsPerExecution`; groups past the cap were dropped. */
  RULE_EXECUTION_MAX_GROUPS_EXCEEDED: 'RULE_EXECUTION_MAX_GROUPS_EXCEEDED',
  /**
   * The active-group fetch hit its `alerts.max` bound, so the active set may be truncated.
   */
  RULE_EXECUTION_ACTIVE_GROUPS_TRUNCATED: 'RULE_EXECUTION_ACTIVE_GROUPS_TRUNCATED',
  /**
   * The breach, recovery or data-presence ES|QL response exceeded
   * `rules.run.query.maxResponseSize`; the run failed as a user error.
   */
  RULE_EXECUTION_QUERY_RESPONSE_SIZE_EXCEEDED: 'RULE_EXECUTION_QUERY_RESPONSE_SIZE_EXCEEDED',

  // ──────────────────────────── Rules client ─────────────────────────
  /**
   * A rule's Task Manager task state diverged from its saved object and was
   * not repaired: removing an executor task failed, so the task may outlive
   * its rule or its disabled state. The executor halts such a task on each run,
   * and the caller is not told. Failed schedule attempts are not drift: see
   * `RULE_TASK_SCHEDULE_FAILED`.
   */
  RULE_TASK_MANAGER_DRIFT: 'RULE_TASK_MANAGER_DRIFT',
  /**
   * Scheduling the executor task of a rule failed during a bulk create or a
   * bulk enable. The change was backed out (a created rule is rolled back, an
   * enabled rule stays disabled) and the caller gets a per-rule error, so rule
   * and task state stay consistent. This is a failed operation, not drift.
   */
  RULE_TASK_SCHEDULE_FAILED: 'RULE_TASK_SCHEDULE_FAILED',
  /**
   * A bulk executor-task API key rotation call (`bulkUpdateSchedules`) failed
   * for one or more rules — e.g. the per-task-type key grant was rejected. The
   * affected rules' keys were left unrotated (their old key still works) and
   * are reported per-rule in the bulk response; no saved object was written,
   * so rule and task state stay consistent (this is not
   * `RULE_TASK_MANAGER_DRIFT`).
   */
  RULE_API_KEY_ROTATION_FAILED: 'RULE_API_KEY_ROTATION_FAILED',

  /**
   * Scheduling a new rule's executor task failed and the compensating delete
   * of the already-persisted saved object failed too. The rule is left
   * orphaned — enabled, but with no executor task — and needs manual removal.
   */
  RULE_CREATE_ROLLBACK_FAILED: 'RULE_CREATE_ROLLBACK_FAILED',

  // ────────────────────────── Storage & queries ──────────────────────
  /** A bulk index request into an alerting datastream failed or was rejected. */
  STORAGE_BULK_INDEX_FAILED: 'STORAGE_BULK_INDEX_FAILED',
  /** An ES|QL query issued by the plugin failed to execute. */
  QUERY_ESQL_EXECUTION_FAILED: 'QUERY_ESQL_EXECUTION_FAILED',
  /**
   * The `alertingV2.esqlResponseFormat` feature flag resolved to a format name
   * that is not in the response format registry. Queries keep running on the
   * default format; the flag's variations need correcting.
   */
  QUERY_ESQL_RESPONSE_FORMAT_UNKNOWN: 'QUERY_ESQL_RESPONSE_FORMAT_UNKNOWN',

  // ────────────────────────────── Resources ──────────────────────────
  /**
   * An Elasticsearch resource (datastream, index template, ES|QL view)
   * failed to bootstrap. Rule execution stays degraded until it succeeds.
   */
  RESOURCES_BOOTSTRAP_FAILED: 'RESOURCES_BOOTSTRAP_FAILED',

  // ──────────────────────────────── Retries ──────────────────────────
  /**
   * An Elasticsearch call failed with a transient error (connection, timeout,
   * retryable status, unacknowledged mutation, concurrent modification) and is
   * about to be retried. Emitted under the calling subsystem's `log.logger`;
   * the final failure, if any, is logged by the caller with its own code.
   */
  RETRY_ATTEMPT_FAILED: 'RETRY_ATTEMPT_FAILED',

  // ─────────────────────────── Saved objects ─────────────────────────
  /**
   * A saved object (or encrypted saved object) type failed to register at
   * setup. The plugin cannot read or write that type for the lifetime of the
   * process; distinct from a runtime document migration failure.
   */
  SAVED_OBJECTS_TYPE_REGISTRATION_FAILED: 'SAVED_OBJECTS_TYPE_REGISTRATION_FAILED',

  // ──────────────────────── Maintenance windows ──────────────────────
  /** Fetching active maintenance windows failed. */
  MAINTENANCE_WINDOW_FETCH_FAILED: 'MAINTENANCE_WINDOW_FETCH_FAILED',
  /**
   * A maintenance window saved object could not be interpreted (missing or
   * malformed events array) and was excluded from the active set.
   */
  MAINTENANCE_WINDOW_DOCUMENT_INVALID: 'MAINTENANCE_WINDOW_DOCUMENT_INVALID',
  /**
   * The point-in-time finder used to page maintenance windows failed to
   * close. The windows were still read; the PIT expires on its own.
   */
  MAINTENANCE_WINDOW_PIT_CLOSE_FAILED: 'MAINTENANCE_WINDOW_PIT_CLOSE_FAILED',

  // ──────────────── Rule templates (graceful degradation) ────────────────
  /**
   * A stored rule template failed schema validation. Find omits it from the
   * page; get maps it to not-found. Operator should investigate package drift.
   */
  RULE_TEMPLATE_VALIDATION_FAILED: 'RULE_TEMPLATE_VALIDATION_FAILED',
  /**
   * Counting the rules created from each listed template failed. Find returns the
   * templates without `rule_count` instead of failing the whole listing.
   */
  RULE_TEMPLATE_RULE_COUNT_FAILED: 'RULE_TEMPLATE_RULE_COUNT_FAILED',

  // ─────────────────────────── Agent Builder ─────────────────────────
  /** `refresh_alert` failed; tool returns an error result. */
  AGENT_BUILDER_EPISODE_REFRESH_FAILED: 'AGENT_BUILDER_EPISODE_REFRESH_FAILED',
  /** `get_rule` failed; tool returns an error result. */
  AGENT_BUILDER_EPISODE_GET_RULE_FAILED: 'AGENT_BUILDER_EPISODE_GET_RULE_FAILED',
  /** `get_rule_events` failed; tool returns an error result. */
  AGENT_BUILDER_EPISODE_GET_RULE_EVENTS_FAILED: 'AGENT_BUILDER_EPISODE_GET_RULE_EVENTS_FAILED',
  /** `get_rule_events` existence lookup (`get`) failed; tool returns an error result. */
  AGENT_BUILDER_EPISODE_LOOKUP_FAILED: 'AGENT_BUILDER_EPISODE_LOOKUP_FAILED',
  /** Alert attachment resolve failed; returns undefined. */
  AGENT_BUILDER_EPISODE_RESOLVE_FAILED: 'AGENT_BUILDER_EPISODE_RESOLVE_FAILED',
  /** Alert attachment isStale check failed; returns false. */
  AGENT_BUILDER_EPISODE_STALENESS_CHECK_FAILED: 'AGENT_BUILDER_EPISODE_STALENESS_CHECK_FAILED',
  /** Rule attachment resolve failed; returns undefined. */
  AGENT_BUILDER_RULE_RESOLVE_FAILED: 'AGENT_BUILDER_RULE_RESOLVE_FAILED',
  /** Rule attachment isStale check failed; returns false. */
  AGENT_BUILDER_RULE_STALENESS_CHECK_FAILED: 'AGENT_BUILDER_RULE_STALENESS_CHECK_FAILED',
  /** Action policy attachment resolve failed; returns undefined. */
  AGENT_BUILDER_ACTION_POLICY_RESOLVE_FAILED: 'AGENT_BUILDER_ACTION_POLICY_RESOLVE_FAILED',
  /** Action policy attachment isStale check failed; returns false. */
  AGENT_BUILDER_ACTION_POLICY_STALENESS_CHECK_FAILED:
    'AGENT_BUILDER_ACTION_POLICY_STALENESS_CHECK_FAILED',
  /** `manage_rule` tool failed; returns an error result. */
  AGENT_BUILDER_MANAGE_RULE_FAILED: 'AGENT_BUILDER_MANAGE_RULE_FAILED',
  /** `attach_rule` tool failed; returns an error result. */
  AGENT_BUILDER_ATTACH_RULE_FAILED: 'AGENT_BUILDER_ATTACH_RULE_FAILED',
  /** `attach_action_policy` tool failed; returns an error result. */
  AGENT_BUILDER_ATTACH_ACTION_POLICY_FAILED: 'AGENT_BUILDER_ATTACH_ACTION_POLICY_FAILED',
  /** `manage_action_policy` tool failed; returns an error result. */
  AGENT_BUILDER_MANAGE_ACTION_POLICY_FAILED: 'AGENT_BUILDER_MANAGE_ACTION_POLICY_FAILED',
  /** `link_rule_and_action_policy` tool failed; returns an error result. */
  AGENT_BUILDER_LINK_RULE_AND_ACTION_POLICY_FAILED:
    'AGENT_BUILDER_LINK_RULE_AND_ACTION_POLICY_FAILED',
  /** `link_rule_and_action_policy` could not restore the rule attachment after the policy update failed; the rule keeps the new routing tag. */
  AGENT_BUILDER_LINK_ROLLBACK_FAILED: 'AGENT_BUILDER_LINK_ROLLBACK_FAILED',
  /** Workflow validation service call failed while checking a destination workflow; diagnostics for that destination are skipped. */
  AGENT_BUILDER_ACTION_POLICY_WORKFLOW_VALIDATION_FAILED:
    'AGENT_BUILDER_ACTION_POLICY_WORKFLOW_VALIDATION_FAILED',
  /** Agent Builder skill registration failed; the skill is skipped and Kibana start continues. */
  AGENT_BUILDER_SKILL_REGISTER_FAILED: 'AGENT_BUILDER_SKILL_REGISTER_FAILED',

  // ─────────────────────────────── Tasks ─────────────────────────────
  /**
   * A telemetry task run failed. Usage data for the interval is lost; the
   * task retries on its next scheduled run.
   */
  TASKS_TELEMETRY_RUN_FAILED: 'TASKS_TELEMETRY_RUN_FAILED',
  /**
   * A background task could not be scheduled at boot, so it will not run
   * until the next restart. The task type is carried in `labels.task_id`.
   */
  TASKS_SCHEDULE_FAILED: 'TASKS_SCHEDULE_FAILED',
  /**
   * A background task that could not be removed.
   * if the task exists from an earlier start it
   * keeps running until the next removal attempt.
   * The task type is carried in `labels.task_id`.
   */
  TASKS_REMOVE_FAILED: 'TASKS_REMOVE_FAILED',
  /**
   * The pending API-key invalidation background task run failed. Keys queued
   * for invalidation remain until the next scheduled run.
   */
  TASKS_API_KEY_INVALIDATION_RUN_FAILED: 'TASKS_API_KEY_INVALIDATION_RUN_FAILED',
  /**
   * An alert deletion cleanup failed. Alerts deleted before the failure stay
   * deleted; the rest remain until the next cleanup.
   */
  TASKS_ALERT_DELETION_FAILED: 'TASKS_ALERT_DELETION_FAILED',
  /**
   * The Elasticsearch delete-by-query task behind an alert deletion cleanup
   * could not be cancelled.
   */
  TASKS_ALERT_DELETION_ES_TASK_CLEANUP_FAILED: 'TASKS_ALERT_DELETION_ES_TASK_CLEANUP_FAILED',
  /**
   * A step of an alert deletion cleanup failed with a transient Elasticsearch
   * error. The cleanup keeps its progress and resumes in a minute.
   */
  TASKS_ALERT_DELETION_STEP_FAILED: 'TASKS_ALERT_DELETION_STEP_FAILED',
  /**
   * The Elasticsearch delete-by-query task of a page no longer exists, for example
   * because its node restarted. The page's delete is started again.
   */
  TASKS_ALERT_DELETION_ES_TASK_NOT_FOUND: 'TASKS_ALERT_DELETION_ES_TASK_NOT_FOUND',

  // ─────────────────────────────── Routes ──────────────────────────────
  /** An alerting v2 HTTP route handler failed with an unexpected 5xx error. */
  ROUTES_HANDLER_FAILED: 'ROUTES_HANDLER_FAILED',
} as const;

export type AlertingV2LogCode = (typeof ALERTING_LOG_CODES)[keyof typeof ALERTING_LOG_CODES];

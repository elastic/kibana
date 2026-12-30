/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { stableStringify } from '@kbn/std';

import type { AlertEventSeverity, RuleResponse } from '@kbn/alerting-v2-schemas';
import { alertEventSeverity } from '@kbn/alerting-v2-schemas';
import type { LatestAlertEventState } from '../director/queries';
import type { AlertEventDocument, AlertEventType } from '../../resources/datastreams/alert_events';
import { alertEventType, buildRuleEventDocument } from '../../resources/datastreams/alert_events';
import type { ActiveAlertGroupHash } from './queries';

/**
 * Maps a `rule.kind` to the `AlertEventType` its events should be stamped
 * with at creation time.
 *
 * A stateful (`kind: 'alert'`) rule produces `type: 'alert'` events, tracked
 * as episodes by the director. A stateless (`kind: 'signal'`) rule produces
 * `type: 'signal'` events, never episode-tracked.
 *
 * The `switch` is written exhaustively over `RuleKind`: the `default` branch
 * assigns `rule.kind` to a `never`-typed local, which produces a compile
 * error the moment a new `RuleKind` variant is added but not handled here.
 * This prevents a future kind from silently defaulting to one branch.
 */
export const resolveAlertEventType = (rule: Pick<RuleResponse, 'kind'>): AlertEventType => {
  switch (rule.kind) {
    case 'alert':
      return alertEventType.alert;
    case 'signal':
      return alertEventType.signal;
    default: {
      const unhandled: never = rule.kind;
      throw new Error(`Unhandled rule.kind: ${unhandled as string}`);
    }
  }
};

/**
 * `source` of every alert event the rule executor writes. The
 * `alerting.alertStatusChanged` trigger reports it as `event.source`, so the
 * two must not drift apart.
 */
export const RULE_EXECUTION_SOURCE = 'internal';

/**
 * Copies rule `metadata.routing_tags` onto an alert event as `routing.tags`.
 * Signal events, and alert rules with no tags, omit the field.
 */
const ruleEventRouting = (
  type: AlertEventType,
  routingTags: readonly string[] | undefined
): Pick<AlertEventDocument, 'routing'> => {
  if (type !== alertEventType.alert || routingTags == null || routingTags.length === 0) {
    return {};
  }
  return { routing: { tags: [...routingTags] } };
};

const SEVERITY_COLUMN = 'severity';
const SUPPORTED_SEVERITIES = new Set<AlertEventSeverity>(
  Object.values(alertEventSeverity) as AlertEventSeverity[]
);

/**
 * Best-effort severity extraction for breached alert events.
 *
 * The framework supports a fixed set of severity values. Users map their
 * source data severities into these values via the rule's ES|QL query,
 * which may emit a `severity` column. This helper:
 *
 * - returns `undefined` when the column is missing or not a string
 * - lowercases the value before comparing against the supported set
 * - returns the matching {@link AlertEventSeverity} or `undefined`
 *
 * Recovered and no-data events do not carry severity, so this is only
 * applied to breached events.
 */
function extractSeverity(rowDoc: Record<string, unknown>): AlertEventSeverity | undefined {
  const raw = rowDoc[SEVERITY_COLUMN];

  if (typeof raw !== 'string') {
    return undefined;
  }

  const normalized = raw.toLowerCase() as AlertEventSeverity;

  return SUPPORTED_SEVERITIES.has(normalized) ? normalized : undefined;
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Result column a rule author produces to opt a query into rule-event
 * deduplication.
 *
 * Deduplication is a convention, not a query rewrite: when a row carries this
 * column, its value identifies the rule event, and the executor derives the
 * `.rule-events` `_id` from it. The author decides what "the same event"
 * means by computing the value with any ES|QL they like, for example
 * `EVAL _deduplication_id = CONCAT(_index, "|", _id)` after
 * `METADATA _id, _index` on a match-based query (`_id` is unique only within
 * an index, so a pattern such as `logs-*` needs `_index` in the value),
 * `EVAL _deduplication_id = CONCAT(_index, "|", _id, "|", TO_STRING(host.ip))`
 * after `MV_EXPAND host.ip`, or
 * `EVAL _deduplication_id = CONCAT(host.name, "|", TO_STRING(bucket))` on an
 * aggregating query. Rows without the column keep an Elasticsearch-generated
 * id and are written on every run, as before.
 *
 * For `alert` rules the value is scoped to the episode and lifecycle phase
 * the director assigns (see {@link buildRuleEventId}), so a stable value such
 * as a bare group key suppresses re-matches only while the episode holds one
 * status; a breach that moves the episode (`pending` → `active`, a re-breach
 * after recovery) is always written.
 */
export const DEDUPLICATION_ID_COLUMN = '_deduplication_id';

/**
 * Lifecycle scope of an `alert` rule event, as the director assigned it:
 * the episode and the phase of that episode the event belongs to.
 *
 * `phaseStartedAt` is the director's `last_episode_phase_started_at` for the
 * group, i.e. the entry timestamp of the latest counted (`pending` /
 * `recovering`) phase. It is what tells two `active` phases of one episode
 * apart: a re-breach after a `recovering` phase carries the entry time of
 * that phase, so it gets a new id instead of colliding with the first
 * activation.
 */
export interface RuleEventLifecycleScope {
  episodeId: string;
  status: string;
  statusCount?: number;
  phaseStartedAt?: string | null;
}

/**
 * Deterministic `.rule-events` `_id` for a rule event whose row carries a
 * {@link DEDUPLICATION_ID_COLUMN} value.
 *
 * The author's value is scoped by space and rule id so two rules that compute
 * the same value never collide. For `alert` rules it is also scoped by the
 * episode and its lifecycle phase (see {@link RuleEventLifecycleScope}), so a
 * value that is stable across a group's lifecycle (a bare `host.name`, say)
 * identifies "this breach of this phase of this episode" rather than "this
 * group, forever":
 *
 * - a re-match while the episode holds one status is dropped;
 * - a breach that changes the status (`pending` → `active`, `recovering` →
 *   `active`) gets a new id and is written, so the transition is never lost;
 * - every evaluation of a counted `pending` phase gets its own id, because
 *   `status_count` is part of the scope and the lifecycle asks to count them;
 * - a breach after the group recovered opens a new episode and is written.
 *
 * `signal` rules have no episodes and scope by space and rule only. Two runs
 * whose rows carry the same value within the same scope produce the same
 * `_id`; `FilterDuplicateEventsStep` drops the second before the write, and
 * anything that slips past collides on the bulk `create` in
 * `StoreAlertEventsStep`.
 *
 * Pure; never throws. Callers decide *whether* an event qualifies via
 * {@link resolveRuleEventId}; this function only encodes the identity.
 */
export function buildRuleEventId({
  spaceId,
  ruleId,
  lifecycle,
  deduplicationId,
}: {
  spaceId: string;
  ruleId: string;
  lifecycle?: RuleEventLifecycleScope;
  deduplicationId: string;
}): string {
  const scope =
    lifecycle === undefined
      ? ''
      : `${lifecycle.episodeId}|${lifecycle.status}|${lifecycle.statusCount ?? ''}|${
          lifecycle.phaseStartedAt ?? ''
        }|`;

  return sha256(`${spaceId}|${ruleId}|${scope}${deduplicationId}`);
}

/**
 * Resolves the deterministic `_id` for a rule event, or `undefined` when
 * Elasticsearch should generate one.
 *
 * An event qualifies when it is a `breached` event whose row carries a
 * non-empty {@link DEDUPLICATION_ID_COLUMN} value. The value is taken as the
 * author produced it: a string is used verbatim, and any other non-null
 * value (a number, a boolean, a multi-value array) is serialised with a
 * stable encoding so the same value always yields the same id. Anything
 * short of that — `recovered` / `no_data` / continued-breach events, which
 * carry no row data, or a row whose column is absent, `null` or `""` —
 * falls back to an Elasticsearch-generated id and is written exactly as
 * before deduplication existed.
 *
 * Used at both deduplication points: `FilterDuplicateEventsStep` resolves ids
 * to pre-check `.rule-events`, and `StoreAlertEventsStep` passes it as
 * `getDocumentId` for the bulk `create`. Both run after the director, so an
 * `alert` event already carries the episode id and status that scope the
 * identity; `previousState` is the director's prior state for the event's
 * group (`state.previousAlertStateByGroupHash`), which supplies the entry
 * time of the current counted phase. Computing from the event and the same
 * threaded state in both steps is what keeps the two in agreement.
 *
 * Pure; never throws. Returning `undefined` is not an error path — it is the
 * normal outcome for every event whose row did not opt in.
 */
export function resolveRuleEventId(
  event: AlertEventDocument,
  previousState?: Pick<LatestAlertEventState, 'last_episode_phase_started_at'>
): string | undefined {
  const ruleId = event.rule?.id;
  const deduplicationId = serializeDeduplicationId(event.data?.[DEDUPLICATION_ID_COLUMN]);

  if (event.status !== 'breached' || ruleId == null || deduplicationId === undefined) {
    return undefined;
  }

  const lifecycle: RuleEventLifecycleScope | undefined = event.alert
    ? {
        episodeId: event.alert.id,
        status: event.alert.status,
        statusCount: event.alert.status_count,
        phaseStartedAt: previousState?.last_episode_phase_started_at,
      }
    : undefined;

  return buildRuleEventId({ spaceId: event.space_id, ruleId, lifecycle, deduplicationId });
}

/** The author's deduplication value as a stable string, or `undefined` when it is absent or empty. */
function serializeDeduplicationId(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return typeof value === 'string' ? value : stableStringify(value);
}

/**
 * Stable `group_hash` shared by every row of an **ungrouped** rule (a rule with
 * no `grouping.fields`).
 *
 * Ungrouped rules are single-series: every row the query returns is a rule event
 * of the same series, so they all share one group hash. Within a run those rows
 * also share one episode (`alert.id`); the value is a hash of a fixed sentinel,
 * so it is identical for every row (the run collapses to a single series) and
 * deterministic across runs (the series — and its open episode — stay correlated
 * run over run instead of being re-created every run).
 *
 * Like the grouped branch of {@link buildGroupHash}, this hash is rule-local,
 * not globally unique: group hashes are only ever compared within a single
 * `rule.id`, so reusing the same constant across ungrouped rules is intentional
 * and safe. A user who wants separate series provides `grouping.fields`.
 */
export const UNGROUPED_GROUP_HASH = sha256('alerting_v2:ungrouped');

export function buildGroupHash({
  rowDoc,
  groupKeyFields,
}: {
  rowDoc: Record<string, unknown>;
  groupKeyFields: string[];
}): string {
  if (!groupKeyFields || groupKeyFields.length === 0) {
    return UNGROUPED_GROUP_HASH;
  }

  const keyPart = groupKeyFields.join('|');
  const valuePart = groupKeyFields.map((f) => String(rowDoc[f] ?? '')).join('|');

  return sha256(`${keyPart}|${valuePart}`);
}

export interface BuildAlertEventsBaseOpts {
  ruleId: string;
  ruleVersion: number;
  spaceId: string;
  ruleAttributes: Pick<RuleResponse, 'grouping'>;
  type: AlertEventType;
  /**
   * Stable identifier for this task run (used for deterministic ids to avoid duplicates on retry).
   */
  scheduledTimestamp: string;
  maxGroupsPerExecution: number;
  activeGroupHashes?: ReadonlySet<string>;
  /** Rule `metadata.routing_tags`. Written as `routing.tags` on alert events only. */
  routingTags?: readonly string[];
}

export interface AlertEventsBatchBuilder {
  buildBatch(batch: Array<Record<string, unknown>>): AlertEventDocument[];
  readonly droppedGroupCount: number;
}

export function createAlertEventsBatchBuilder({
  ruleId,
  ruleVersion,
  spaceId,
  ruleAttributes,
  type,
  scheduledTimestamp,
  maxGroupsPerExecution,
  activeGroupHashes = new Set<string>(),
  routingTags,
}: BuildAlertEventsBaseOpts): AlertEventsBatchBuilder {
  const source = RULE_EXECUTION_SOURCE;
  const groupingFields = ruleAttributes.grouping?.fields ?? [];
  const hasGroupingFields = groupingFields.length > 0;
  const groupHashes = new Set<string>();
  const droppedGroupHashes = new Set<string>();

  const buildBatch = (batch: Array<Record<string, unknown>>): AlertEventDocument[] => {
    const alertEventsBatch: AlertEventDocument[] = [];

    for (const rowDoc of batch) {
      // Ungrouped rules collapse to a single series: every row shares UNGROUPED_GROUP_HASH.
      const groupHash = buildGroupHash({ rowDoc, groupKeyFields: groupingFields });

      const isNewGroup = !groupHashes.has(groupHash);
      const isActiveGroup = activeGroupHashes.has(groupHash);
      if (
        // Only check maxGroupsPerExecution for grouped rules
        hasGroupingFields &&
        isNewGroup &&
        // Active groups with an existing episode should not be dropped.
        !isActiveGroup &&
        groupHashes.size >= maxGroupsPerExecution
      ) {
        droppedGroupHashes.add(groupHash);
        continue;
      }

      if (isNewGroup) {
        groupHashes.add(groupHash);
      }

      const doc = buildRuleEventDocument({
        scheduled_timestamp: scheduledTimestamp,
        rule: { id: ruleId, version: ruleVersion },
        group_hash: groupHash,
        data: rowDoc,
        status: 'breached',
        source,
        type,
        space_id: spaceId,
        severity: extractSeverity(rowDoc),
        ...ruleEventRouting(type, routingTags),
      });

      alertEventsBatch.push(doc);
    }

    return alertEventsBatch;
  };

  return {
    buildBatch,
    get droppedGroupCount() {
      return droppedGroupHashes.size;
    },
  };
}

export interface BuildRecoveryAlertEventsOpts {
  ruleId: string;
  ruleVersion: number;
  spaceId: string;
  activeGroupHashes: ActiveAlertGroupHash[];
  breachedGroupHashes: ReadonlySet<string>;
  scheduledTimestamp: string;
  type: AlertEventType;
  dataPresentGroupHashes?: ReadonlySet<string>;
  /** Rule `metadata.routing_tags`. Written as `routing.tags` on alert events only. */
  routingTags?: readonly string[];
}

/**
 * Creates `recovered` alert events for groups that were previously in a non-inactive
 * episode state but are no longer present in the current breached set.
 *
 * Used when no recover query is configured on the rule.
 */
export function buildRecoveryAlertEvents({
  ruleId,
  ruleVersion,
  spaceId,
  activeGroupHashes,
  breachedGroupHashes,
  scheduledTimestamp,
  type,
  dataPresentGroupHashes,
  routingTags,
}: BuildRecoveryAlertEventsOpts): AlertEventDocument[] {
  return activeGroupHashes
    .filter(
      ({ group_hash }) =>
        !breachedGroupHashes.has(group_hash) &&
        (dataPresentGroupHashes == null || dataPresentGroupHashes.has(group_hash))
    )
    .map(({ group_hash }) =>
      buildRuleEventDocument({
        scheduled_timestamp: scheduledTimestamp,
        rule: { id: ruleId, version: ruleVersion },
        group_hash,
        data: {},
        status: 'recovered',
        source: RULE_EXECUTION_SOURCE,
        type,
        space_id: spaceId,
        ...ruleEventRouting(type, routingTags),
      })
    );
}

export interface BuildContinuedBreachAlertEventsOpts {
  ruleId: string;
  ruleVersion: number;
  spaceId: string;
  groupHashes: string[];
  scheduledTimestamp: string;
  type: AlertEventType;
  /** Rule `metadata.routing_tags`. Written as `routing.tags` on alert events only. */
  routingTags?: readonly string[];
}

/**
 * Creates continued `breached` alert events for the supplied group hashes.
 *
 * Used when active group that is absent from the breach batch and did not match the
 * recovery query, but still has data.
 */
export function buildContinuedBreachAlertEvents({
  ruleId,
  ruleVersion,
  spaceId,
  groupHashes,
  scheduledTimestamp,
  type,
  routingTags,
}: BuildContinuedBreachAlertEventsOpts): AlertEventDocument[] {
  return groupHashes.map((groupHash) => ({
    scheduled_timestamp: scheduledTimestamp,
    rule: { id: ruleId, version: ruleVersion },
    group_hash: groupHash,
    data: {},
    status: 'breached' as const,
    source: RULE_EXECUTION_SOURCE,
    type,
    space_id: spaceId,
    ...ruleEventRouting(type, routingTags),
  }));
}

export interface BuildNoDataAlertEventsOpts {
  ruleId: string;
  ruleVersion: number;
  spaceId: string;
  groupHashes: string[];
  scheduledTimestamp: string;
  type: AlertEventType;
  /** Rule `metadata.routing_tags`. Written as `routing.tags` on alert events only. */
  routingTags?: readonly string[];
}

/**
 * Creates `no_data` alert events for the supplied group hashes.
 *
 * Used when the rule's `no_data.strategy` classifies absent groups.
 */
export function buildNoDataAlertEvents({
  ruleId,
  ruleVersion,
  spaceId,
  groupHashes,
  scheduledTimestamp,
  type,
  routingTags,
}: BuildNoDataAlertEventsOpts): AlertEventDocument[] {
  return groupHashes.map((groupHash) => ({
    scheduled_timestamp: scheduledTimestamp,
    rule: { id: ruleId, version: ruleVersion },
    group_hash: groupHash,
    data: {},
    status: 'no_data' as const,
    source: RULE_EXECUTION_SOURCE,
    type,
    space_id: spaceId,
    ...ruleEventRouting(type, routingTags),
  }));
}

export interface BuildQueryRecoveryAlertEventsOpts {
  ruleId: string;
  ruleVersion: number;
  spaceId: string;
  ruleAttributes: Pick<RuleResponse, 'grouping'>;
  activeGroupHashes: ActiveAlertGroupHash[];
  breachedGroupHashes: ReadonlySet<string>;
  rows: Array<Record<string, unknown>>;
  scheduledTimestamp: string;
  type: AlertEventType;
  /** Rule `metadata.routing_tags`. Written as `routing.tags` on alert events only. */
  routingTags?: readonly string[];
}
/**
 * Creates `recovered` alert events by running a custom recovery query.
 *
 * Active groups whose group hash matches a row in the recovery query results
 * are considered recovered. Used when the rule has a recover query configured.
 *
 * Breach always takes priority: groups present in the current breach batch are
 * excluded even if the recovery query also matched them.
 */
export function buildQueryRecoveryAlertEvents({
  ruleId,
  ruleVersion,
  spaceId,
  ruleAttributes,
  activeGroupHashes,
  breachedGroupHashes,
  rows,
  scheduledTimestamp,
  type,
  routingTags,
}: BuildQueryRecoveryAlertEventsOpts): AlertEventDocument[] {
  if (rows.length === 0) {
    return [];
  }

  const groupingFields = ruleAttributes.grouping?.fields ?? [];
  const activeGroupHashSet = new Set(activeGroupHashes.map(({ group_hash }) => group_hash));

  // Keep the first matching row's data per group hash.
  const recoveredByGroupHash = new Map<string, Record<string, unknown>>();

  for (const rowDoc of rows) {
    const groupHash = buildGroupHash({ rowDoc, groupKeyFields: groupingFields });

    if (
      activeGroupHashSet.has(groupHash) &&
      !breachedGroupHashes.has(groupHash) &&
      !recoveredByGroupHash.has(groupHash)
    ) {
      recoveredByGroupHash.set(groupHash, rowDoc);
    }
  }

  if (recoveredByGroupHash.size === 0) {
    return [];
  }

  return Array.from(recoveredByGroupHash).map(([groupHash, data]) =>
    buildRuleEventDocument({
      scheduled_timestamp: scheduledTimestamp,
      rule: { id: ruleId, version: ruleVersion },
      group_hash: groupHash,
      data,
      status: 'recovered',
      source: RULE_EXECUTION_SOURCE,
      type,
      space_id: spaceId,
      ...ruleEventRouting(type, routingTags),
    })
  );
}

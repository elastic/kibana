/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  Builder,
  esql,
  isList,
  isParamLiteral,
  Walker,
  type ComposerQuery,
  type ESQLAstExpression,
  type EsqlRequest,
} from '@elastic/esql';
import { ALERT_ACTIONS_DATA_STREAM, ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import type { AlertEventType } from '../../resources/datastreams/alert_events';
import type { Alert, ActionGroup, ActionGroupId } from './types';
import { alertSubject, isInternalSource, SUBJECT_SEPARATOR } from './steps/utils/subject';

const ALERT_EVENT_TYPE: AlertEventType = 'alert';

/**
 * Row cap applied as `LIMIT` to every dispatcher ES|QL query. ES|QL silently
 * truncates to 1 000 rows when a query has no LIMIT, and 10 000 is its maximum.
 * The `esql` builder inlines numbers as literals, which LIMIT requires: ES|QL
 * does not accept a bound parameter there.
 */
export const ESQL_QUERY_ROW_LIMIT = 10_000;

/**
 * Keys-only alert scan over `.rule-events` ⨝ `.alert-actions`.
 *
 * Rows are told apart by `type` / `action_type` rather than `_index LIKE`, which returns 0 rows
 * before `STATS`. See: https://github.com/elastic/elasticsearch/issues/146318
 *
 * No `_source` or `data` is read: HydrateAlertDataStep (`getAlertDataQuery`) fetches it for
 * the surviving dispatchable alerts only, at most `ESQL_QUERY_ROW_LIMIT`, rather than for the
 * whole multi-million-row window. See: https://github.com/elastic/rna-program/issues/838
 *
 * Rows with a null subject are dropped: a doc with source "internal" and no rule is
 * schema-valid and reaches the index, but has no series identity. Deriving its subject in
 * TypeScript throws, which would fail the whole tick and drop every other alert in the batch.
 *
 * `gte`/`lte` in this query cap **event** rows only. Action rows (`type IS NULL`) have no
 * upper bound: the records `DispatchStep` writes get `@timestamp` at ingest, which
 * is after `windowEnd` (`startedAt − SETTLE_BUFFER`). If those rows were dropped
 * before `INLINE STATS last_fired`, the overlap re-read would reprocess every
 * already-recorded alert on the next tick.
 *
 * Action rows are bounded below, but not here: `FetchAlertsStep` sends this query with a
 * request-level `@timestamp >= gte` filter that applies to both data streams. Run without
 * that filter, the query reads the whole `.alert-actions` history. Dropping the older rows
 * does not change `last_fired`: a row stamped before `gte` records a
 * `last_series_event_timestamp` earlier than every event row in the window.
 *
 * Only the action types that feed `last_fired` are read. The others (`notified` and alert
 * actions such as ack or snooze) carry an `alert_id` and are never window-capped, so each one
 * would add a `BY subject, group_hash, alert_id` bucket that grows with the whole
 * `.alert-actions` history.
 *
 * `limit` is `xpack.alerting_v2.dispatcher.run.alerts.max` (at most `ESQL_QUERY_ROW_LIMIT`),
 * inlined as a literal like every other dispatcher `LIMIT`.
 *
 * `routing.tags` is `LAST(routing.tags, @timestamp)` of the latest event row. The matcher
 * uses that value when the event has it, and falls back to the rule when it is null.
 */
export const getDispatchableAlertEventsQuery = ({
  gte,
  lte,
  limit,
}: {
  gte: string;
  lte: string;
  limit: number;
}): EsqlRequest => {
  return esql`FROM ${ALERT_EVENTS_DATA_STREAM},${ALERT_ACTIONS_DATA_STREAM}
      | WHERE type == ${ALERT_EVENT_TYPE} OR action_type IN ("fire", "suppress", "unmatched")
      | WHERE type IS NULL OR (@timestamp >= ${gte}::datetime AND @timestamp <= ${lte}::datetime)
      | EVAL
          rule_id = COALESCE(rule.id, rule_id),
          alert_id = COALESCE(alert.id, alert_id),
          alert_status = alert.status
      | EVAL ${SUBJECT_EVAL}
      | WHERE subject IS NOT NULL
      | DROP alert.id, rule.id, alert.status
      | INLINE STATS last_fired = max(last_series_event_timestamp) WHERE action_type == "fire" OR action_type == "suppress" OR action_type == "unmatched" BY subject, group_hash
      | WHERE last_fired IS NULL OR last_fired < @timestamp
      | STATS
          last_event_timestamp = MAX(@timestamp) WHERE type IS NOT NULL,
          last_alert_status = LAST(alert_status, @timestamp) WHERE type IS NOT NULL,
          severity = LAST(severity, @timestamp) WHERE type IS NOT NULL,
          \`routing.tags\` = LAST(routing.tags, @timestamp) WHERE type IS NOT NULL,
          source = LAST(source, @timestamp) WHERE type IS NOT NULL,
          space_id = LAST(space_id, @timestamp) WHERE type IS NOT NULL,
          rule_id = LAST(rule_id, @timestamp) WHERE type IS NOT NULL
          BY subject, group_hash, alert_id
      | WHERE last_event_timestamp IS NOT NULL
      | KEEP last_event_timestamp, rule_id, source, space_id, group_hash, alert_id, last_alert_status, severity, \`routing.tags\`
      | RENAME last_alert_status AS alert_status
      | SORT last_event_timestamp asc
      | LIMIT ${limit}`.toRequest();
};

const PAIR_SEPARATOR = '::';

/** Key of one (action group, alert) pair in the already-notified lookup. */
export const alreadyNotifiedPairKey = (actionGroupId: ActionGroupId, alertId: string): string =>
  `${actionGroupId}${PAIR_SEPARATOR}${alertId}`;

// Shared subject-derivation expression used in both dispatchable and suppression queries.
// null/absent source is treated as 'internal' for backward compat with legacy action rows.
// Must produce the same key as `alertSubject`, which documents why the space is folded in.
const SUBJECT_EVAL = esql.exp`subject = CASE(source IS NULL OR source == "internal", rule_id, CONCAT(space_id, ${SUBJECT_SEPARATOR}, source))`;

// ES|QL caps statement text at 1 MB. IN-list queries exceed this at production cardinality,
// producing `parsing_exception: ESQL statement is too large`. Without chunking the dispatcher
// watermark never advances past the offending tick. 600 KB leaves headroom for the static
// query body and escape overhead.
export const ESQL_IN_CLAUSE_LITERAL_BUDGET_BYTES = 600_000;

// Pair budget for the series suppressions query. Its pre-filter roughly doubles a chunk's literal
// bytes, so this budget is smaller than the default to keep `pairs + pre-filter + static body`
// under the 1 MB ES|QL statement cap.
export const SUPPRESSIONS_IN_CLAUSE_LITERAL_BUDGET_BYTES = 300_000;

// Pair budget for the already-notified query. Each chunk emits the pair keys plus two pre-filter
// IN lists (group ids and alert ids) of at most about the keys' size, so this budget is smaller
// than the default to keep all three lists plus the static body under the 1 MB ES|QL statement cap.
export const ALREADY_NOTIFIED_IN_CLAUSE_LITERAL_BUDGET_BYTES = 300_000;

// `"<value>", ` = 2 quotes + comma + space (4 bytes) + 2 escape-margin bytes per literal.
const PER_LITERAL_OVERHEAD_BYTES = 6;

// An oversized single literal gets its own chunk; at ≤150-byte keys (UUID/hash) this is
// unreachable in practice.
//
// The byte budget alone fits ~14 000 UUIDs per chunk, more than ESQL_QUERY_ROW_LIMIT rows. Capping
// the literal count at ESQL_QUERY_ROW_LIMIT keeps one-row-per-literal queries from truncating.
export const chunkInClauseLiterals = (
  literals: readonly string[],
  budgetBytes: number = ESQL_IN_CLAUSE_LITERAL_BUDGET_BYTES,
  maxLiteralsPerChunk: number = ESQL_QUERY_ROW_LIMIT
): string[][] => {
  if (literals.length === 0) return [];

  const chunks: string[][] = [];
  let current: string[] = [];
  let currentSize = 0;

  for (const literal of literals) {
    const cost = literal.length + PER_LITERAL_OVERHEAD_BYTES;
    const isFull = current.length >= maxLiteralsPerChunk || currentSize + cost > budgetBytes;
    if (current.length > 0 && isFull) {
      chunks.push(current);
      current = [];
      currentSize = 0;
    }
    current.push(literal);
    currentSize += cost;
  }

  if (current.length > 0) chunks.push(current);
  return chunks;
};

// External alerts have a null rule_id, so they're keyed by space_id + source instead.
type PairComponents =
  | { kind: 'internal'; groupHash: string; ruleId: string }
  | { kind: 'external'; groupHash: string; spaceId: string; source: string };

// IN-list values keyed by the name of their `IN (?name)` placeholder.
type InLists = Readonly<Record<string, readonly string[]>>;

// The `esql` tag prints interpolated values and re-parses the whole statement, which blocks the
// event loop for hundreds of milliseconds at budget-sized lists; splicing literal nodes into the
// composed AST keeps the lists out of the parser. Every placeholder must have a list and every
// list a placeholder: a leftover `?name` is an unbound parameter that Elasticsearch rejects.
/** Replaces each `IN (?name)` placeholder with the unique `lists[name]` strings. */
export const toRequestWithInLists = (query: ComposerQuery, lists: InLists): EsqlRequest => {
  const valuesByName = new Map(Object.entries(lists));
  const placeholders = Walker.matchAll(query.ast, { type: 'literal', literalType: 'param' });

  const targets = placeholders.map((placeholder) => {
    const name = isParamLiteral(placeholder) ? String(placeholder.value) : '';
    const values = valuesByName.get(name);
    if (values === undefined) {
      throw new Error(`Placeholder "?${name}" has no IN list values`);
    }
    if (values.length === 0) {
      throw new Error(`IN list "?${name}" is empty`);
    }
    const list = Walker.parent(query.ast, placeholder);
    if (!isList(list) || list.subtype !== 'tuple' || list.values.length !== 1) {
      throw new Error(`Placeholder "?${name}" must be the only element of an IN list`);
    }
    return { name, list, values };
  });

  const placeholderNames = new Set(targets.map(({ name }) => name));
  for (const name of valuesByName.keys()) {
    if (!placeholderNames.has(name)) {
      throw new Error(`IN list "?${name}" has no placeholder in the query`);
    }
  }

  for (const { list, values } of targets) {
    list.values = [...new Set(values)].map((value): ESQLAstExpression =>
      Builder.expression.literal.string(value)
    );
  }
  return query.toRequest();
};

// Narrows the scan to indexed columns so ES can push the filter down instead of scanning the whole
// data stream. group_hash is repeated per branch, not factored out (`group_hash AND (a OR b)`):
// the builder strips the parens, so AND precedence would drop group_hash from the second branch.
const buildSuppressionsPreFilter = (
  chunk: readonly string[],
  componentsByPairKey: ReadonlyMap<string, PairComponents>
) => {
  const components = chunk.flatMap((key) => {
    const entry = componentsByPairKey.get(key);
    return entry ? [entry] : [];
  });
  const internalComponents = components.flatMap((c) => (c.kind === 'internal' ? [c] : []));
  const externalComponents = components.flatMap((c) => (c.kind === 'external' ? [c] : []));

  const internal = internalComponents.length
    ? {
        expression: esql.exp`group_hash IN (?internal_group_hashes) AND rule_id IN (?rule_ids)`,
        lists: {
          internal_group_hashes: internalComponents.map(({ groupHash }) => groupHash),
          rule_ids: internalComponents.map(({ ruleId }) => ruleId),
        },
      }
    : undefined;
  const external = externalComponents.length
    ? {
        expression: esql.exp`group_hash IN (?external_group_hashes) AND space_id IN (?space_ids) AND source IN (?sources)`,
        lists: {
          external_group_hashes: externalComponents.map(({ groupHash }) => groupHash),
          space_ids: externalComponents.map(({ spaceId }) => spaceId),
          sources: externalComponents.map(({ source }) => source),
        },
      }
    : undefined;

  if (internal && external) {
    return {
      expression: esql.exp`${internal.expression} OR ${external.expression}`,
      lists: { ...internal.lists, ...external.lists },
    };
  }
  // Unreachable in practice: chunks are never empty and every chunk key has components.
  return (
    internal ??
    external ?? {
      expression: esql.exp`group_hash IN (?group_hashes)`,
      lists: { group_hashes: components.map(({ groupHash }) => groupHash) },
    }
  );
};

// Returns one request per chunk (see ESQL_IN_CLAUSE_LITERAL_BUDGET_BYTES). Safe to concat:
// STATS keys on alert_id, the same key used for chunking.
//
// Ack and deactivate target a single alert, so filtering alert_id on the scan's alert ids
// reads only the current alerts' actions and a series' past alerts never reach the output.
// Alert ids are UUIDv4, so there is one row per id and rows per chunk stay within the literal
// cap, below ESQL_QUERY_ROW_LIMIT. subject and group_hash stay in the BY clause so a reused id
// cannot merge the actions of two series.
export const getAlertSuppressionsQueries = (alerts: readonly Alert[]): EsqlRequest[] => {
  const alertIds = [...new Set(alerts.map(({ alert_id: alertId }) => alertId))];

  return chunkInClauseLiterals(alertIds).map((chunk) => {
    const query = esql`FROM ${ALERT_ACTIONS_DATA_STREAM}
      | WHERE alert_id IN (?alert_ids) AND action_type IN ("ack", "unack", "deactivate", "activate")
      | EVAL ${SUBJECT_EVAL}
      | WHERE subject IS NOT NULL
      | STATS
          last_ack_action = LAST(action_type, @timestamp) WHERE action_type IN ("ack", "unack"),
          last_lifecycle_action = LAST(action_type, @timestamp) WHERE action_type IN ("deactivate", "activate"),
          source = LAST(source, @timestamp),
          space_id = LAST(space_id, @timestamp),
          rule_id = LAST(rule_id, @timestamp)
        BY subject, group_hash, alert_id
      | EVAL should_suppress = CASE(
          last_ack_action == "ack", true,
          last_lifecycle_action == "deactivate", true,
          false
        )
      | KEEP rule_id, group_hash, alert_id, should_suppress, last_ack_action, last_lifecycle_action, source, space_id
      | LIMIT ${ESQL_QUERY_ROW_LIMIT}`;

    return toRequestWithInLists(query, { alert_ids: chunk });
  });
};

export const getMinLastEventTimestamp = (alerts: readonly Alert[]): string =>
  alerts.reduce<string | undefined>((min, alert) => {
    const parsedTimestamp = new Date(alert.last_event_timestamp);
    if (Number.isNaN(parsedTimestamp.getTime())) {
      return min;
    }

    const normalizedTimestamp = parsedTimestamp.toISOString();
    return min === undefined || normalizedTimestamp < min ? normalizedTimestamp : min;
  }, undefined) ?? new Date(0).toISOString();

// Returns one request per chunk (see SUPPRESSIONS_IN_CLAUSE_LITERAL_BUDGET_BYTES). Safe to concat:
// STATS keys on subject/group_hash, the pair used for chunking, so each chunk returns at most one
// row per pair. minLastEventTimestamp is computed from the full input so snooze-expiry
// classification is consistent across chunks.
//
// Snooze and unsnooze are series-level actions persisted with a null alert_id; action docs
// carrying an alert_id are not series actions and are ignored.
//
// Expired snoozes are mapped to "snooze_expired" instead of being filtered out: they must stay
// in the row set so LAST() still picks them as the latest snooze intent. Dropping them before
// LAST() would resurrect an older snooze (e.g. an indefinite one) for the same series.
export const getSeriesSuppressionsQueries = (alerts: readonly Alert[]): EsqlRequest[] => {
  const minLastEventTimestamp = getMinLastEventTimestamp(alerts);

  const componentsByPairKey = new Map<string, PairComponents>();
  const uniquePairKeys = [
    ...new Set(
      alerts.map((alert) => {
        const subject = alertSubject(alert);
        const pairKey = `${subject}${PAIR_SEPARATOR}${alert.group_hash}`;
        if (!componentsByPairKey.has(pairKey)) {
          componentsByPairKey.set(
            pairKey,
            isInternalSource(alert.source)
              ? { kind: 'internal', groupHash: alert.group_hash, ruleId: subject }
              : {
                  kind: 'external',
                  groupHash: alert.group_hash,
                  spaceId: alert.space_id,
                  source: alert.source,
                }
          );
        }
        return pairKey;
      })
    ),
  ];

  return chunkInClauseLiterals(uniquePairKeys, SUPPRESSIONS_IN_CLAUSE_LITERAL_BUDGET_BYTES).map(
    (chunk) => {
      const preFilter = buildSuppressionsPreFilter(chunk, componentsByPairKey);

      const query = esql`FROM ${ALERT_ACTIONS_DATA_STREAM}
        | WHERE ${preFilter.expression}
        | WHERE alert_id IS NULL AND action_type IN ("snooze", "unsnooze")
        | EVAL ${SUBJECT_EVAL}
        | WHERE subject IS NOT NULL
        | EVAL _pair_key = CONCAT(subject, ${PAIR_SEPARATOR}, group_hash)
        | WHERE _pair_key IN (?pair_keys)
        | EVAL _snooze_action = CASE(
            action_type == "unsnooze", "unsnooze",
            action_type == "snooze" AND (expiry IS NULL OR expiry > ${minLastEventTimestamp}::datetime), "snooze",
            action_type == "snooze", "snooze_expired"
          )
        | STATS
            last_snooze_action = LAST(_snooze_action, @timestamp),
            source = LAST(source, @timestamp),
            space_id = LAST(space_id, @timestamp),
            rule_id = LAST(rule_id, @timestamp)
          BY subject, group_hash
        | EVAL should_suppress = last_snooze_action == "snooze"
        | KEEP rule_id, group_hash, should_suppress, last_snooze_action, source, space_id
        | LIMIT ${ESQL_QUERY_ROW_LIMIT}`;

      return toRequestWithInLists(query, { ...preFilter.lists, pair_keys: chunk });
    }
  );
};

// Returns one request per chunk (see ESQL_IN_CLAUSE_LITERAL_BUDGET_BYTES). Safe to concat:
// STATS aggregates by action_group_id, the same key used for chunking.
export const getLastNotifiedTimestampsQueries = (
  actionGroupIds: ActionGroupId[]
): EsqlRequest[] => {
  return chunkInClauseLiterals(actionGroupIds).map((chunk) => {
    const query = esql`FROM ${ALERT_ACTIONS_DATA_STREAM}
      | WHERE action_type == "notified" AND action_group_id IN (?action_group_ids)
      | STATS last_notified = MAX(@timestamp), alert_status = LAST(alert_status, @timestamp) BY action_group_id
      | KEEP action_group_id, last_notified, alert_status
      | LIMIT ${ESQL_QUERY_ROW_LIMIT}`;

    return toRequestWithInLists(query, { action_group_ids: chunk });
  });
};

// Hydration pass for alert `data`: fetches the full `data` blob from `.rule-events` for the
// surviving dispatchable alerts only (at most 10 000 after the scan-pass LIMIT).
//
// Ordering is load-bearing:
//   - WHERE is the first command so type, alert.id, and the @timestamp range all push down to
//     Lucene; _source is never fetched for non-matching documents.
//   - JSON_EXTRACT sits after WHERE so _source is materialised only for the matching rows.
//   - DROP _source removes it before the STATS buffer.
//
// gte/lte are inlined as ::datetime literals (not passed via the DSL filter) so the builder
// keeps the same EsqlRequest[] shape as its siblings and the range stays part of the ES|QL plan.
//
// LAST(data_json, @timestamp) picks the same event the scan reported as
// last_event_timestamp = MAX(@timestamp), so `data` matches the alert's other fields.
//
// Builds a single request without chunking: the caller must pass ids that fit the statement
// budget, i.e. one chunk of `chunkInClauseLiterals` or a slice of it. Safe to concat: STATS
// aggregates by alert_id.
export interface TimestampBounds {
  gte: string;
  lte: string;
}

export const getAlertDataQuery = (
  alertIds: readonly string[],
  { gte, lte }: TimestampBounds
): EsqlRequest => {
  const query = esql`FROM ${ALERT_EVENTS_DATA_STREAM} METADATA _source
      | WHERE type == ${ALERT_EVENT_TYPE}
          AND alert.id IN (?alert_ids)
          AND @timestamp >= ${gte}::datetime
          AND @timestamp <= ${lte}::datetime
      | EVAL alert_id = alert.id, data_json = JSON_EXTRACT(_source, "$.data")
      | DROP _source
      | STATS data_json = LAST(data_json, @timestamp) BY alert_id
      | KEEP alert_id, data_json
      | LIMIT ${ESQL_QUERY_ROW_LIMIT}`;

  return toRequestWithInLists(query, { alert_ids: alertIds });
};

// Returns one request per chunk (see ALREADY_NOTIFIED_IN_CLAUSE_LITERAL_BUDGET_BYTES). The group
// and alert IN lists alone also match unrequested combinations of the two, which could push
// requested pairs past the row limit; the pair-key filter keeps at most one row per requested pair,
// and a chunk holds at most ESQL_QUERY_ROW_LIMIT pairs, so no row is ever truncated.
// The IN lists must stay in front of it: they are served by the index, the computed key is not.
//
// Matches only `notified` records carrying an alert_id. Records written before notified became
// per-alert have none, so they never mark content as handled: a legacy record can cause a
// duplicate, never a loss.
export const getAlreadyNotifiedQueries = (groups: readonly ActionGroup[]): EsqlRequest[] => {
  const pairsByKey = new Map<string, { groupId: ActionGroupId; alertId: string }>();
  for (const group of groups) {
    for (const { alert_id: alertId } of group.alerts) {
      pairsByKey.set(alreadyNotifiedPairKey(group.id, alertId), { groupId: group.id, alertId });
    }
  }

  return chunkInClauseLiterals(
    [...pairsByKey.keys()],
    ALREADY_NOTIFIED_IN_CLAUSE_LITERAL_BUDGET_BYTES
  ).map((chunk) => {
    const pairs = chunk.flatMap((key) => {
      const pair = pairsByKey.get(key);
      return pair ? [pair] : [];
    });
    const query = esql`FROM ${ALERT_ACTIONS_DATA_STREAM}
        | WHERE action_type == "notified" AND action_group_id IN (?action_group_ids) AND alert_id IN (?alert_ids)
        | EVAL _pair_key = CONCAT(action_group_id, ${PAIR_SEPARATOR}, alert_id)
        | WHERE _pair_key IN (?pair_keys)
        | STATS notified_through = MAX(last_series_event_timestamp) BY action_group_id, alert_id
        | KEEP action_group_id, alert_id, notified_through
        | LIMIT ${ESQL_QUERY_ROW_LIMIT}`;

    return toRequestWithInLists(query, {
      action_group_ids: pairs.map(({ groupId }) => groupId),
      alert_ids: pairs.map(({ alertId }) => alertId),
      pair_keys: chunk,
    });
  });
};

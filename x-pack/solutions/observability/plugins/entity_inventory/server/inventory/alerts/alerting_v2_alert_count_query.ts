/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityDefinitionWithoutId } from '@kbn/entity-store/common';
import type { GeneratedQuery } from '../generator';
import { ENTITY_ID_COLUMN, InventoryDefinitionError, resolveIdentityPlan } from '../generator';
import { quoteIdentifier } from '../generator/esql_syntax';
import { assertParses } from '../generator/parse_guard';
import { toV2AlertIdentity, V2_ALERT_GROUPING_PREFIX } from './alert_identity';

/** The alerting v2 events data stream. Its events, not a per-alert document, hold an alert's state. */
export const V2_ALERT_INDEX = '.rule-events';

/**
 * How far back the count looks for events. An alert counts when its newest event, read from this
 * window, says it is active. An alert whose newest event is older is not counted, even when its rule
 * still runs: a rule that holds an alert active (`no_data` strategy `keep_last`, or an activate
 * lock) writes only one marker event when the alert goes quiet, and writes nothing after that, so a
 * held alert leaves the window one day after its last event.
 *
 * The group values of an alert must be in the window too. Only an event for a row of the rule's
 * query carries them; the events a rule writes for an alert without such a row (`no_data`, a
 * recovery, or the continued breach of a rule with a recovery query whose data neither breaches nor
 * recovers) carry an empty `data`. So an alert whose last row is older than the window is not
 * counted, even while those events keep it active. Reading older events for its values would make
 * the cost of the query grow with the whole history of the alerts instead of with the window.
 */
export const V2_ALERT_LOOKBACK_MS = 24 * 60 * 60 * 1000;

/** The most entity ids one count query returns. Reaching it is reported, not hidden. */
export const MAX_V2_ALERT_COUNT_ROWS = 10_000;

/**
 * The most rule ids one count query is given. Each id is sent as a query parameter, so a space with
 * more rules than this cannot be counted correctly and is reported instead.
 */
export const MAX_V2_RULE_IDS = 1_000;

/** The column holding the count of active alerts per entity id. */
export const V2_ALERT_COUNT_COLUMN = 'alerts';

const TIMESTAMP = quoteIdentifier('@timestamp');
const DATA = quoteIdentifier('data');
const ALERT_ID = quoteIdentifier('alert.id');
const RULE_ID = quoteIdentifier('rule.id');
const ALERT_STATUS = quoteIdentifier('alert.status');
const ENTITY_ID = quoteIdentifier(ENTITY_ID_COLUMN);

// Field names are written into string literals, because `FIELD_EXTRACT` takes the key as a string.
// Allowing only characters a field path is made of keeps a definition from changing the query.
const SAFE_FIELD_NAME = /^[A-Za-z0-9_@-]+(\.[A-Za-z0-9_@-]+)*$/;

const assertSafeField = (field: string): void => {
  if (!SAFE_FIELD_NAME.test(field)) {
    throw new InventoryDefinitionError(
      `identity field "${field}" cannot be read from alerting v2 events: use letters, digits, "_", "@", "-" and "." only`
    );
  }
};

/** An alerting v2 rule that exists in a space, with the fields it groups its alerts by. */
export interface V2AlertRule {
  id: string;
  /** The `grouping.fields` of the rule; empty for a rule that does not group. */
  groupingFields: readonly string[];
}

/**
 * Keeps the rules whose alerts can be attributed to an entity of the definition: the rules that
 * group by at least one identity field.
 *
 * The `data` of an event is the whole result row of the rule's query, not only the values it grouped
 * by. For a rule that does not group, every row shares one alert, and for a rule that groups by
 * other fields, the identity fields in a row can belong to any row of the alert. Only a field the
 * rule grouped by identifies the alert, so no other rule is counted.
 */
export const selectRulesForIdentity = (
  definition: EntityDefinitionWithoutId,
  rules: readonly V2AlertRule[]
): V2AlertRule[] => {
  const { fields } = toV2AlertIdentity(definition);
  return rules.filter(({ groupingFields }) =>
    groupingFields.some((field) => fields.includes(field))
  );
};

export interface V2AlertCountScope {
  spaceId: string;
  /** Only events at or after this time are read; see {@link V2_ALERT_LOOKBACK_MS}. */
  from: Date;
  /**
   * The rules that exist in the space and group by an identity field, as
   * {@link selectRulesForIdentity} returns them. Events keep their `rule.id` after the rule is
   * deleted, so only the alerts of these rules are counted. Must not be empty.
   */
  rules: readonly V2AlertRule[];
}

/**
 * Builds the query that counts the active alerting v2 alerts of every entity of a type. A v2 rule
 * keeps the values it grouped by inside the flattened `data` of each event, so the query extracts
 * every identity field with `FIELD_EXTRACT`, reduces the events to one row per alert, and then
 * runs the definition's own presence filter and id evaluation, so the ids match the list's.
 *
 * Only events of the given rules are read, so the alerts of a deleted rule are not counted (a
 * deliberate choice, see the comment at the filter). Each identity field is read only from the
 * events of the rules that group by it; see {@link selectRulesForIdentity}.
 *
 * Counts alerts whose status is `active`. An alert that is `pending` or `recovering` is not counted,
 * as the classic count counts only active alerts.
 *
 * Per alert, the status comes from its newest event of any kind. Each group value comes from its
 * newest event that has one, because later `no_data` events carry no payload.
 *
 * Needs `FIELD_EXTRACT`, a preview ES|QL function on the stack (generally available on
 * serverless), so a stack that lacks it answers with an error the caller reports.
 *
 * Throws `InventoryDefinitionError` when the identity cannot be read from an event.
 */
export const buildAlertingV2AlertCountQuery = (
  definition: EntityDefinitionWithoutId,
  { spaceId, from, rules }: V2AlertCountScope
): GeneratedQuery => {
  if (rules.length === 0 || rules.length > MAX_V2_RULE_IDS) {
    throw new InventoryDefinitionError(
      `a count over alerting v2 events needs between 1 and ${MAX_V2_RULE_IDS} rules, got ${rules.length}`
    );
  }
  const { definition: renamed, fields } = toV2AlertIdentity(definition);
  fields.forEach(assertSafeField);
  const ruleParams = rules.map(({ id, groupingFields }, index) => ({
    name: `rule_id_${index}`,
    id,
    groupingFields,
  }));
  const { presenceFilter, idEvaluation } = resolveIdentityPlan(renamed);

  // A field is read only from the events of the rules that group by it. A field no rule groups by is
  // an empty column, which the identity logic treats as absent.
  const extractFrom = (field: string): string => {
    const grouping = ruleParams
      .filter(({ groupingFields }) => groupingFields.includes(field))
      .map(({ name }) => `?${name}`);
    return grouping.length > 0
      ? `CASE(${RULE_ID} IN (${grouping.join(', ')}), FIELD_EXTRACT(${DATA}, "${field}"))`
      : 'TO_STRING(null)';
  };

  const extracted = fields.map((field, index) => ({
    field,
    value: extractFrom(field),
    raw: `extracted_${index}`,
    column: quoteIdentifier(`${V2_ALERT_GROUPING_PREFIX}${field}`),
  }));

  const esql = [
    `FROM ${V2_ALERT_INDEX}`,
    `| WHERE ${TIMESTAMP} >= ?from AND type == "alert" AND space_id == ?spaceId`,
    // Alerts of a deleted rule are dropped here, on purpose. Deleting a rule writes no closing event,
    // so its alerts keep a last status of "active" in `.rule-events` and would be counted until they
    // age out of the lookback. Keeping only the rules that still exist hides them at once.
    `| WHERE ${RULE_ID} IN (${ruleParams.map(({ name }) => `?${name}`).join(', ')})`,
    `| EVAL ${extracted.map(({ value, raw }) => `${raw} = ${value}`).join(', ')}`,
    `| STATS last_status = LAST(${ALERT_STATUS}, ${TIMESTAMP}), ${extracted
      .map(({ raw, column }) => `${column} = LAST(${raw}, ${TIMESTAMP}) WHERE ${raw} IS NOT NULL`)
      .join(', ')} BY ${ALERT_ID}`,
    '| WHERE last_status == "active"',
    `| WHERE ${presenceFilter}`,
    `| EVAL ${idEvaluation}`,
    // Every row is one alert here, so counting rows is exact.
    `| STATS ${V2_ALERT_COUNT_COLUMN} = COUNT(*) BY ${ENTITY_ID}`,
    `| SORT ${V2_ALERT_COUNT_COLUMN} DESC, ${ENTITY_ID} ASC`,
    `| LIMIT ${MAX_V2_ALERT_COUNT_ROWS}`,
  ].join('\n');
  assertParses(esql);
  return {
    esql,
    params: [
      { from: from.toISOString() },
      { spaceId },
      ...ruleParams.map(({ name, id }) => ({ [name]: id })),
    ],
  };
};

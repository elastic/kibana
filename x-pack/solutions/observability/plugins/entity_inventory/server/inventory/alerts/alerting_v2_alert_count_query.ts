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
 * window, says it is active, so an active alert whose rule stopped running more than this long ago
 * is not counted. A rule that runs reports an event on every evaluation, so a running alert is
 * always inside the window.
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

export interface V2AlertCountScope {
  spaceId: string;
  /** Only events at or after this time are read; see {@link V2_ALERT_LOOKBACK_MS}. */
  from: Date;
  /**
   * The ids of the rules that exist in the space. Events keep their `rule.id` after the rule is
   * deleted, so only the alerts of these rules are counted. Must not be empty.
   */
  ruleIds: readonly string[];
}

/**
 * Builds the query that counts the active alerting v2 alerts of every entity of a type. A v2 rule
 * keeps the values it grouped by inside the flattened `data` of each event, so the query extracts
 * every identity field with `FIELD_EXTRACT`, reduces the events to one row per alert, and then
 * runs the definition's own presence filter and id evaluation, so the ids match the list's.
 *
 * Only events of the rules in `ruleIds` are read, so the alerts of a deleted rule are not counted
 * (a deliberate choice, see the comment at the filter).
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
  { spaceId, from, ruleIds }: V2AlertCountScope
): GeneratedQuery => {
  if (ruleIds.length === 0 || ruleIds.length > MAX_V2_RULE_IDS) {
    throw new InventoryDefinitionError(
      `a count over alerting v2 events needs between 1 and ${MAX_V2_RULE_IDS} rule ids, got ${ruleIds.length}`
    );
  }
  const { definition: renamed, fields } = toV2AlertIdentity(definition);
  fields.forEach(assertSafeField);
  const ruleParams = ruleIds.map((id, index) => ({ name: `rule_id_${index}`, id }));
  const { presenceFilter, idEvaluation } = resolveIdentityPlan(renamed);

  const extracted = fields.map((field, index) => ({
    field,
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
    `| EVAL ${extracted
      .map(({ field, raw }) => `${raw} = FIELD_EXTRACT(${DATA}, "${field}")`)
      .join(', ')}`,
    `| STATS last_status = LAST(${ALERT_STATUS}, ${TIMESTAMP}), ${extracted
      .map(({ raw, column }) => `${column} = LAST(${raw}, ${TIMESTAMP}) WHERE ${raw} IS NOT NULL`)
      .join(', ')} BY ${ALERT_ID}`,
    '| WHERE last_status == "active"',
    `| WHERE ${presenceFilter}`,
    `| EVAL ${idEvaluation}`,
    `| STATS ${V2_ALERT_COUNT_COLUMN} = COUNT_DISTINCT(${ALERT_ID}) BY ${ENTITY_ID}`,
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

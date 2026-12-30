/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlRuleCreateProps } from '@kbn/security-solution-plugin/common/api/detection_engine';

/**
 * Options of the ES|QL `EQL` source command, written in its `WITH { ... }` clause.
 * The ES|QL rule type has no rule fields for these, so they travel inside the query.
 */
export interface EqlCommandOptions {
  /** replaces the EQL rule field `event_category_override` */
  event_category_field?: string;
  /** replaces the EQL rule field `timestamp_field` */
  timestamp_field?: string;
  /** replaces the EQL rule field `tiebreaker_field` */
  tiebreaker_field?: string;
  size?: number;
  result_position?: 'head' | 'tail';
}

const quoteIndexIfNeeded = (index: string) =>
  /^[\w.*:-]+$/.test(index) ? index : `"${index.replace(/"/g, '\\"')}"`;

/**
 * Wraps an EQL query in the ES|QL `EQL` source command:
 *
 *   EQL <index>[, <index>] "<eql query>" METADATA _id, _index [WITH {...}]
 */
export const getEqlCommandQuery = (
  index: string[],
  eqlQuery: string,
  options: EqlCommandOptions = {}
): string => {
  const escapedEql = eqlQuery.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const withClause = Object.keys(options).length > 0 ? ` WITH ${JSON.stringify(options)}` : '';

  return `EQL ${index
    .map(quoteIndexIfNeeded)
    .join(', ')} "${escapedEql}" METADATA _id, _index${withClause}`;
};

/**
 * The ES|QL rule type counterpart of `getEqlRuleForAlertTesting`: the same defaults, with the
 * EQL query run through the ES|QL `EQL` source command instead of the EQL rule type.
 *
 * @param index The indices the EQL query runs against. They are written into the ES|QL query.
 * @param eqlQuery The EQL query, `any where true` by default as in `getEqlRuleForAlertTesting`.
 * @param options Options for the `WITH` clause of the `EQL` command.
 * @param ruleId The optional ruleId which is eql-command-rule by default.
 * @param enabled Enables the rule on creation or not. Defaulted to true.
 */
export const getEqlCommandRuleForAlertTesting = (
  index: string[],
  eqlQuery = 'any where true',
  options: EqlCommandOptions = {},
  ruleId = 'eql-command-rule',
  enabled = true
): EsqlRuleCreateProps => ({
  name: 'Alert Testing Query',
  description: 'Tests a simple query',
  enabled,
  risk_score: 1,
  rule_id: ruleId,
  severity: 'high',
  type: 'esql',
  language: 'esql',
  query: getEqlCommandQuery(index, eqlQuery, options),
  from: '1900-01-01T00:00:00.000Z',
});

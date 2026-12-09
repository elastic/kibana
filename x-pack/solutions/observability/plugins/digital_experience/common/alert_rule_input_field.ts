/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import {
  ALERT_GROUP_BY_FIELDS,
  ALERT_TEMPLATE_IDS,
  type CreateAlertRuleInput,
} from './types/alerts';

/**
 * The column carrying a rule's template settings, so the rule builder can reopen the rule. Rule
 * metadata is strict and its `builder` holds only a type, and builders reopen a rule from its
 * query alone. It is a string literal rather than a comment because the rule form re-prints
 * queries without comments.
 */
export const ALERT_RULE_INPUT_FIELD = 'digital_experience_rule';

// The rule form owns these, so they stay out of the query and can't go stale in it.
const RULE_OWNED_KEYS: ReadonlySet<string> = new Set([
  'name',
  'every',
  'lookback',
  'routingTags',
  'enabled',
]);

const ESQL_UNESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t' };

const INPUT_LITERAL_PATTERN = new RegExp(
  `\\b${ALERT_RULE_INPUT_FIELD}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`
);

const isOptionalNumber = (value: unknown): boolean =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value));

const isOptionalString = (value: unknown): boolean =>
  value === undefined || typeof value === 'string';

const isAlertRuleInput = (value: unknown): value is CreateAlertRuleInput => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const {
    templateId,
    serviceName,
    threshold,
    recoveryThreshold,
    minSamples,
    groupBy,
    environment,
  } = value as Record<string, unknown>;
  return (
    ALERT_TEMPLATE_IDS.some((id) => id === templateId) &&
    typeof serviceName === 'string' &&
    serviceName.length > 0 &&
    isOptionalNumber(threshold) &&
    isOptionalNumber(recoveryThreshold) &&
    isOptionalNumber(minSamples) &&
    isOptionalString(environment) &&
    (groupBy === undefined ||
      (Array.isArray(groupBy) &&
        groupBy.every((field) => ALERT_GROUP_BY_FIELDS.some((allowed) => allowed === field))))
  );
};

/** The ES|QL `EVAL` that carries a rule's template settings; it must follow the query's `STATS`. */
export const buildAlertRuleInputEval = (input: CreateAlertRuleInput): string =>
  `| EVAL ${ALERT_RULE_INPUT_FIELD} = ${escapeStringValue(
    JSON.stringify(
      Object.fromEntries(Object.entries(input).filter(([key]) => !RULE_OWNED_KEYS.has(key)))
    )
  )}`;

/** The template settings carried in a rule's query, or `null` when the query has none. */
export const readAlertRuleInput = (query: string): CreateAlertRuleInput | null => {
  const match = INPUT_LITERAL_PATTERN.exec(query);
  if (!match) {
    return null;
  }
  const json = match[1].replace(/\\(.)/g, (_, char: string) => ESQL_UNESCAPES[char] ?? char);
  try {
    const parsed: unknown = JSON.parse(json);
    return isAlertRuleInput(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * What an exception item applies to. The property is optional and has one value:
 * - `rule_result_fields`: the fields of the rows that the rule query produces, before they become alerts. For an ES|QL rule these
 *   are the output columns of the query.
 *
 * An item without `applies_to` applies to the fields of the documents of the source indices, before the query runs. This is how
 * every exception works today.
 */
export const EXCEPTION_APPLIES_TO = {
  RULE_RESULT_FIELDS: 'rule_result_fields',
} as const;

export type ExceptionAppliesTo = (typeof EXCEPTION_APPLIES_TO)[keyof typeof EXCEPTION_APPLIES_TO];

export const EXCEPTION_APPLIES_TO_VALUES: readonly ExceptionAppliesTo[] =
  Object.values(EXCEPTION_APPLIES_TO);

export const isRuleResultFieldsItem = (item: { applies_to?: ExceptionAppliesTo | null }): boolean =>
  item.applies_to === EXCEPTION_APPLIES_TO.RULE_RESULT_FIELDS;

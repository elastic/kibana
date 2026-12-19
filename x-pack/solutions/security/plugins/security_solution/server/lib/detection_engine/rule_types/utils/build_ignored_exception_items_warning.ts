/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';

import { describeExceptionItems } from './describe_exception_items';

/**
 * The warning for a rule that is not an ES|QL rule and has exception items that apply to the rule result fields. The rule does not
 * apply these items, and the warning tells the user, who would otherwise see the alerts that the items exclude in an ES|QL rule.
 */
export const buildIgnoredExceptionItemsWarning = (
  items: readonly ExceptionListItemSchema[]
): string | undefined => {
  if (items.length === 0) {
    return undefined;
  }
  const summary =
    items.length === 1
      ? 'The rule did not apply 1 exception item because it applies to rule result fields, which only ES|QL rules have:'
      : `The rule did not apply ${items.length} exception items because they apply to rule result fields, which only ES|QL rules have:`;
  return [summary, ...describeExceptionItems(items)].join('\n');
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';

import { describeExceptionItems } from '../../../utils/describe_exception_items';
import type { EndStageItem, SkippedItem } from './types';
import { SkipReasonCode } from './types';

const buildWarning = ({
  items,
  one,
  many,
}: {
  items: readonly ExceptionListItemSchema[];
  one: string;
  many: (count: number) => string;
}): string[] =>
  items.length === 0
    ? []
    : [
        [items.length === 1 ? one : many(items.length), ...describeExceptionItems(items)].join(
          '\n'
        ),
      ];

/**
 * The warnings for the exception items on a column that the query does not output (or outputs with the type `null`). ES|QL rejects such a
 * column, so the rule does not write the entry, and the DSL filter behaves the same way for a field that exists nowhere. The rule keeps running
 * and the warnings tell what it did instead, one message for each case:
 * 1. Items with an inclusive entry on the column are skipped, because they never match.
 * 2. Items with only exclusive entries on such columns exclude every row.
 * 3. Items with exclusive entries on such columns and other entries have the exclusive entries left out.
 */
export const buildAbsentColumnWarnings = ({
  endStageItems,
  skippedItems,
}: {
  endStageItems: readonly EndStageItem[];
  skippedItems: readonly SkippedItem[];
}): string[] => [
  ...buildWarning({
    items: skippedItems
      .filter(({ code }) => code === SkipReasonCode.ItemNeverMatches)
      .map(({ item }) => item),
    one: 'The rule did not apply 1 exception item. It has an entry on a column that the query does not output, which means that the item can never match:',
    many: (count) =>
      `The rule did not apply ${count} exception items. Each has an entry on a column that the query does not output, which means that the item can never match:`,
  }),
  ...buildWarning({
    items: endStageItems.filter(({ excludesEveryRow }) => excludesEveryRow).map(({ item }) => item),
    one: 'The rule creates no alerts because 1 exception item excludes every row. Every entry of the item uses an exclusive operator on a column that the query does not output:',
    many: (count) =>
      `The rule creates no alerts because ${count} exception items exclude every row. Every entry of each item uses an exclusive operator on a column that the query does not output:`,
  }),
  ...buildWarning({
    items: endStageItems
      .filter(
        ({ excludesEveryRow, leftOutEntries }) => !excludesEveryRow && leftOutEntries !== undefined
      )
      .map(({ item }) => item),
    one: 'The rule left out entries of 1 exception item because they use an exclusive operator on a column that the query does not output. The rest of the item applies:',
    many: (count) =>
      `The rule left out entries of ${count} exception items because they use an exclusive operator on a column that the query does not output. The rest of each item applies:`,
  }),
];

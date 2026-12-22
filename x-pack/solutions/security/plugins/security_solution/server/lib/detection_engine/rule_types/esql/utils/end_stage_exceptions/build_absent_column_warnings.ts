/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Entry } from '@kbn/securitysolution-io-ts-list-types';

import type { DescribedExceptionItem } from '../../../utils/describe_exception_items';
import { writeExceptionItems } from '../../../utils/describe_exception_items';
import type { EndStageItem, SkippedItem } from './types';
import { SkipReasonCode } from './types';

const NOT_OUTPUT = 'the query does not output this column.';
const LEFT_OUT = `${NOT_OUTPUT} Left out.`;

const noteEntries = (entries: readonly Entry[], note: string): Map<Entry, string[]> =>
  new Map(entries.map((entry) => [entry, [note]]));

/** The skipped items that never match, one for each item, with a note on each of its entries on a column that the query does not output. */
const describeNeverMatchingItems = (
  skippedItems: readonly SkippedItem[]
): DescribedExceptionItem[] => {
  const items = new Map<string, { item: SkippedItem['item']; entries: Entry[] }>();
  const neverMatching = skippedItems.filter(({ code }) => code === SkipReasonCode.ItemNeverMatches);
  for (const { item, entry } of neverMatching) {
    const key = `${item.list_id}/${item.item_id}`;
    const group = items.get(key) ?? { item, entries: [] };
    if (entry !== undefined) {
      group.entries.push(entry);
    }
    items.set(key, group);
  }
  return [...items.values()].map(({ item, entries }) => ({
    item,
    entryNotes: noteEntries(entries, NOT_OUTPUT),
  }));
};

/**
 * The warnings for the exception items on a column that the query does not output (or outputs with the type `null`). ES|QL rejects such a
 * column, so the rule does not write the entry, and the DSL filter behaves the same way for a field that exists nowhere. The rule keeps running
 * and the warnings tell what it did instead, one message for each case:
 * 1. Items with an inclusive entry on the column are skipped, because they never match.
 * 2. Items with only exclusive entries on such columns exclude every row.
 * 3. Items with exclusive entries on such columns and other entries have the exclusive entries left out.
 * Each message shows the conditions of the items by value, and notes the conditions on the column that the query does not output.
 */
export const buildAbsentColumnWarnings = ({
  endStageItems,
  skippedItems,
}: {
  endStageItems: readonly EndStageItem[];
  skippedItems: readonly SkippedItem[];
}): string[] =>
  [
    writeExceptionItems({
      header:
        'The rule skipped these exception items. A condition on a column that the query does not output can never be true:',
      items: describeNeverMatchingItems(skippedItems),
    }),
    writeExceptionItems({
      header:
        'The rule creates no alerts because these exception items exclude every row. Conditions such as "is not" on a column that the query does not output are true for every row:',
      items: endStageItems
        .filter(({ excludesEveryRow }) => excludesEveryRow)
        .map(({ item, leftOutEntries = [] }) => ({
          item,
          entryNotes: noteEntries(leftOutEntries, NOT_OUTPUT),
        })),
    }),
    writeExceptionItems({
      header:
        'The rule left out conditions of these exception items. Conditions such as "is not" on a column that the query does not output are true for every row. The rest of each item applies:',
      items: endStageItems
        .filter(
          ({ excludesEveryRow, leftOutEntries }) =>
            !excludesEveryRow && leftOutEntries !== undefined
        )
        .map(({ item, leftOutEntries = [] }) => ({
          item,
          entryNotes: noteEntries(leftOutEntries, LEFT_OUT),
        })),
    }),
  ].filter((warning): warning is string => warning !== undefined);

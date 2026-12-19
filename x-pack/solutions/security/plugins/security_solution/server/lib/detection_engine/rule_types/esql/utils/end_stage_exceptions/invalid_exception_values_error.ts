/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Entry, ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';

import type { DescribedExceptionItem } from '../../../utils/describe_exception_items';
import { writeExceptionItems } from '../../../utils/describe_exception_items';
import type { SkippedItem } from './types';

/** Groups the reasons by exception item, in the order of the first reason of each item, and writes each reason once. */
const describeInvalidItems = (skippedItems: readonly SkippedItem[]): DescribedExceptionItem[] => {
  const groups = new Map<
    string,
    { item: ExceptionListItemSchema; itemNotes: string[]; entryNotes: Map<Entry, string[]> }
  >();
  for (const { item, entry, explanation } of skippedItems) {
    const key = `${item.list_id}/${item.item_id}`;
    const group = groups.get(key) ?? { item, itemNotes: [], entryNotes: new Map() };
    const notes = entry === undefined ? group.itemNotes : (group.entryNotes.get(entry) ?? []);
    if (!notes.includes(explanation)) {
      notes.push(explanation);
    }
    if (entry !== undefined) {
      group.entryNotes.set(entry, notes);
    }
    groups.set(key, group);
  }
  return [...groups.values()];
};

/**
 * Thrown before the query runs when an exception item cannot be written at the end of the query: its column has a type that is not
 * supported, a value or an operator does not fit the type of its column, it has no entries, or it has an entry that the exceptions API
 * refuses (a nested or list entry, `os_types`, an "is one of" entry without values). The message names each item, shows its conditions
 * by value, and says what is wrong with the condition that causes each problem.
 */
export class InvalidExceptionValuesError extends Error {
  public readonly invalidItems: readonly SkippedItem[];

  constructor(invalidItems: readonly SkippedItem[]) {
    super(
      writeExceptionItems({
        header: 'Cannot apply the following exception items:',
        items: describeInvalidItems(invalidItems),
      }) ?? ''
    );
    this.name = 'InvalidExceptionValuesError';
    this.invalidItems = invalidItems;
  }
}

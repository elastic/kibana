/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  describeExceptionItem,
  describeOthers,
  nameEntries,
} from '../../../utils/describe_exception_items';
import type { SkippedItem } from './types';

/** The reason of an item, with the fields that cause it unless the explanation names them already. */
const describeReason = ({ explanation, fields }: SkippedItem): string => {
  const unnamedFields = (fields ?? []).filter((field) => !explanation.includes(`"${field}"`));
  return unnamedFields.length > 0
    ? `${explanation}, in the field "${unnamedFields.join('", "')}"`
    : explanation;
};

/**
 * Thrown before the query runs when an exception item cannot be written at the end of the query: its column has a type that is not
 * supported, a value or an operator does not fit the type of its column, or it has no entries. The message writes each reason once, with
 * the items that have it below.
 */
export class InvalidExceptionValuesError extends Error {
  public readonly invalidItems: readonly SkippedItem[];

  constructor(invalidItems: readonly SkippedItem[]) {
    // the message of a rule status stays short: it names only the first pairs of a reason and an item
    const { named, others } = nameEntries(invalidItems);
    const itemsByReason = new Map<string, string[]>();
    for (const invalidItem of named) {
      const reason = describeReason(invalidItem);
      itemsByReason.set(reason, [
        ...(itemsByReason.get(reason) ?? []),
        describeExceptionItem(invalidItem.item),
      ]);
    }
    const lines = [...itemsByReason].flatMap(([reason, items]) => [
      `- ${reason}`,
      ...items.map((item) => `  - ${item}`),
    ]);
    super(
      [
        'The rule did not run because these exception items cannot be used at the end of the query:',
        ...lines,
        ...describeOthers(others),
        'Fix or delete these exception items.',
      ].join('\n')
    );
    this.name = 'InvalidExceptionValuesError';
    this.invalidItems = invalidItems;
  }
}

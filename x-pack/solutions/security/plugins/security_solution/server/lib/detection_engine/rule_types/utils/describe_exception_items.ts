/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';

/** The most entries that a message names. The others are counted in a line `and N more`. */
const MAX_NAMED = 5;

type ExceptionItemReference = Pick<ExceptionListItemSchema, 'name' | 'item_id' | 'list_id'>;

/** The text that names an exception item in the messages of a rule: `"Item A" (item_a) in list list_a`. */
export const describeExceptionItem = ({
  name,
  item_id: itemId,
  list_id: listId,
}: ExceptionItemReference): string => `"${name}" (${itemId}) in list ${listId}`;

/** Splits the entries that a message names from the number of entries that it leaves out. */
export const nameEntries = <T>(entries: readonly T[]): { named: T[]; others: number } => {
  return {
    named: entries.slice(0, MAX_NAMED),
    others: Math.max(entries.length - MAX_NAMED, 0),
  };
};

/** The line that counts the entries that a message does not name, or no line when it names all of them. */
export const describeOthers = (others: number): string[] =>
  others > 0 ? [`and ${others} more`] : [];

/** One line for each exception item, as `- "Item A" (item_a) in list list_a`, and a line that counts the items that are not named. */
export const describeExceptionItems = (items: readonly ExceptionItemReference[]): string[] => {
  const { named, others } = nameEntries(items);
  return [...named.map((item) => `- ${describeExceptionItem(item)}`), ...describeOthers(others)];
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { truncate } from 'lodash';
import type { Entry, ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';
import { ListOperatorEnum, ListOperatorTypeEnum } from '@kbn/securitysolution-io-ts-list-types';

import { getOperatorLabel } from './operator_labels';

/** The most values of an "is one of" condition that a message shows. */
export const MAX_VALUES_PER_ENTRY = 10;
/** The longest value that a message shows. */
export const MAX_VALUE_LENGTH = 100;
/** The most exception items that a message names. */
const MAX_NAMED_ITEMS = 5;
/** The most conditions that a message shows for an exception item. */
const MAX_CONDITIONS_PER_ITEM = 10;
/** The longest message, as the rule execution logger limits the messages that it writes to the event log. */
const MAX_MESSAGE_LENGTH = 10240;
const LINE_INDENT = '  ';

/** The line that counts the entries that a message does not show, or no line when it shows all of them. */
export const describeOthers = (others: number): string[] =>
  others > 0 ? [`and ${others} more`] : [];

/** A value as a message shows it: quoted, and cut when it is long, because a wildcard value can be very long. */
export const quoteValue = (value: string): string =>
  JSON.stringify(truncate(value, { length: MAX_VALUE_LENGTH }));

const isExcludedEntry = (entry: Entry): boolean =>
  'operator' in entry && entry.operator === ListOperatorEnum.EXCLUDED;

const describeValue = (entry: Entry): string | undefined => {
  switch (entry.type) {
    case ListOperatorTypeEnum.MATCH_ANY: {
      const shown = entry.value.slice(0, MAX_VALUES_PER_ENTRY).map(quoteValue);
      return `[${[...shown, ...describeOthers(entry.value.length - shown.length)].join(', ')}]`;
    }
    case ListOperatorTypeEnum.MATCH:
    case ListOperatorTypeEnum.WILDCARD:
      return quoteValue(entry.value);
    default:
      return undefined;
  }
};

/** The condition of an entry by value, with the operator as the exceptions UI names it: `risk is not "low"`. */
export const describeCondition = (entry: Entry): string => {
  switch (entry.type) {
    case ListOperatorTypeEnum.NESTED:
      return `${entry.field} has nested conditions`;
    case ListOperatorTypeEnum.LIST:
      return `${entry.field} ${isExcludedEntry(entry) ? 'is not in' : 'is in'} the value list ${quoteValue(
        entry.list.id
      )}`;
    default:
      return [
        entry.field,
        getOperatorLabel(entry.type, isExcludedEntry(entry)),
        describeValue(entry),
      ]
        .filter(Boolean)
        .join(' ');
  }
};

/** An exception item that a message describes, with what it says about the item and about its conditions. */
export interface DescribedExceptionItem {
  item: ExceptionListItemSchema;
  /** The conditions to show. All the entries of the item when absent. */
  entries?: readonly Entry[];
  /** Sentences about the item as a whole. */
  itemNotes?: readonly string[];
  /** Notes about single conditions, which follow the condition after a colon. The keys are entries of the item. */
  entryNotes?: ReadonlyMap<Entry, readonly string[]>;
}

const countOthers = (count: number, noun: string): string =>
  `And ${count} more ${noun}${count === 1 ? '' : 's'}.`;

/** The conditions to show: the ones with a note come first when there are too many, and all keep the order of the item. */
const selectConditions = (
  entries: readonly Entry[],
  entryNotes: ReadonlyMap<Entry, readonly string[]>
): Entry[] => {
  if (entries.length <= MAX_CONDITIONS_PER_ITEM) {
    return [...entries];
  }
  const withNotes = entries.filter((entry) => entryNotes.has(entry));
  const withoutNotes = entries.filter((entry) => !entryNotes.has(entry));
  const chosen = new Set([...withNotes, ...withoutNotes].slice(0, MAX_CONDITIONS_PER_ITEM));
  return entries.filter((entry) => chosen.has(entry));
};

const writeItem = ({
  item: { name, item_id: itemId, list_id: listId, entries: itemEntries },
  entries = itemEntries,
  itemNotes = [],
  entryNotes = new Map(),
}: DescribedExceptionItem): string => {
  const shown = selectConditions(entries, entryNotes);
  const conditionLines = shown.map((entry) => {
    const notes = entryNotes.get(entry);
    const note = notes === undefined ? '' : `: ${notes.join(' ').replace(/\s+/g, ' ')}`;
    return `${LINE_INDENT}${describeCondition(entry)}${note}`;
  });
  const others = entries.length - shown.length;
  const lines = [
    ...conditionLines,
    ...(others > 0 ? [`${LINE_INDENT}${countOthers(others, 'condition')}`] : []),
    ...itemNotes.map((note) => `${LINE_INDENT}${note.replace(/\s+/g, ' ')}`),
  ];
  const title = `- "${name}" (Item ID: ${itemId}, List ID: ${listId})${lines.length > 0 ? ':' : ''}`;
  return [title, ...lines].join('\n');
};

/**
 * The message about exception items, in paragraphs: the `header`, one paragraph for each of the first items (its name, ids and
 * conditions by value, one for each line, with the notes about the item and its conditions), a line that counts the other items, and
 * the `footer`. Returns no message for no items.
 */
export const writeExceptionItems = ({
  header,
  items,
  footer,
}: {
  header: string;
  items: readonly DescribedExceptionItem[];
  footer?: string;
}): string | undefined => {
  if (items.length === 0) {
    return undefined;
  }
  const shown = items.slice(0, MAX_NAMED_ITEMS);
  const others = items.length - shown.length;
  const message = [
    header,
    ...shown.map(writeItem),
    ...(others > 0 ? [countOthers(others, 'exception item')] : []),
    ...(footer === undefined ? [] : [footer]),
  ].join('\n\n');
  return truncate(message, { length: MAX_MESSAGE_LENGTH });
};

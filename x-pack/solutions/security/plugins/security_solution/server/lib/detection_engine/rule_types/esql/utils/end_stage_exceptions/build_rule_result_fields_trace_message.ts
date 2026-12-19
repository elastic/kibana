/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { truncate } from 'lodash';
import type { Entry } from '@kbn/securitysolution-io-ts-list-types';
import { ListOperatorTypeEnum } from '@kbn/securitysolution-io-ts-list-types';

import { isExcluded } from './build_end_stage_clause';
import { OPERATOR_LABELS } from './operator_labels';
import type { EndStageItem } from './types';

const HEADER = 'Exception items on rule result fields';

/** The most values of an "is one of" entry that the message shows. */
export const MAX_VALUES_PER_ENTRY = 10;
/** The most entries of an item that the message shows. */
export const MAX_ENTRIES_PER_ITEM = 10;
/** The most items that the message shows. */
export const MAX_ITEMS = 50;
/** The longest value that the message shows. */
export const MAX_VALUE_LENGTH = 100;
/** The longest message, as the rule execution logger limits the messages that it writes to the event log. */
export const MAX_MESSAGE_LENGTH = 10240;

const quote = (value: string): string =>
  JSON.stringify(truncate(value, { length: MAX_VALUE_LENGTH }));

const describeValue = (entry: Entry): string | undefined => {
  if (entry.type === ListOperatorTypeEnum.MATCH_ANY) {
    const shown = entry.value.slice(0, MAX_VALUES_PER_ENTRY).map(quote);
    const others = entry.value.length - shown.length;
    return `[${[...shown, ...(others > 0 ? [`and ${others} more`] : [])].join(', ')}]`;
  }
  if (entry.type === ListOperatorTypeEnum.MATCH || entry.type === ListOperatorTypeEnum.WILDCARD) {
    return quote(entry.value);
  }
  return undefined;
};

/** The entry as the field, the operator and the value: `risk is not "low"`. */
const describeEntry = (entry: Entry): string => {
  const [included, excluded] = OPERATOR_LABELS[entry.type] ?? [entry.type, entry.type];
  const value = describeValue(entry);
  return [entry.field, isExcluded(entry) ? excluded : included, value].filter(Boolean).join(' ');
};

const describeEntries = (entries: readonly Entry[]): string => {
  const shown = entries.slice(0, MAX_ENTRIES_PER_ITEM).map(describeEntry);
  const others = entries.length - shown.length;
  return `${shown.join(' AND ')}${others > 0 ? ` and ${others} more entries` : ''}`;
};

const describeItem = ({ item, excludesEveryRow, leftOutEntries = [] }: EndStageItem): string => {
  const leftOut = new Set<Entry>(leftOutEntries);
  const applied = item.entries.filter((entry) => !leftOut.has(entry));
  return `- ${item.item_id} (${item.list_id}): ${
    excludesEveryRow ? 'excludes every row' : describeEntries(applied)
  }`;
};

/**
 * The message for the trace log of the rule: the exception items on rule result fields that are applied at the end of the query,
 * each with the entries that are applied, by value (field, operator and value). The items can change after the run, so the message holds what ran and not
 * only their ids. Skipped items, items that fail the rule and the entries that are left out are not in it, because the warnings and the error of the rule report them.
 * Returns `undefined` when no item is applied.
 */
export const buildRuleResultFieldsTraceMessage = (
  endStageItems: readonly EndStageItem[]
): string | undefined => {
  if (endStageItems.length === 0) {
    return undefined;
  }
  const shown = endStageItems.slice(0, MAX_ITEMS).map(describeItem);
  const others = endStageItems.length - shown.length;
  return truncate([HEADER, ...shown, ...(others > 0 ? [`and ${others} more`] : [])].join('\n'), {
    length: MAX_MESSAGE_LENGTH,
  });
};

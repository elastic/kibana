/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { truncate } from 'lodash';
import type { Entry } from '@kbn/securitysolution-io-ts-list-types';

import {
  MAX_VALUES_PER_ENTRY,
  MAX_VALUE_LENGTH,
  describeCondition,
  describeOthers,
} from '../../../utils/describe_exception_items';
import type { EndStageItem } from './types';

export { MAX_VALUES_PER_ENTRY, MAX_VALUE_LENGTH };

const HEADER = 'Exception items on rule result fields';

/** The most entries of an item that the message shows. */
export const MAX_ENTRIES_PER_ITEM = 10;
/** The most items that the message shows. */
export const MAX_ITEMS = 50;
/** The longest message, as the rule execution logger limits the messages that it writes to the event log. */
export const MAX_MESSAGE_LENGTH = 10240;

const describeEntries = (entries: readonly Entry[]): string => {
  const shown = entries.slice(0, MAX_ENTRIES_PER_ITEM).map(describeCondition);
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
  return truncate([HEADER, ...shown, ...describeOthers(others)].join('\n'), {
    length: MAX_MESSAGE_LENGTH,
  });
};

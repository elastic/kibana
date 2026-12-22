/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Entry } from '@kbn/securitysolution-io-ts-list-types';

import type { DescribedExceptionItem } from '../../../utils/describe_exception_items';
import { writeExceptionItems } from '../../../utils/describe_exception_items';
import type { ExceptionStageCcsFailure } from './get_exception_stage_ccs_failures';
import type { EndStageFunction, ExceptionFunctionUsage } from './types';

/** The exception items that need a function, each with a note on the conditions that need one. */
const describeItems = (usages: readonly ExceptionFunctionUsage[]): DescribedExceptionItem[] => {
  const items = new Map<
    string,
    { item: ExceptionFunctionUsage['item']; functions: Map<Entry, EndStageFunction[]> }
  >();
  for (const { item, entry, function: fn } of usages) {
    const key = `${item.list_id}/${item.item_id}`;
    const group = items.get(key) ?? { item, functions: new Map() };
    const functions = group.functions.get(entry) ?? [];
    if (!functions.includes(fn)) {
      functions.push(fn);
    }
    group.functions.set(entry, functions);
    items.set(key, group);
  }
  return [...items.values()].map(({ item, functions }) => ({
    item,
    entryNotes: new Map(
      [...functions].map(([entry, needed]) => [entry, [`needs ${needed.join(' and ')}.`]])
    ),
  }));
};

/**
 * The warning for a cluster that does not know a function that the exceptions at the end of the query call. It shows the exception
 * items by value and notes the conditions that need the function. The cluster returns no rows for the rule, and the rule keeps running on
 * the other clusters.
 */
export const buildUnsupportedFunctionWarning = ({
  cluster,
  usages,
}: ExceptionStageCcsFailure): string =>
  writeExceptionItems({
    header: `The rule skipped the cluster "${cluster}". It does not support functions that Kibana needs for these exceptions on computed columns:`,
    items: describeItems(usages),
    footer: 'Upgrade the cluster, or remove or change these exceptions.',
  }) ?? '';

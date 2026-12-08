/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ListOperatorTypeEnum } from '@kbn/securitysolution-io-ts-list-types';

import type { ExceptionStageCcsFailure } from './get_exception_stage_ccs_failures';
import type { ExceptionFunctionUsage } from './types';

/** The most exception items that the warning names for each function. */
const MAX_ITEMS_PER_FUNCTION = 5;

/** The entry types that call a function, as the exceptions UI names their operators. */
const OPERATOR_LABELS: Readonly<Record<string, readonly [included: string, excluded: string]>> = {
  [ListOperatorTypeEnum.MATCH]: ['is', 'is not'],
  [ListOperatorTypeEnum.MATCH_ANY]: ['is one of', 'is not one of'],
  [ListOperatorTypeEnum.WILDCARD]: ['matches', 'does not match'],
};

const describeEntry = ({ field, entryType, excluded }: ExceptionFunctionUsage): string => {
  const [included, notIncluded] = OPERATOR_LABELS[entryType] ?? [entryType, entryType];
  return `${field} ${excluded ? notIncluded : included}`;
};

/** The lines for the exception items that need one function: one line for each item, with its entries. */
const describeItems = (usages: readonly ExceptionFunctionUsage[]): string[] => {
  const items = new Map<string, { usage: ExceptionFunctionUsage; entries: Set<string> }>();
  for (const usage of usages) {
    const key = JSON.stringify([usage.listId, usage.itemId]);
    const item = items.get(key) ?? { usage, entries: new Set<string>() };
    item.entries.add(describeEntry(usage));
    items.set(key, item);
  }
  const lines = [...items.values()].map(
    ({ usage: { itemName, itemId, listId }, entries }) =>
      `- item "${itemName}" (item_id: ${itemId}, list_id: ${listId}): ${[...entries].join(', ')}`
  );
  return lines.length > MAX_ITEMS_PER_FUNCTION
    ? [
        ...lines.slice(0, MAX_ITEMS_PER_FUNCTION),
        `and ${lines.length - MAX_ITEMS_PER_FUNCTION} more items`,
      ]
    : lines;
};

/**
 * The warning for a cluster that does not know a function that the exceptions at the end of the query call. It names the exception
 * items and entries that need the function. The cluster returns no rows for the rule, and the rule keeps running on the other clusters.
 */
export const buildUnsupportedFunctionWarning = ({
  cluster,
  functions,
  usages,
}: ExceptionStageCcsFailure): string => {
  const [onlyFunction] = functions;
  const body =
    functions.length === 1
      ? [
          `The cluster "${cluster}" does not support ${onlyFunction}, which Kibana uses to apply these exceptions on computed columns:`,
          ...describeItems(usages.filter(({ function: fn }) => fn === onlyFunction)),
        ]
      : [
          `The cluster "${cluster}" does not support these functions, which Kibana uses to apply exceptions on computed columns:`,
          ...functions.flatMap((fn) => [
            fn,
            ...describeItems(usages.filter(({ function: used }) => used === fn)),
          ]),
        ];
  return [...body, 'Upgrade the cluster, or remove or change these exceptions.'].join('\n');
};

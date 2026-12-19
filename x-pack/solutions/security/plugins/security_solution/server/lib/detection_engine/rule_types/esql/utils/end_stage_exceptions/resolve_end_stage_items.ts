/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Entry, ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';

import { compileEndStageItem, isExcluded, isSupportedEntry } from './build_end_stage_clause';
import type { OutputColumns, ResolveEndStageItemsResult } from './types';
import { SkipReasonCode } from './types';

/** The ES|QL type of a column that holds no value (`EVAL x = NULL`). */
const NULL_COLUMN_TYPE = 'null';

/** The query does not output the column, or outputs it with the type `null`, which no value can be compared with. */
const isAbsentColumn = (entry: Entry, outputColumns: OutputColumns): boolean => {
  if (!isSupportedEntry(entry)) {
    return false;
  }
  const columnType = outputColumns.get(entry.field);
  return columnType === undefined || columnType === NULL_COLUMN_TYPE;
};

/** The expression of a `WHERE` stage that keeps no row. */
const EXCLUDE_EVERY_ROW = 'false';

const toUniqueFields = (entries: readonly Entry[]): string[] => [
  ...new Set(entries.map(({ field }) => field)),
];

const NOTHING: ResolveEndStageItemsResult = { endStageItems: [], skippedItems: [] };

const resolveItem = (
  item: ExceptionListItemSchema,
  outputColumns: OutputColumns
): ResolveEndStageItemsResult => {
  const absentEntries = item.entries.filter((entry) => isAbsentColumn(entry, outputColumns));
  const neverMatching = absentEntries.filter((entry) => !isExcluded(entry));
  if (neverMatching.length > 0) {
    const fields = toUniqueFields(neverMatching);
    return {
      ...NOTHING,
      skippedItems: [
        {
          item,
          code: SkipReasonCode.ItemNeverMatches,
          explanation: `${fields.map((field) => `"${field}"`).join(', ')} ${
            fields.length === 1 ? 'is' : 'are'
          } not in the output of the query`,
          fields,
        },
      ],
    };
  }

  if (absentEntries.length > 0 && absentEntries.length === item.entries.length) {
    return {
      ...NOTHING,
      endStageItems: [
        {
          item,
          clause: EXCLUDE_EVERY_ROW,
          terms: 1,
          usages: [],
          excludesEveryRow: true,
          leftOutEntries: absentEntries,
        },
      ],
    };
  }

  const compiled = compileEndStageItem(
    absentEntries.length > 0
      ? { ...item, entries: item.entries.filter((entry) => !absentEntries.includes(entry)) }
      : item,
    outputColumns
  );
  if ('skipReasons' in compiled) {
    return {
      ...NOTHING,
      skippedItems: compiled.skipReasons.map((reason) => ({ item, ...reason })),
    };
  }
  return {
    ...NOTHING,
    endStageItems: [
      {
        item,
        clause: compiled.clause,
        terms: compiled.terms,
        usages: compiled.usages,
        ...(absentEntries.length > 0 ? { leftOutEntries: absentEntries } : {}),
      },
    ],
  };
};

/**
 * Compares each item on the output columns with the columns that the rule query outputs, and writes the items that can be
 * applied as clauses for the end of the query.
 *
 * The values of the entries are written for the types that the query outputs for their columns. ES|QL rejects a column that the query does
 * not output, an entry on such a column is never written. It behaves as it does in the DSL filter for a field that exists nowhere:
 * - An entry with an inclusive operator never matches. The item never matches and is skipped.
 * - An entry with an exclusive operator is true for every row. The entry is left out of the item. When every entry of the item is left out,
 *   the item excludes every row, and its clause is `false`.
 * A column of a type that is not supported, a value that cannot be written for the type or an item without entries is reported with a
 * reason, and `applyEndStageExceptions` fails the rule for it.
 */
export const resolveEndStageItems = ({
  items,
  outputColumns,
}: {
  items: readonly ExceptionListItemSchema[];
  outputColumns: OutputColumns;
}): ResolveEndStageItemsResult => {
  const resolved = items.map((item) => resolveItem(item, outputColumns));
  return {
    endStageItems: resolved.flatMap(({ endStageItems }) => endStageItems),
    skippedItems: resolved.flatMap(({ skippedItems }) => skippedItems),
  };
};

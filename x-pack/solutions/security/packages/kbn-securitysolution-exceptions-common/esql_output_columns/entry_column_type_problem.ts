/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlOutputColumnType } from './column_types';
import { isEsqlOutputColumnType } from './column_types';
import { toIpRange } from './ip_range';
import type { DateColumnType, IntegerColumnType } from './validate_value';
import {
  isBooleanValue,
  isIpValue,
  isVersionValue,
  parseDateValue,
  parseIntegerValue,
  toLikePattern,
} from './validate_value';

/** The entry types that have a value to write, and that some column types cannot test. */
export type ValueEntryType = 'match' | 'match_any' | 'wildcard';

export type EntryColumnTypeProblem =
  /** The type of the column does not support the entry type: "matches" outside keyword and text, "is" and "is one of" on a double. */
  | { kind: 'operator_not_supported'; entryType: ValueEntryType }
  /** One or more values cannot be written for the type of the column. */
  | { kind: 'value_not_supported'; values: string[] };

const isValueEntryType = (entryType: string): entryType is ValueEntryType =>
  entryType === 'match' || entryType === 'match_any' || entryType === 'wildcard';

const isValueWritableForType = (value: string, type: EsqlOutputColumnType): boolean => {
  switch (type) {
    case 'keyword':
    case 'text':
      return true;
    case 'boolean':
      return isBooleanValue(value);
    case 'integer':
    case 'long':
    case 'unsigned_long':
      return parseIntegerValue(value, type as IntegerColumnType) !== undefined;
    case 'ip':
      return value.includes('/') ? toIpRange(value) !== undefined : isIpValue(value);
    case 'version':
      return isVersionValue(value);
    case 'date':
    case 'date_nanos':
      return parseDateValue(value, type as DateColumnType) !== undefined;
    default:
      return false;
  }
};

/**
 * Why an entry cannot be written for the type that a rule query outputs for its column, or `undefined` when it can. An empty value is
 * not checked, because the entry is not complete. It follows the checks that the rule makes before the query runs, which fail the rule
 * for the entries that this reports. An `exists` entry and a column of a type that is not supported at all are not reported here.
 */
export const getEntryColumnTypeProblem = ({
  entryType,
  columnType,
  value,
}: {
  entryType: string;
  columnType: string;
  value: string | readonly string[] | undefined;
}): EntryColumnTypeProblem | undefined => {
  if (!isValueEntryType(entryType) || !isEsqlOutputColumnType(columnType)) {
    return undefined;
  }
  if (entryType === 'wildcard' && columnType !== 'keyword' && columnType !== 'text') {
    return { kind: 'operator_not_supported', entryType };
  }
  if (entryType !== 'wildcard' && columnType === 'double') {
    return { kind: 'operator_not_supported', entryType };
  }

  const values = (typeof value === 'string' ? [value] : value ?? []).filter((item) => item !== '');
  const invalidValues =
    entryType === 'wildcard'
      ? values.filter((item) => toLikePattern(item) === undefined)
      : values.filter((item) => !isValueWritableForType(item, columnType));
  return invalidValues.length > 0
    ? { kind: 'value_not_supported', values: invalidValues }
    : undefined;
};

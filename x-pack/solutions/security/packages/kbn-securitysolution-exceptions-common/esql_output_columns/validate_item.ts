/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExceptionAppliesTo } from './applies_to';
import { EXCEPTION_APPLIES_TO, getExceptionAppliesTo } from './applies_to';
import { isEsqlOutputColumnEntryType } from './entry_support';
import { MAX_WILDCARD_LENGTH } from './validate_value';

/** The part of an entry that the validation reads: both the stored entries and the entries of a request fit it. */
interface EntryLike {
  type: string;
  field: string;
  value?: unknown;
  entries?: readonly EntryLike[];
}

/** The lists that can hold an item that applies to the ES|QL output columns. The rest are for Endpoint artifacts, which have no ES|QL output. */
const LIST_TYPES_THAT_CAN_HOLD_ESQL_OUTPUT_COLUMNS_ITEMS: ReadonlySet<string> = new Set([
  'detection',
  'rule_default',
]);

export interface ValidateEsqlOutputColumnsItemOptions {
  appliesTo: ExceptionAppliesTo | null | undefined;
  entries: readonly EntryLike[];
  osTypes: readonly string[] | null | undefined;
  /** The type of the list that holds the item, when it is known. */
  listType: string | undefined;
}

/**
 * The problems of the structure of an entry. The values are not checked against types here: the type of a column is only known when
 * the rule runs, and the rule fails then if a value cannot be written for it.
 */
const getEntryErrors = ({ type, field, value }: EntryLike): string[] => {
  const prefix = `the entry on the field "${field}"`;
  if (!isEsqlOutputColumnEntryType(type)) {
    return [
      `${prefix} has the type "${type}", and only match, match_any, wildcard and exists are supported`,
    ];
  }
  if (type === 'wildcard' && typeof value === 'string' && value.length > MAX_WILDCARD_LENGTH) {
    return [`${prefix}: a wildcard value cannot be longer than ${MAX_WILDCARD_LENGTH} characters`];
  }
  return [];
};

/** Why the item cannot be saved, one message for each problem. An empty list means that the item is valid. */
export const getEsqlOutputColumnsItemErrors = ({
  appliesTo,
  entries,
  osTypes,
  listType,
}: ValidateEsqlOutputColumnsItemOptions): string[] => {
  if (getExceptionAppliesTo({ applies_to: appliesTo }) === EXCEPTION_APPLIES_TO.SOURCE_DOCUMENTS) {
    return [];
  }

  const errors: string[] = [];
  if (osTypes != null && osTypes.length > 0) {
    errors.push(
      `an item that applies to "${EXCEPTION_APPLIES_TO.ESQL_OUTPUT_COLUMNS}" cannot have os_types`
    );
  }
  if (listType !== undefined && !LIST_TYPES_THAT_CAN_HOLD_ESQL_OUTPUT_COLUMNS_ITEMS.has(listType)) {
    errors.push(
      `an item that applies to "${EXCEPTION_APPLIES_TO.ESQL_OUTPUT_COLUMNS}" can only be in a detection or rule_default list, and this list has the type "${listType}"`
    );
  }
  return [...errors, ...entries.flatMap(getEntryErrors)];
};

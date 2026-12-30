/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleTuningProposal } from './workflow_task';

/** The workflow cuts the exception name to this length. */
const MAX_NAME_LENGTH = 256;

export interface StoredEntry {
  field: string;
  type: string;
  operator: string;
  value?: string | string[];
}

export interface ExceptionItem {
  name: string;
  entries: StoredEntry[];
}

/**
 * How the apply step stores each operator the workflow allows: `toApiEntries` in
 * security_solution/common/detection_engine/rule_exceptions/to_api_entries.ts.
 */
const OPERATORS: Record<
  string,
  { type: string; operator: 'included' | 'excluded'; operand?: 'value' | 'values' }
> = {
  is: { type: 'match', operator: 'included', operand: 'value' },
  is_not: { type: 'match', operator: 'excluded', operand: 'value' },
  matches: { type: 'wildcard', operator: 'included', operand: 'value' },
  does_not_match: { type: 'wildcard', operator: 'excluded', operand: 'value' },
  is_one_of: { type: 'match_any', operator: 'included', operand: 'values' },
  is_not_one_of: { type: 'match_any', operator: 'excluded', operand: 'values' },
  exists: { type: 'exists', operator: 'included' },
  does_not_exist: { type: 'exists', operator: 'excluded' },
};

/** The item an approved proposal should create, or undefined when the proposal does not say. */
export const toExpectedException = ({
  exception_name: exceptionName,
  exception_entries: proposed,
}: RuleTuningProposal): ExceptionItem | undefined => {
  const name = exceptionName?.trim().slice(0, MAX_NAME_LENGTH);
  if (!name || !proposed?.length) return undefined;

  const entries: StoredEntry[] = [];
  for (const entry of proposed) {
    const mapping = OPERATORS[entry.operator];
    if (!mapping) return undefined;
    const { type, operator, operand } = mapping;
    const value = operand && entry[operand];
    if (operand && !value) return undefined;
    entries.push({ field: entry.field, type, operator, ...(value ? { value } : {}) });
  }
  return { name, entries };
};

const comparable = (entries: StoredEntry[]): string =>
  JSON.stringify(
    entries
      // The order of `match_any` values carries no meaning.
      .map(({ field, type, operator, value }) =>
        JSON.stringify([field, type, operator, Array.isArray(value) ? [...value].sort() : value])
      )
      .sort()
  );

/** Why the rule's exception items are not exactly the expected one, or undefined when they are. */
export const exceptionMismatch = (
  items: ExceptionItem[],
  expected: ExceptionItem
): string | undefined => {
  if (items.length !== 1) {
    return `the rule holds ${items.length} exception item(s), expected exactly one`;
  }
  const [item] = items;
  if (item.name !== expected.name) {
    return `the item name is "${item.name}", expected "${expected.name}"`;
  }
  if (comparable(item.entries) !== comparable(expected.entries)) {
    return `the item entries are ${JSON.stringify(item.entries)}, expected ${JSON.stringify(
      expected.entries
    )}`;
  }
  return undefined;
};

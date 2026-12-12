/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  flattenOtlpItem,
  flattenSampledRecord,
  type FlatRecord,
  type FlattenableSignal,
} from './flatten_otlp';
import { RECORD_AFTER, type RecordPair } from './simulate_results';

// A sampled record next to what the processors made of it, for the diff of one row. Both sides
// are rows of the table, by the same flatten functions, so a line of the diff is a column.

const byName = ([left]: [string, unknown], [right]: [string, unknown]): number =>
  left < right ? -1 : left > right ? 1 : 0;

/** The same value with the keys of every map in order. An array keeps its order. */
const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(byName)
        .map(([key, child]) => [key, sortKeys(child)])
    );
  }
  return value;
};

/**
 * A row as JSON with its paths in order, one per line. Both sides of a diff are written by this
 * one function, so that two rows with the same values give the same text.
 */
export const toSortedJson = (row: FlatRecord): string => JSON.stringify(sortKeys(row), null, 2);

const isSameValue = (left: unknown, right: unknown): boolean =>
  JSON.stringify(sortKeys(left)) === JSON.stringify(sortKeys(right));

/** The paths that differ between two rows, each list in order. */
export interface FlatRecordDiff {
  added: string[];
  changed: string[];
  removed: string[];
}

/** Which fields `after` has that `before` does not, which it has with another value, and which it lost. */
export const diffFlatRecords = (before: FlatRecord, after: FlatRecord): FlatRecordDiff => {
  const diff: FlatRecordDiff = { added: [], changed: [], removed: [] };
  for (const path of Object.keys(after).sort()) {
    if (!Object.hasOwn(before, path)) {
      diff.added.push(path);
    } else if (!isSameValue(before[path], after[path])) {
      diff.changed.push(path);
    }
  }
  for (const path of Object.keys(before).sort()) {
    if (!Object.hasOwn(after, path)) {
      diff.removed.push(path);
    }
  }
  return diff;
};

/** The two sides of the diff of one record. */
export interface RecordDiff {
  /** The record as it was sampled. */
  before: string;
  /** The record as it leaves the step, or `undefined` when the answer has no output for it. */
  after?: string;
  /** What differs. `undefined` without an `after`: nothing is known to have changed. */
  changes?: FlatRecordDiff;
}

/**
 * The diff of a sampled record and its output. A record that was dropped, whose output was cut,
 * or that was not processed has no `after`, and is not said to have lost its fields.
 */
export const toRecordDiff = (pair: RecordPair, signal: FlattenableSignal): RecordDiff => {
  const before = flattenSampledRecord(pair.record, signal);
  if (pair.after.kind !== RECORD_AFTER.output) {
    return { before: toSortedJson(before) };
  }
  const after = flattenOtlpItem(pair.after.item, signal);
  return {
    before: toSortedJson(before),
    after: toSortedJson(after),
    changes: diffFlatRecords(before, after),
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The most rows one bulk action changes. */
export const MAX_BULK_SELECTION = 50;

/** How many rows are written at once, so a bulk action does not flood the server. */
const BULK_CONCURRENCY = 5;

/**
 * What happened to one row. `skipped` rows were left alone on purpose, such as an investigation
 * whose close needs a decision the bulk action cannot make.
 */
export type BulkOutcome = 'succeeded' | 'skipped';

export interface BulkResult {
  succeeded: string[];
  failed: string[];
  skipped: string[];
}

/**
 * Runs `action` once per row, a few at a time, and sorts the row ids by outcome. A row whose
 * action throws counts as failed and does not stop the others.
 */
export const runBulkAction = async <TRow extends { id: string }>(
  rows: readonly TRow[],
  action: (row: TRow) => Promise<BulkOutcome>
): Promise<BulkResult> => {
  const result: BulkResult = { succeeded: [], failed: [], skipped: [] };
  const queue = [...rows];

  const work = async (): Promise<void> => {
    for (let row = queue.shift(); row !== undefined; row = queue.shift()) {
      try {
        result[await action(row)].push(row.id);
      } catch {
        result.failed.push(row.id);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(BULK_CONCURRENCY, rows.length) }, work));

  // Workers finish out of order; report in the order the rows were given.
  const order = new Map(rows.map(({ id }, index) => [id, index]));
  const inRowOrder = (ids: string[]): string[] =>
    ids.sort((left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0));

  return {
    succeeded: inRowOrder(result.succeeded),
    failed: inRowOrder(result.failed),
    skipped: inRowOrder(result.skipped),
  };
};

/** The rows left selected after a bulk action: the ones it did not change, to retry or review. */
export const getRetainedSelection = ({ failed, skipped }: BulkResult): string[] => [
  ...failed,
  ...skipped,
];

/** Keeps a selection within the bulk limit, dropping the rows past it. */
export const capSelection = <TRow>(rows: readonly TRow[]): TRow[] =>
  rows.slice(0, MAX_BULK_SELECTION);

/** How a bulk result is reported: all good, partly done, or nothing done. */
export const getBulkResultKind = ({
  succeeded,
  failed,
  skipped,
}: BulkResult): 'success' | 'warning' | 'danger' => {
  if (failed.length === 0 && skipped.length === 0) {
    return 'success';
  }
  return succeeded.length === 0 && failed.length > 0 ? 'danger' : 'warning';
};

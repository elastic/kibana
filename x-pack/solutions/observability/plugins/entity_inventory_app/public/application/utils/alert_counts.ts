/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AlertCounts,
  AlertCountsError,
  InventoryRow,
} from '@kbn/entity-inventory-plugin/common';

/**
 * The id of the active alerts column, which the app adds after the response's columns. The server
 * names its columns after fields and metrics, and `alert_count` is neither on any built-in type.
 */
export const ALERT_COUNT_COLUMN_ID = 'alert_count';

/** Error kinds that leave no count to trust; the others leave counts that may be incomplete. */
const UNKNOWN_COUNT_ERROR_KINDS: ReadonlySet<AlertCountsError['kind']> = new Set([
  'failed',
  'unusable',
]);

const areCountsKnown = (alertCounts: AlertCounts | undefined): alertCounts is AlertCounts =>
  Array.isArray(alertCounts?.errors) &&
  !alertCounts.errors.some(({ kind }) => UNKNOWN_COUNT_ERROR_KINDS.has(kind));

/** Whether the counts are shown but some may be missing: a partial result or a hit limit. */
export const areAlertCountsIncomplete = (alertCounts: AlertCounts | undefined): boolean =>
  areCountsKnown(alertCounts) && alertCounts.errors.length > 0;

/**
 * The rows with their active alert count under `ALERT_COUNT_COLUMN_ID`, so the count sorts like any
 * column. An entity the counts leave out gets 0 when the counts are complete, and null when they may
 * be incomplete, as it may have alerts; every row gets null when the counts are unknown.
 */
export const withAlertCounts = (
  rows: readonly InventoryRow[],
  alertCounts: AlertCounts | undefined
): InventoryRow[] => {
  if (!areCountsKnown(alertCounts)) {
    return rows.map((row) => ({ ...row, [ALERT_COUNT_COLUMN_ID]: null }));
  }
  const { byEntityId } = alertCounts;
  const missingCount = areAlertCountsIncomplete(alertCounts) ? null : 0;
  return rows.map((row) => {
    const entityId = row['entity.id'];
    if (typeof entityId !== 'string') {
      return { ...row, [ALERT_COUNT_COLUMN_ID]: null };
    }
    const count = Object.hasOwn(byEntityId, entityId) ? byEntityId[entityId] : missingCount;
    return { ...row, [ALERT_COUNT_COLUMN_ID]: count };
  });
};

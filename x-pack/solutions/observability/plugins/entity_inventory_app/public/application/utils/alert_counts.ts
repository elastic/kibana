/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AlertCountsError,
  CombinedAlertCounts,
  InventoryRow,
  ListResponse,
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

/** Whether the counts can be shown: they are present, and neither failed nor unusable. */
export const areAlertCountsKnown = (
  alertCounts: CombinedAlertCounts | undefined
): alertCounts is CombinedAlertCounts =>
  Array.isArray(alertCounts?.errors) &&
  !alertCounts.errors.some(({ kind }) => UNKNOWN_COUNT_ERROR_KINDS.has(kind));

/**
 * Why the counts fall short, when the response reports it: `unusable` when the type's identity
 * cannot be read from alerts, so no count can ever show; `failed` when they could not be loaded;
 * `incomplete` when they show but some may be missing. The first that applies wins.
 */
export type AlertCountsProblem = 'unusable' | 'failed' | 'incomplete';

export const getAlertCountsProblem = (
  alertCounts: CombinedAlertCounts | undefined
): AlertCountsProblem | undefined => {
  if (!Array.isArray(alertCounts?.errors) || alertCounts.errors.length === 0) {
    return undefined;
  }
  const kinds = new Set(alertCounts.errors.map(({ kind }) => kind));
  if (kinds.has('unusable')) {
    return 'unusable';
  }
  return kinds.has('failed') ? 'failed' : 'incomplete';
};

/** Whether the counts are shown but some may be missing: a partial result or a hit limit. */
export const areAlertCountsIncomplete = (alertCounts: CombinedAlertCounts | undefined): boolean =>
  getAlertCountsProblem(alertCounts) === 'incomplete';

/**
 * The rows with their active alert count under `ALERT_COUNT_COLUMN_ID`, so the count sorts like any
 * column. An entity the counts leave out gets 0 when the counts are complete, and null when they may
 * be incomplete, as it may have alerts; every row gets null when the counts are unknown.
 */
export const withAlertCounts = (
  rows: readonly InventoryRow[],
  alertCounts: CombinedAlertCounts | undefined
): InventoryRow[] => {
  if (!areAlertCountsKnown(alertCounts)) {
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

/**
 * How many listed entities have at least one active alert, for the section header, or `undefined`
 * when the counts are unknown. It covers the returned rows only, so it is a lower bound
 * (`truncated`) when the list is truncated or the counts may be incomplete.
 */
export const getEntitiesWithAlertsCount = ({
  rows,
  alertCounts,
  truncated,
}: Pick<ListResponse, 'rows' | 'alertCounts' | 'truncated'>):
  | { count: number; truncated: boolean }
  | undefined => {
  if (!areAlertCountsKnown(alertCounts)) {
    return undefined;
  }
  const count = withAlertCounts(rows, alertCounts).filter((row) => {
    const alertCount = row[ALERT_COUNT_COLUMN_ID];
    return typeof alertCount === 'number' && alertCount > 0;
  }).length;
  return { count, truncated: truncated || areAlertCountsIncomplete(alertCounts) };
};

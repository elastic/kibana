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

/** Whether the counts can be shown: they are present, and neither failed nor unusable. */
export const areAlertCountsKnown = (
  alertCounts: AlertCounts | undefined
): alertCounts is AlertCounts =>
  Array.isArray(alertCounts?.errors) &&
  !alertCounts.errors.some(({ kind }) => UNKNOWN_COUNT_ERROR_KINDS.has(kind));

/**
 * Why the counts fall short, when the response reports it: `unusable` when the type's identity
 * cannot be read from alerts, so no count can ever show; `failed` when they could not be loaded;
 * `incomplete` when they show but some may be missing. The first that applies wins.
 */
export type AlertCountsProblem = 'unusable' | 'failed' | 'incomplete';

export const getAlertCountsProblem = (
  alertCounts: AlertCounts | undefined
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
export const areAlertCountsIncomplete = (alertCounts: AlertCounts | undefined): boolean =>
  getAlertCountsProblem(alertCounts) === 'incomplete';

/**
 * The rows with their active alert count under `ALERT_COUNT_COLUMN_ID`, so the count sorts like any
 * column. An entity the counts leave out gets 0 when the counts are complete, and null when they may
 * be incomplete, as it may have alerts; every row gets null when the counts are unknown.
 */
export const withAlertCounts = (
  rows: readonly InventoryRow[],
  alertCounts: AlertCounts | undefined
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

/** Whether counts can be shown, could not be loaded, or can never show (`unusable` and not failed). */
type AlertCountsState = 'known' | 'failed' | 'unusable';

const getAlertCountsState = (alertCounts: AlertCounts): AlertCountsState => {
  // Read before the check: the type guard narrows the counts it rejects to `never`.
  const { errors } = alertCounts;
  if (areAlertCountsKnown(alertCounts)) {
    return 'known';
  }
  return Array.isArray(errors) && !errors.some(({ kind }) => kind === 'failed')
    ? 'unusable'
    : 'failed';
};

const sumByEntityId = (counts: ReadonlyArray<Record<string, number>>): Record<string, number> => {
  const sums: Record<string, number> = {};
  for (const byEntityId of counts) {
    for (const [entityId, count] of Object.entries(byEntityId)) {
      sums[entityId] = (Object.hasOwn(sums, entityId) ? sums[entityId] : 0) + count;
    }
  }
  return sums;
};

/** An error that stands for the failed counts of one system in the combined counts. */
const toCombinedError = (
  kind: 'failed' | 'partial',
  { errors }: AlertCounts
): AlertCountsError => ({
  indexPattern: Array.isArray(errors) && errors.length > 0 ? errors[0].indexPattern : '',
  kind,
  status: null,
  reason: 'the active alerts of one alert system could not be counted',
});

const toFailedErrors = (alertCounts: AlertCounts): AlertCountsError[] =>
  Array.isArray(alertCounts.errors)
    ? alertCounts.errors.filter(({ kind }) => kind === 'failed')
    : [toCombinedError('failed', alertCounts)];

const getCombinedErrors = (
  shown: readonly AlertCounts[],
  failed: readonly AlertCounts[],
  unusable: readonly AlertCounts[]
): AlertCountsError[] => {
  const shownErrors = shown.flatMap(({ errors }) => errors);
  if (failed.length === 0) {
    // Unusable counts can never contribute, so they only matter when no counts are shown.
    return shown.length > 0 ? shownErrors : unusable.flatMap(({ errors }) => errors);
  }
  if (shown.length > 0) {
    // The shown counts read as incomplete: an entity they leave out may have alerts.
    return [...shownErrors, toCombinedError('partial', failed[0])];
  }
  // Without the unusable errors, which would make the counts read as unusable.
  return failed.flatMap(toFailedErrors);
};

/**
 * The active alert counts of both alert systems as one: the classic counts, and the alerting v2
 * counts when the stack has them. An alert belongs to one system only, so the counts of an entity
 * add up. Unusable counts are left out; counts that failed leave the other system's counts shown
 * as incomplete. The result is unusable only when both are, and failed when neither can be shown.
 */
export const combineAlertCounts = (
  classic: AlertCounts | undefined,
  v2: AlertCounts | undefined
): AlertCounts | undefined => {
  if (!v2) {
    return classic;
  }
  if (!classic) {
    return v2;
  }
  const inState = (state: AlertCountsState) =>
    [classic, v2].filter((alertCounts) => getAlertCountsState(alertCounts) === state);
  const shown = inState('known');

  return {
    byEntityId: sumByEntityId(shown.map(({ byEntityId }) => byEntityId)),
    inMaintenanceByEntityId: sumByEntityId(
      shown.map(({ inMaintenanceByEntityId }) => inMaintenanceByEntityId)
    ),
    query: classic.query,
    errors: getCombinedErrors(shown, inState('failed'), inState('unusable')),
  };
};

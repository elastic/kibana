/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertCountsError, CombinedAlertCounts } from '../../../common';
import { uncountedAlertsReason } from '../reasons';

/** Whether counts can be shown, could not be loaded, or can never show (`unusable` and not failed). */
type AlertCountsState = 'known' | 'failed' | 'unusable';

const getAlertCountsState = ({ errors }: CombinedAlertCounts): AlertCountsState => {
  if (errors.some(({ kind }) => kind === 'failed')) {
    return 'failed';
  }
  return errors.some(({ kind }) => kind === 'unusable') ? 'unusable' : 'known';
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

/** The error that makes the shown counts read as incomplete when the other counts failed. */
const toPartialError = ({ indexPattern }: AlertCountsError): AlertCountsError => ({
  indexPattern,
  kind: 'partial',
  status: null,
  reason: uncountedAlertsReason(),
});

const getCombinedErrors = (
  shown: readonly CombinedAlertCounts[],
  failed: readonly CombinedAlertCounts[],
  unusable: readonly CombinedAlertCounts[]
): AlertCountsError[] => {
  const shownErrors = shown.flatMap(({ errors }) => errors);
  // Without the unusable and other errors of the failed counts, which would make them read as unusable.
  const failedErrors = failed.flatMap(({ errors }) =>
    errors.filter(({ kind }) => kind === 'failed')
  );
  const [firstFailedError] = failedErrors;
  if (!firstFailedError) {
    // Unusable counts can never contribute, so they only matter when no counts are shown.
    return shown.length > 0 ? shownErrors : unusable.flatMap(({ errors }) => errors);
  }
  if (shown.length > 0) {
    // An entity the shown counts leave out may have alerts among the ones that failed.
    return [...shownErrors, toPartialError(firstFailedError)];
  }
  return failedErrors;
};

/**
 * The active alert counts of both alert systems as one: the classic counts, and the alerting v2
 * counts when the stack has them. An alert belongs to one system only, so the counts of an entity
 * add up. Unusable counts are left out; counts that failed leave the other counts shown as
 * `partial`. The result is unusable only when both are, and failed when neither can be shown.
 */
export const combineAlertCounts = (
  classic: CombinedAlertCounts,
  v2: CombinedAlertCounts | undefined
): CombinedAlertCounts => {
  if (!v2) {
    const { byEntityId, inMaintenanceByEntityId, errors } = classic;
    return { byEntityId, inMaintenanceByEntityId, errors };
  }
  const inState = (state: AlertCountsState) =>
    [classic, v2].filter((alertCounts) => getAlertCountsState(alertCounts) === state);
  const shown = inState('known');

  return {
    byEntityId: sumByEntityId(shown.map(({ byEntityId }) => byEntityId)),
    inMaintenanceByEntityId: sumByEntityId(
      shown.map(({ inMaintenanceByEntityId }) => inMaintenanceByEntityId)
    ),
    errors: getCombinedErrors(shown, inState('failed'), inState('unusable')),
  };
};

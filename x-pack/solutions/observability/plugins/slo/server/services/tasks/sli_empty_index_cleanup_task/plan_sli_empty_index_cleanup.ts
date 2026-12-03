/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLI_DESTINATION_INDEX_NAME } from '../../../../common/constants';
import {
  DAY_MS,
  compareSliIndexVersions,
  getDatedSliIndexPeriodEnd,
  parseSliBaseIndexVersion,
} from '../sli_indices/sli_indices';

// Longest SLO time window and transform backfill (90 days), plus one day: no transform writes to
// a dated index older than this.
export const SLI_MAX_LOOKBACK_DAYS = 91;

const CURRENT_VERSION = parseSliBaseIndexVersion(SLI_DESTINATION_INDEX_NAME);

interface PlanParams {
  docsCountByIndex: ReadonlyMap<string, number>;
  // Destination indices of the SLO transforms, undefined when unknown (old base indices are then kept).
  transformDestIndices: ReadonlySet<string> | undefined;
  now: Date;
}

interface SliEmptyIndexCleanupPlan {
  emptyDated: string[];
  emptyOldBase: string[];
}

const isOldBaseIndex = (index: string): boolean => {
  const version = parseSliBaseIndexVersion(index);
  return (
    version !== undefined &&
    CURRENT_VERSION !== undefined &&
    compareSliIndexVersions(version, CURRENT_VERSION) < 0
  );
};

export const hasEmptyOldBaseCandidate = (docsCountByIndex: ReadonlyMap<string, number>): boolean =>
  [...docsCountByIndex].some(([index, docsCount]) => docsCount === 0 && isOldBaseIndex(index));

/** Selects the empty dated SLI indices past the lookback, and the empty unused base indices of older versions. */
export const planSliEmptyIndexCleanup = ({
  docsCountByIndex,
  transformDestIndices,
  now,
}: PlanParams): SliEmptyIndexCleanupPlan => {
  const plan: SliEmptyIndexCleanupPlan = { emptyDated: [], emptyOldBase: [] };
  const cutoff = now.getTime() - SLI_MAX_LOOKBACK_DAYS * DAY_MS;

  for (const [index, docsCount] of docsCountByIndex) {
    if (docsCount !== 0) {
      continue;
    }

    const periodEnd = getDatedSliIndexPeriodEnd(index);
    if (periodEnd !== undefined) {
      if (periodEnd < cutoff) {
        plan.emptyDated.push(index);
      }
      continue;
    }

    if (
      isOldBaseIndex(index) &&
      transformDestIndices !== undefined &&
      !transformDestIndices.has(index)
    ) {
      plan.emptyOldBase.push(index);
    }
  }

  return plan;
};

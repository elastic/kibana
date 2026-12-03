/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DAY_MS, getDatedSliIndexPeriodEnd, isOldSliBaseIndex } from '../sli_indices/sli_indices';

// Longest SLO time window and transform backfill (90 days), plus one day: no transform writes to
// a dated index older than this.
const SLI_MAX_LOOKBACK_DAYS = 91;

interface PlanParams {
  docsCountByIndex: ReadonlyMap<string, number>;
  now: Date;
}

interface SliEmptyIndexCleanupPlan {
  emptyDated: string[];
  // To delete only once no SLO transform writes to them.
  emptyOldBaseCandidates: string[];
}

/** Selects the empty dated SLI indices past the lookback, and the empty base indices of older versions. */
export const planSliEmptyIndexCleanup = ({
  docsCountByIndex,
  now,
}: PlanParams): SliEmptyIndexCleanupPlan => {
  const plan: SliEmptyIndexCleanupPlan = { emptyDated: [], emptyOldBaseCandidates: [] };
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

    if (isOldSliBaseIndex(index)) {
      plan.emptyOldBaseCandidates.push(index);
    }
  }

  return plan;
};

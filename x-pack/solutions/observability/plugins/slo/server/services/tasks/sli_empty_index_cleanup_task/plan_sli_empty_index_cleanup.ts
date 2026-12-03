/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DAY_MS, getDatedSliIndexPeriodEnd } from '../sli_indices/sli_indices';

// Longest SLO time window and transform backfill (90 days), plus one day: no transform writes to
// a dated index older than this.
const SLI_MAX_LOOKBACK_DAYS = 91;

interface PlanParams {
  docsCountByIndex: ReadonlyMap<string, number>;
  now: Date;
}

/** Selects the empty dated SLI indices whose period ends before the lookback. */
export const planSliEmptyIndexCleanup = ({ docsCountByIndex, now }: PlanParams): string[] => {
  const cutoff = now.getTime() - SLI_MAX_LOOKBACK_DAYS * DAY_MS;

  return [...docsCountByIndex]
    .filter(([index, docsCount]) => {
      if (docsCount !== 0) {
        return false;
      }
      const periodEnd = getDatedSliIndexPeriodEnd(index);
      return periodEnd !== undefined && periodEnd < cutoff;
    })
    .map(([index]) => index);
};

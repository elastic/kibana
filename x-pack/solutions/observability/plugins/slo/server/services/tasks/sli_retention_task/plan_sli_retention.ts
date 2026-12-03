/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DAY_MS, getDatedSliIndexPeriodEnd } from '../sli_indices/sli_indices';

interface PlanParams {
  indices: readonly string[];
  now: Date;
  periodDays: number;
}

export const planSliRetention = ({ indices, now, periodDays }: PlanParams): string[] => {
  const cutoff = now.getTime() - periodDays * DAY_MS;

  return indices.filter((index) => {
    const periodEnd = getDatedSliIndexPeriodEnd(index);
    return periodEnd !== undefined && periodEnd < cutoff;
  });
};

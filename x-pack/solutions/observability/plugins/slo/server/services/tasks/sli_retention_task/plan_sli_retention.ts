/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLO_RESOURCES_VERSION_MAJOR } from '../../../../common/constants';

const DAY_MS = 24 * 60 * 60 * 1000;

const DATED_SLI_INDEX_REGEX = new RegExp(
  `^\\.slo-observability\\.sli-v${SLO_RESOURCES_VERSION_MAJOR}(?:\\.\\d+)?\\.(\\d{4})-(\\d{2})-(\\d{2})$`
);

interface PlanParams {
  indices: readonly string[];
  now: Date;
  periodDays: number;
}

// The rounding of a dated SLI index cannot be told from its name: a day-01 index may hold a whole
// month, any other index a day or a week. Returns the conservative end of the period it may hold.
const getPeriodEnd = (index: string): number | undefined => {
  const match = DATED_SLI_INDEX_REGEX.exec(index);
  if (!match) {
    return undefined;
  }

  const [, year, month, day] = match.map(Number);
  const start = new Date(Date.UTC(year, month - 1, day));
  if (start.getUTCMonth() !== month - 1 || start.getUTCDate() !== day) {
    return undefined;
  }

  return day === 1 ? Date.UTC(year, month, 1) : start.getTime() + 7 * DAY_MS;
};

/** Selects the dated SLI indices whose whole period ends before the retention period. */
export const planSliRetention = ({ indices, now, periodDays }: PlanParams): string[] => {
  const cutoff = now.getTime() - periodDays * DAY_MS;

  return indices.filter((index) => {
    const periodEnd = getPeriodEnd(index);
    return periodEnd !== undefined && periodEnd < cutoff;
  });
};

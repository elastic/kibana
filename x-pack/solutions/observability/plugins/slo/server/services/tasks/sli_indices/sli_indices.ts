/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DatedSliIndexRounding } from '../../../../common/constants';

export const DAY_MS = 24 * 60 * 60 * 1000;

interface DatedSliIndices {
  indexPattern: string;
  datedIndexRegex: RegExp;
}

// Keep the entries of previous majors when bumping SLO_RESOURCES_VERSION_MAJOR, so their indices
// still age out.
export const DATED_SLI_INDICES_BY_MAJOR_VERSION: ReadonlyMap<number, DatedSliIndices> = new Map([
  [
    3,
    {
      indexPattern: '.slo-observability.sli-v3*',
      datedIndexRegex:
        /^\.slo-observability\.sli-v(?<version>3(?:\.\d+)?)\.(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/,
    },
  ],
]);

export const SLI_INDEX_PATTERNS: readonly string[] = [
  ...DATED_SLI_INDICES_BY_MAJOR_VERSION.values(),
].map(({ indexPattern }) => indexPattern);

interface DatedSliIndex {
  version: number;
  start: Date;
}

/** Returns the resources version and the UTC start date of a dated SLI index, or undefined for any other index. */
export const parseDatedSliIndex = (index: string): DatedSliIndex | undefined => {
  for (const { datedIndexRegex } of DATED_SLI_INDICES_BY_MAJOR_VERSION.values()) {
    const groups = datedIndexRegex.exec(index)?.groups;
    if (groups) {
      const year = Number(groups.year);
      const month = Number(groups.month);
      const day = Number(groups.day);
      const start = new Date(Date.UTC(year, month - 1, day));
      if (start.getUTCMonth() !== month - 1 || start.getUTCDate() !== day) {
        return undefined;
      }
      return { version: Number(groups.version), start };
    }
  }
  return undefined;
};

/** Returns when the period of a dated SLI index starting at `start` ends for the given rounding. */
export const getPeriodEnd = (start: Date, rounding: DatedSliIndexRounding): number => {
  if (rounding === 'M') {
    return Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
  }
  return start.getTime() + (rounding === 'w' ? 7 : 1) * DAY_MS;
};

// The rounding of a dated SLI index cannot be told from its name: a day-01 index may hold a whole
// month, any other index a day or a week.
const getDatedSliIndexPeriodEnd = (index: string): number | undefined => {
  const parsed = parseDatedSliIndex(index);
  if (!parsed) {
    return undefined;
  }

  const { start } = parsed;
  return getPeriodEnd(start, start.getUTCDate() === 1 ? 'M' : 'w');
};

/** Whether the index is a dated SLI index whose period ended more than `days` days before `now`. */
export const isDatedSliIndexEndedBefore = (index: string, now: Date, days: number): boolean => {
  const periodEnd = getDatedSliIndexPeriodEnd(index);
  return periodEnd !== undefined && periodEnd < now.getTime() - days * DAY_MS;
};

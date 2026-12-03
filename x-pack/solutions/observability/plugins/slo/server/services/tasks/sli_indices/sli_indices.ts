/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

interface SliIndices {
  indexPattern: string;
  datedIndexRegex: RegExp;
}

// Keep the entries of previous majors when bumping SLO_RESOURCES_VERSION_MAJOR, so their indices
// still age out.
export const SLI_INDICES_BY_MAJOR_VERSION: ReadonlyMap<number, SliIndices> = new Map([
  [
    3,
    {
      indexPattern: '.slo-observability.sli-v3*',
      datedIndexRegex: /^\.slo-observability\.sli-v3(?:\.\d+)?\.(\d{4})-(\d{2})-(\d{2})$/,
    },
  ],
]);

export const SLI_INDEX_PATTERNS: readonly string[] = [...SLI_INDICES_BY_MAJOR_VERSION.values()].map(
  ({ indexPattern }) => indexPattern
);

const matchDatedSliIndex = (index: string): RegExpExecArray | null => {
  for (const { datedIndexRegex } of SLI_INDICES_BY_MAJOR_VERSION.values()) {
    const match = datedIndexRegex.exec(index);
    if (match) {
      return match;
    }
  }
  return null;
};

// The rounding of a dated SLI index cannot be told from its name: a day-01 index may hold a whole
// month, any other index a day or a week.
export const getDatedSliIndexPeriodEnd = (index: string): number | undefined => {
  const match = matchDatedSliIndex(index);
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

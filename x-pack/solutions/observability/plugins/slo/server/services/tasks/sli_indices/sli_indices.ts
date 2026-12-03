/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLI_DESTINATION_INDEX_NAME } from '../../../../common/constants';

export const DAY_MS = 24 * 60 * 60 * 1000;

interface SliIndices {
  indexPattern: string;
  datedIndexRegex: RegExp;
  // Captures the minor version, absent for minor 0.
  baseIndexRegex: RegExp;
}

interface SliIndexVersion {
  major: number;
  minor: number;
}

// Keep the entries of previous majors when bumping SLO_RESOURCES_VERSION_MAJOR, so their indices
// still age out.
export const SLI_INDICES_BY_MAJOR_VERSION: ReadonlyMap<number, SliIndices> = new Map([
  [
    3,
    {
      indexPattern: '.slo-observability.sli-v3*',
      datedIndexRegex: /^\.slo-observability\.sli-v3(?:\.\d+)?\.(\d{4})-(\d{2})-(\d{2})$/,
      baseIndexRegex: /^\.slo-observability\.sli-v3(?:\.(\d+))?$/,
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

const parseSliBaseIndexVersion = (index: string): SliIndexVersion | undefined => {
  for (const [major, { baseIndexRegex }] of SLI_INDICES_BY_MAJOR_VERSION) {
    const match = baseIndexRegex.exec(index);
    if (match) {
      return { major, minor: match[1] === undefined ? 0 : Number(match[1]) };
    }
  }
  return undefined;
};

const CURRENT_VERSION = parseSliBaseIndexVersion(SLI_DESTINATION_INDEX_NAME);

/** Whether the index is the base SLI index of a resources version older than the current one. */
export const isOldSliBaseIndex = (index: string): boolean => {
  const version = parseSliBaseIndexVersion(index);
  if (version === undefined || CURRENT_VERSION === undefined) {
    return false;
  }
  return version.major !== CURRENT_VERSION.major
    ? version.major < CURRENT_VERSION.major
    : version.minor < CURRENT_VERSION.minor;
};

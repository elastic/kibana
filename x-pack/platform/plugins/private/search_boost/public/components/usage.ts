/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BoostRuleMatch } from '../../common/types';

export interface BoostUsage {
  /** What the rules match, less any that higher-ranked rules apply to instead. */
  appliesTo: number;
  /** Left out when any size couldn't be loaded, since a partial total would look complete. */
  storageSizeInBytes?: number;
}

export const isApplied = ({ outrankedByRuleName }: BoostRuleMatch): boolean => !outrankedByRuleName;

export const getUsage = (matches: readonly BoostRuleMatch[]): BoostUsage => {
  const applied = matches.filter(isApplied);
  return {
    appliesTo: applied.length,
    storageSizeInBytes: applied.some(({ storageSizeInBytes }) => storageSizeInBytes === undefined)
      ? undefined
      : applied.reduce((total, { storageSizeInBytes = 0 }) => total + storageSizeInBytes, 0),
  };
};

export const withStorageSizes = <T extends BoostRuleMatch>(
  matches: readonly T[],
  storageSizes?: Record<string, number>
): T[] => {
  const sizes = new Map(Object.entries(storageSizes ?? {}));
  return matches.map((match) => ({
    ...match,
    storageSizeInBytes: match.outrankedByRuleName ? undefined : sizes.get(match.name),
  }));
};

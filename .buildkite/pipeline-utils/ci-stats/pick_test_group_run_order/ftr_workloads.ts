/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { VALID_SOLUTIONS } from './const.ts';

export const FTR_WORKLOADS = ['platform', ...VALID_SOLUTIONS] as const;
export type FtrWorkload = (typeof FTR_WORKLOADS)[number];

/** Resolve the same manifest entries for local Moon execution and CI sharding. */
export function getFtrWorkloadEntries<T extends { domain: string; path: string }>(
  entries: readonly T[],
  workloads: readonly FtrWorkload[]
): T[] {
  return entries.filter(({ domain, path }) => {
    // Solution manifests also run platform suites against solution-specific deployments.
    const solution = VALID_SOLUTIONS.find(
      (name) => domain === name && path.startsWith(`x-pack/solutions/${name}/`)
    );
    return workloads.includes(solution ?? 'platform');
  });
}

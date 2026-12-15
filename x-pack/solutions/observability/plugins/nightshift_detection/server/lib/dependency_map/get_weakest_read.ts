/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DependencyCoverage } from '../../../common/dependency_map';

/** Higher is weaker. */
const COVERAGE_WEAKNESS: Readonly<Record<DependencyCoverage, number>> = {
  complete: 0,
  partial: 1,
  unavailable: 2,
};

/**
 * The weakest of several reads of the map, the first one on a tie. Its `coverage` and `reason` are
 * the ones to report for all of them, so one partial read never reads as `complete`.
 */
export const getWeakestRead = <T extends { coverage: DependencyCoverage }>(
  reads: readonly T[]
): T | undefined =>
  reads.reduce<T | undefined>(
    (worst, read) =>
      worst === undefined || COVERAGE_WEAKNESS[read.coverage] > COVERAGE_WEAKNESS[worst.coverage]
        ? read
        : worst,
    undefined
  );

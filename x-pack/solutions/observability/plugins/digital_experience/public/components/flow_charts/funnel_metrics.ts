/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunnelStage, FunnelStageMetrics } from './types';

/** The figures of each stage against the first and the previous one. */
export const computeStageMetrics = (stages: readonly FunnelStage[]): FunnelStageMetrics[] =>
  stages.map((stage, index) => {
    const first = stages[0]?.value ?? 0;
    const previous = index === 0 ? stage.value : stages[index - 1].value;
    const dropOff = index === 0 ? 0 : Math.max(previous - stage.value, 0);
    return {
      ...stage,
      index,
      shareOfFirst: first === 0 ? 0 : stage.value / first,
      conversionFromPrevious: index === 0 ? 1 : previous === 0 ? 0 : stage.value / previous,
      dropOff,
      dropOffShare: previous === 0 ? 0 : dropOff / previous,
    };
  });

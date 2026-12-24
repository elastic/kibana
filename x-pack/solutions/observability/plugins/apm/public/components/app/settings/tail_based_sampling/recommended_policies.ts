/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TailSamplingPolicy } from '@kbn/apm-api-shared';

// Placeholder values, to be confirmed by product. Keep in sync with the note under
// "Use recommended policies" in the empty state.
export const RECOMMENDED_SLOW_THRESHOLD_MS = 1000;
export const RECOMMENDED_SAMPLING_PERCENTAGE = 10;

export function getRecommendedPolicies(): TailSamplingPolicy[] {
  return [
    {
      name: 'keep-errors',
      type: 'status_code',
      status_code: { status_codes: ['ERROR'] },
    },
    {
      name: 'keep-slow',
      type: 'latency',
      latency: { threshold_ms: RECOMMENDED_SLOW_THRESHOLD_MS },
    },
    {
      name: `random-sample-${RECOMMENDED_SAMPLING_PERCENTAGE}-percent`,
      type: 'probabilistic',
      probabilistic: { sampling_percentage: RECOMMENDED_SAMPLING_PERCENTAGE },
    },
  ];
}

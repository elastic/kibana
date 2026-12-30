/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { BASELINE_COMPARISONS } from './baseline_comparison';
import { FALLBACK_REASONS } from './detection_triage';

const outcomes = [
  'within_normal',
  'warming_up',
  'continued',
  'joined',
  'new_event',
  'reopened',
  'held_by_dismissal',
  'refuted',
  'capped',
  'deferred',
  'supporting',
  'unmatched_supporting',
  'stale',
] as const;

export const signalTriageSchema = lazySchema(() =>
  z.object({
    comparison: z.enum(BASELINE_COMPARISONS),
    outcome: z.enum(outcomes).optional(),
    outcome_reason: z
      .enum([
        ...FALLBACK_REASONS,
        'no_candidate',
        'join_target_unavailable',
        'pending_owner',
        'unknown_status',
        'stale_bucket',
      ])
      .optional(),
    event_id: z.string().max(512).optional(),
  })
);

export type SignalTriage = z.infer<typeof signalTriageSchema>;

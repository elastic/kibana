/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { BASELINE_COMPARISONS } from './baseline_comparison';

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

const judgeFallbackReasons = [
  'budget',
  'mode',
  'circuit_open',
  'timeout',
  'agent_error',
  'invalid_answer',
  'daily_cap',
] as const;

export type JudgeFallbackReason = (typeof judgeFallbackReasons)[number];

export const signalTriageSchema = lazySchema(() =>
  z.object({
    comparison: z.enum(BASELINE_COMPARISONS),
    outcome: z.enum(outcomes).optional(),
    outcome_reason: z
      .enum([
        'no_candidate',
        'join_declined',
        'join_target_unavailable',
        'pending_owner',
        'unknown_status',
        'reading_limit',
        ...judgeFallbackReasons,
      ])
      .optional(),
    event_id: z.string().max(512).optional(),
  })
);

export type SignalTriage = z.infer<typeof signalTriageSchema>;

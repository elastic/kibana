/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { BASELINE_COMPARISONS } from './baseline_comparison';
import { FALLBACK_REASONS } from './detection_triage';

const SIGNAL_TRIAGE_OUTCOMES = [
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
] as const;

const EVENT_OUTCOMES: ReadonlySet<(typeof SIGNAL_TRIAGE_OUTCOMES)[number]> = new Set([
  'continued',
  'joined',
  'new_event',
  'reopened',
  'held_by_dismissal',
  'supporting',
]);

/** Event outcomes require an `event_id` so readers can identify the event that was affected. */
export const signalTriageSchema = lazySchema(() =>
  z
    .object({
      comparison: z.enum(BASELINE_COMPARISONS),
      outcome: z.enum(SIGNAL_TRIAGE_OUTCOMES).optional(),
      outcome_reason: z
        .enum([
          ...FALLBACK_REASONS,
          'join_target_unavailable',
          'pending_owner',
          'unknown_status',
          'dismissal_pending',
          'reading_limit',
        ])
        .optional(),
      event_id: z.string().min(1).max(512).optional(),
    })
    .refine(
      ({ outcome, event_id: eventId }) =>
        !outcome || !EVENT_OUTCOMES.has(outcome) || eventId !== undefined,
      { message: 'an event outcome needs an event ID', path: ['event_id'] }
    )
);

export type SignalTriage = z.infer<typeof signalTriageSchema>;

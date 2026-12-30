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
] as const;

const eventOutcomes: ReadonlySet<(typeof outcomes)[number]> = new Set([
  'continued',
  'joined',
  'new_event',
  'reopened',
  'held_by_dismissal',
  'supporting',
]);

export const signalTriageSchema = lazySchema(() =>
  z
    .object({
      comparison: z.enum(BASELINE_COMPARISONS),
      outcome: z.enum(outcomes).optional(),
      outcome_reason: z
        .enum([...FALLBACK_REASONS, 'join_target_unavailable', 'pending_owner', 'unknown_status'])
        .optional(),
      event_id: z.string().min(1).max(512).optional(),
    })
    .refine(
      ({ outcome, event_id: eventId }) =>
        !outcome || !eventOutcomes.has(outcome) || eventId !== undefined,
      { message: 'an event outcome needs an event ID', path: ['event_id'] }
    )
);

export type SignalTriage = z.infer<typeof signalTriageSchema>;

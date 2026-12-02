/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, savedObjectId, z } from '@kbn/zod/v4';
import {
  MAX_ARRAY_LENGTH,
  MAX_ID_LENGTH,
  SIGNIFICANT_EVENTS_ALERT_SOURCE,
} from '@kbn/significant-events-schema';
import type { AlertSourceMode } from './automation_limits';

export const significantEventFiltersSchema = lazySchema(() =>
  z
    .object({
      sourceIds: z
        .array(savedObjectId({ maxLength: MAX_ID_LENGTH }))
        .min(1)
        .max(MAX_ARRAY_LENGTH)
        .optional(),
      minimumConfidence: z.number().min(0).max(1).optional(),
    })
    .refine(
      ({ sourceIds, minimumConfidence }) =>
        sourceIds !== undefined || minimumConfidence !== undefined
    )
);

export type SignificantEventFilters = z.infer<typeof significantEventFiltersSchema>;

/** Whether the trigger is scoped entirely to significant-event alerts. */
export const isSignificantEventOnlyTrigger = ({
  alertSources,
  alertSourceMode,
}: {
  alertSources?: readonly string[];
  alertSourceMode?: AlertSourceMode;
}): boolean =>
  alertSourceMode !== 'exclude' &&
  alertSources?.length === 1 &&
  alertSources[0] === SIGNIFICANT_EVENTS_ALERT_SOURCE;

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isoDateTime, lazySchema, z } from '@kbn/zod/v4';
import { queryIntSchema } from './common';
import { ALERT_DELETION_MAX_THRESHOLD_DAYS, ALERT_DELETION_MIN_THRESHOLD_DAYS } from './constants';

const THRESHOLD_BOUNDS = {
  min: ALERT_DELETION_MIN_THRESHOLD_DAYS,
  max: ALERT_DELETION_MAX_THRESHOLD_DAYS,
};

const hasThreshold = ({
  active_alert_delete_threshold: active,
  inactive_alert_delete_threshold: inactive,
}: {
  active_alert_delete_threshold?: number;
  inactive_alert_delete_threshold?: number;
}): boolean => active !== undefined || inactive !== undefined;

const REQUIRE_THRESHOLD = {
  message:
    'At least one of active_alert_delete_threshold or inactive_alert_delete_threshold is required.',
  path: ['active_alert_delete_threshold'],
};

const ACTIVE_DESCRIPTION =
  'Delete alerts that are pending, active or recovering and started more than this many days ago.';
const INACTIVE_DESCRIPTION = 'Delete inactive alerts that ended more than this many days ago.';

export const alertDeletionPreviewQuerySchema = lazySchema(() =>
  z
    .object({
      active_alert_delete_threshold: queryIntSchema(THRESHOLD_BOUNDS)
        .optional()
        .describe(ACTIVE_DESCRIPTION),
      inactive_alert_delete_threshold: queryIntSchema(THRESHOLD_BOUNDS)
        .optional()
        .describe(INACTIVE_DESCRIPTION),
    })
    .strict()
    .refine(hasThreshold, REQUIRE_THRESHOLD)
    .describe('Thresholds of the alert deletion to preview.')
);

export type AlertDeletionPreviewQuery = z.infer<typeof alertDeletionPreviewQuerySchema>;

export const alertDeletionBodySchema = lazySchema(() =>
  z
    .object({
      active_alert_delete_threshold: z
        .number()
        .int()
        .min(THRESHOLD_BOUNDS.min)
        .max(THRESHOLD_BOUNDS.max)
        .optional()
        .describe(ACTIVE_DESCRIPTION),
      inactive_alert_delete_threshold: z
        .number()
        .int()
        .min(THRESHOLD_BOUNDS.min)
        .max(THRESHOLD_BOUNDS.max)
        .optional()
        .describe(INACTIVE_DESCRIPTION),
    })
    .strict()
    .refine(hasThreshold, REQUIRE_THRESHOLD)
    .describe('Thresholds of the alert deletion to run.')
);

export type AlertDeletionBody = z.infer<typeof alertDeletionBodySchema>;

export const alertDeletionPreviewResponseSchema = lazySchema(() =>
  z.object({
    affected_alert_count: z
      .number()
      .int()
      .min(0)
      .describe('Number of alerts in the space that a run with these thresholds would delete.'),
    is_partial: z
      .boolean()
      .describe(
        'True when the preview ran out of time before scanning every alert. affected_alert_count is then a lower bound.'
      ),
  })
);

export type AlertDeletionPreviewResponse = z.infer<typeof alertDeletionPreviewResponseSchema>;

export const alertDeletionRunStatusSchema = lazySchema(() =>
  z.enum(['in_progress', 'completed', 'failed'])
);

export type AlertDeletionRunStatus = z.infer<typeof alertDeletionRunStatusSchema>;

export const alertDeletionLastRunResponseSchema = lazySchema(() =>
  z.object({
    last_run: z
      .object({
        timestamp: isoDateTime().describe('When the latest run of the alert deletion task ended.'),
        status: alertDeletionRunStatusSchema.describe(
          'Status of the cleanup after that run. A cleanup can take several runs.'
        ),
        alerts_deleted: z
          .number()
          .int()
          .min(0)
          .describe('Number of alerts the cleanup had deleted after that run.'),
      })
      .nullable()
      .describe('The latest run in the current space, or null if none has run.'),
  })
);

export type AlertDeletionLastRunResponse = z.infer<typeof alertDeletionLastRunResponseSchema>;

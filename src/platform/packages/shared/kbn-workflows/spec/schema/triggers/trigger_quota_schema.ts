/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fromKueryExpression } from '@kbn/es-query';
import { lazySchema, z } from '@kbn/zod/v4';
import { timezoneNames } from './timezone_names';
import { IF_CONDITION_MAX_LENGTH } from '../../../common/constants';
import { parseQuotaWindow } from '../../../common/quota_window';
import { MAX_DURATION_LENGTH } from '../../../common/utils/duration/duration';

export const TriggerQuotaSchema = lazySchema(() =>
  z.strictObject({
    max: z.number().int().positive().describe('Maximum runs per quota window.'),
    window: z
      .string()
      .max(MAX_DURATION_LENGTH)
      .refine((window) => parseQuotaWindow(window) !== undefined, {
        message: 'Use 1d, 1w or a shorter duration that divides a day evenly, such as 15m or 6h.',
      })
      .describe('Local day (1d), ISO week (1w) or a duration that divides a day evenly.'),
    key: z
      .string()
      .min(1)
      .max(512)
      .regex(/^(?!.*\{[{%])\S(?:.*\S)?$/, 'Use a static quota key without surrounding whitespace.')
      .optional()
      .describe('Triggers with the same key share a quota. Defaults to the trigger type.'),
    condition: z
      .string()
      .max(IF_CONDITION_MAX_LENGTH, { abort: true })
      .refine((condition) => {
        try {
          fromKueryExpression(condition);
          return true;
        } catch {
          return false;
        }
      }, 'Use a valid KQL condition.')
      .optional()
      .describe('Only runs that match this KQL condition count toward the quota.'),
  })
);

export type TriggerQuota = z.infer<typeof TriggerQuotaSchema>;

export interface TriggerQuotaUsage {
  key: string;
  max: number;
  window: string;
  used: number;
  resetsAt: string;
}

export const validateTriggerQuotas = lazySchema(() =>
  z.superRefine<{
    triggers?: Array<{ type: string; quota?: TriggerQuota }>;
    settings?: unknown;
  }>(
    (workflow, ctx) => {
      if (!Array.isArray(workflow?.triggers)) {
        return;
      }
      const buckets = new Map<string, TriggerQuota>();
      const firstByType = new Map<string, TriggerQuota | undefined>();
      workflow.triggers.forEach((trigger, index) => {
        const { type, quota } = trigger ?? {};
        const key = quota?.key ?? type;

        // The engine selects the first trigger of these types, even for different schedules.
        if (type === 'manual' || type === 'alert' || type === 'scheduled') {
          const first = firstByType.get(type);
          if (!firstByType.has(type)) {
            firstByType.set(type, quota);
          } else if (
            Boolean(first) !== Boolean(quota) ||
            (first?.key ?? type) !== key ||
            first?.condition !== quota?.condition
          ) {
            ctx.addIssue({
              code: 'custom',
              path: ['triggers', index, 'quota'],
              message: `All "${type}" triggers must use the same quota or omit it.`,
            });
          }
        }

        if (!quota) {
          return;
        }
        const existing = buckets.get(key);
        if (!existing) {
          buckets.set(key, quota);
        } else if (existing.max !== quota.max || existing.window !== quota.window) {
          ctx.addIssue({
            code: 'custom',
            path: ['triggers', index, 'quota'],
            message: `Triggers sharing quota "${key}" must have the same max and window.`,
          });
        }
      });

      // The lightweight schema leaves settings unparsed.
      const { settings } = workflow;
      if (buckets.size && settings && typeof settings === 'object' && 'timezone' in settings) {
        const { timezone } = settings;
        if (
          timezone !== undefined &&
          (typeof timezone !== 'string' || !timezoneNames.includes(timezone))
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['settings', 'timezone'],
            message: 'Use a valid IANA time zone for trigger quotas.',
          });
        }
      }
    },
    // The YAML parser can ignore unrelated type errors on templated step inputs.
    { when: () => true }
  )
);

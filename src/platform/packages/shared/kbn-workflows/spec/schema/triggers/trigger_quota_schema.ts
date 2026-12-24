/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KueryNode } from '@kbn/es-query';
import { fromKueryExpression, nodeTypes } from '@kbn/es-query';
import { lazySchema, z } from '@kbn/zod/v4';
import { IF_CONDITION_MAX_LENGTH } from '../../../common/constants';
import { parseQuotaWindow } from '../../../common/quota_window';
import { MAX_DURATION_LENGTH } from '../../../common/utils/duration/duration';

// @kbn/eval-kql returns false for unsupported functions and for fields outside `event`,
// which would let runs bypass the quota.
const isSupportedQuotaCondition = (node: KueryNode): boolean => {
  if (!nodeTypes.function.isNode(node)) {
    return false;
  }
  if (node.function === 'and' || node.function === 'or' || node.function === 'not') {
    return node.arguments.every((arg) => isSupportedQuotaCondition(arg as KueryNode));
  }
  if (node.function !== 'is' && node.function !== 'range') {
    return false;
  }

  const field = node.arguments[0] as KueryNode;
  return (
    nodeTypes.literal.isNode(field) &&
    typeof field.value === 'string' &&
    field.value.startsWith('event.') &&
    (node.function === 'is' || nodeTypes.literal.isNode(node.arguments[2] as KueryNode))
  );
};

// This limit also bounds the run ids that the engine sends in one usage search.
const MAX_QUOTA_RUNS = 10_000;

/** Quota for built-in triggers. They have no `condition` because it needs a registered event. */
export const TriggerQuotaSchema = lazySchema(() =>
  z.strictObject({
    max: z.number().int().positive().max(MAX_QUOTA_RUNS).describe('Maximum runs per quota window.'),
    window: z
      .string()
      .max(MAX_DURATION_LENGTH)
      .refine((window) => parseQuotaWindow(window) !== undefined, {
        message:
          'Use 1d, 1w or a duration of at least 1m and less than 1d that divides a day evenly.',
      })
      .describe(
        'UTC day (1d), ISO week (1w, Monday 00:00 UTC) or a shorter duration of at least 1m that divides a day evenly.'
      ),
    key: z
      .string()
      .min(1)
      .max(512)
      .regex(/^(?!.*\{[{%])\S(?:.*\S)?$/, 'Use a static quota key without surrounding whitespace.')
      .optional()
      .describe('Triggers with the same key share a quota. Defaults to the trigger type.'),
  })
);

/** Quota for registered event triggers, which can count only some events. */
export const EventTriggerQuotaSchema = lazySchema(() =>
  TriggerQuotaSchema.extend({
    condition: z
      .string()
      .max(IF_CONDITION_MAX_LENGTH, { abort: true })
      .refine((condition) => {
        try {
          return isSupportedQuotaCondition(fromKueryExpression(condition));
        } catch {
          return false;
        }
      }, 'Use KQL comparisons on event.* fields, optionally combined with AND, OR or NOT.')
      .optional()
      .describe('Only runs that match this KQL condition count toward the quota.'),
  })
);

export type TriggerQuota = z.infer<typeof EventTriggerQuotaSchema>;

export interface TriggerQuotaUsage {
  key: string;
  max: number;
  window: string;
  used: number;
  resetsAt: string;
}

export const validateTriggerQuotas = (
  triggers: ReadonlyArray<{ type: string; 'connector-id'?: string; quota?: TriggerQuota }>,
  ctx: z.RefinementCtx
): void => {
  const buckets = new Map<string, TriggerQuota>();
  const firstByTrigger = new Map<string, TriggerQuota | undefined>();
  triggers.forEach(({ type, 'connector-id': connectorId, quota }, index) => {
    const key = quota?.key ?? type;

    // The engine selects the first trigger of a type and connector, even for different schedules.
    const triggerKey = JSON.stringify([type, connectorId?.trim()]);
    const first = firstByTrigger.get(triggerKey);
    if (!firstByTrigger.has(triggerKey)) {
      firstByTrigger.set(triggerKey, quota);
    } else if (
      Boolean(first) !== Boolean(quota) ||
      (first?.key ?? type) !== key ||
      first?.condition !== quota?.condition
    ) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'quota'],
        message: connectorId
          ? `All "${type}" triggers for connector "${connectorId}" must use the same quota or omit it.`
          : `All "${type}" triggers must use the same quota or omit it.`,
      });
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
        path: [index, 'quota'],
        message: `Triggers sharing quota "${key}" must have the same max and window.`,
      });
    }
  });
};

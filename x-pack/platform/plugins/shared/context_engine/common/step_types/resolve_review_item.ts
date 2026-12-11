/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { i18n } from '@kbn/i18n';
import { MAX_KI_CONTENT_LENGTH } from '@kbn/context-engine-common';
import { MAINTENANCE_CONFIDENCE_LEVELS } from '../dreaming';
import {
  MAINTENANCE_BATCH_SIZE,
  MAINTENANCE_REVIEW_TRIGGERS,
  MAX_MAINTENANCE_REVIEW_REASON_LENGTH,
} from './gather_maintenance';
import {
  aiIndexIdSchema,
  MAX_KI_DESCRIPTION_LENGTH,
  MAX_KI_ID_LENGTH,
  MAX_KI_TITLE_LENGTH,
} from './ki';

export const RESOLVE_REVIEW_ITEM_STEP_ID = 'context-engine.resolveReviewItem' as const;

export const REVIEW_ITEM_KINDS = ['merge', 'changed', 'conflict'] as const;
export type ReviewItemKind = (typeof REVIEW_ITEM_KINDS)[number];

const MAX_CONTENT_PARTS = 100;
const MAX_FINGERPRINT_LENGTH = 64;

const idSchema = lazySchema(() => z.string().min(1).max(MAX_KI_ID_LENGTH));

/** A change memory maintenance left for a person, as its proposal carries it. */
export const reviewItemInputSchema = lazySchema(() =>
  z.object({
    kind: z.enum(REVIEW_ITEM_KINDS),
    trigger: z.enum(MAINTENANCE_REVIEW_TRIGGERS),
    confidence: z.enum(MAINTENANCE_CONFIDENCE_LEVELS).optional(),
    reason: z.string().max(MAX_MAINTENANCE_REVIEW_REASON_LENGTH),
    winner_id: idSchema.describe('The fact or entity maintenance would keep'),
    loser_ids: z
      .array(idSchema)
      .min(1)
      .max(MAINTENANCE_BATCH_SIZE)
      .describe('The facts or entities maintenance would tombstone'),
    keep_id: idSchema
      .optional()
      .describe(
        'The fact or entity to keep as written instead, tombstoning the others. Without it, winner_id is kept and takes the proposed text'
      ),
    title: z.string().min(1).max(MAX_KI_TITLE_LENGTH).optional(),
    description: z.string().min(1).max(MAX_KI_DESCRIPTION_LENGTH).optional(),
    content: z
      .array(z.string().max(MAX_KI_CONTENT_LENGTH))
      .max(MAX_CONTENT_PARTS)
      .optional()
      .describe('The content the kept item would get, in parts that are joined in order'),
    fingerprint: z
      .string()
      .min(1)
      .max(MAX_FINGERPRINT_LENGTH)
      .describe('Changes when one of the items does, so an outdated proposal is not applied'),
  })
);

export type ReviewItemInput = z.infer<typeof reviewItemInputSchema>;

export const resolveReviewItemInputSchema = lazySchema(() =>
  z.object({
    ai_index_id: aiIndexIdSchema,
    review_item: reviewItemInputSchema,
  })
);

export const resolveReviewItemOutputSchema = lazySchema(() =>
  z.object({
    kept_id: z.string().describe('The fact or entity that was kept'),
    tombstoned_ids: z.array(z.string()).describe('The facts or entities that were tombstoned'),
  })
);

export const resolveReviewItemStepCommonDefinition: CommonStepDefinition<
  typeof resolveReviewItemInputSchema,
  typeof resolveReviewItemOutputSchema
> = {
  id: RESOLVE_REVIEW_ITEM_STEP_ID,
  label: i18n.translate('xpack.contextEngine.workflows.steps.resolveReviewItem.label', {
    defaultMessage: 'Resolve memory review item',
  }),
  description: i18n.translate('xpack.contextEngine.workflows.steps.resolveReviewItem.description', {
    defaultMessage:
      'Apply a change memory maintenance left for a person: keep one fact or entity of an AI index and tombstone the ones it replaces.',
  }),
  category: StepCategory.Kibana,
  stability: 'tech_preview',
  exposure: 'managed_only',
  inputSchema: resolveReviewItemInputSchema,
  outputSchema: resolveReviewItemOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.contextEngine.workflows.steps.resolveReviewItem.documentation.details',
      {
        defaultMessage:
          'Without keep_id, the proposed change is applied: winner_id is kept, takes the proposed ' +
          'text, and the other items are tombstoned. With keep_id, that item is kept as written ' +
          'and the others are tombstoned. The kept item is marked as edited by a person, so ' +
          'automation leaves the decision alone. The step fails when an item no longer exists, ' +
          'or when the proposed change is applied after one of its items changed.',
      }
    ),
  },
};

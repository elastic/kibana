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
import {
  MAINTENANCE_CONFIDENCE_LEVELS,
  MAINTENANCE_CONFLICT_POLICIES,
  MAINTENANCE_CONFLICT_RESOLUTIONS,
  MAINTENANCE_TIE_POLICIES,
} from '../dreaming';
import { rejectedItemSchema } from './apply_dream_changes';
import {
  MAINTENANCE_BATCH_SIZE,
  MAX_BATCH_RELATED,
  MAX_MAINTENANCE_BATCHES,
  MAX_MAINTENANCE_LISTED_CHANGES,
  MAX_MAINTENANCE_REASON_LENGTH,
  maintenanceBatchSchema,
  maintenanceChangeSchema,
  maintenancePendingReviewSchema,
  maintenanceHeldBackSchema,
} from './gather_maintenance';
import {
  aiIndexIdSchema,
  MAX_KI_DESCRIPTION_LENGTH,
  MAX_KI_ID_LENGTH,
  MAX_KI_TITLE_LENGTH,
} from './ki';

export const APPLY_MAINTENANCE_CHANGES_STEP_ID = 'context-engine.applyMaintenanceChanges' as const;

const MAX_CHANGES = MAINTENANCE_BATCH_SIZE * 5;
const MAX_PLANNED_IDS = MAX_MAINTENANCE_BATCHES * MAX_BATCH_RELATED * 2;

const idSchema = lazySchema(() => z.string().min(1).max(MAX_KI_ID_LENGTH));
const reasonSchema = lazySchema(() => z.string().max(MAX_MAINTENANCE_REASON_LENGTH));
const titleSchema = lazySchema(() => z.string().min(1).max(MAX_KI_TITLE_LENGTH));
const descriptionSchema = lazySchema(() => z.string().min(1).max(MAX_KI_DESCRIPTION_LENGTH));
const contentSchema = lazySchema(() => z.string().min(1).max(MAX_KI_CONTENT_LENGTH));

export const maintenanceMergeSchema = lazySchema(() =>
  z.object({
    survivor: idSchema,
    absorbed: z.array(idSchema).min(1).max(MAINTENANCE_BATCH_SIZE),
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    content: contentSchema.optional(),
    reason: reasonSchema,
  })
);

export const maintenanceContradictionSchema = lazySchema(() =>
  z.object({
    ids: z.tuple([idSchema, idSchema]),
    label: z.enum(['changed', 'conflict']),
    confidence: z
      .enum(MAINTENANCE_CONFIDENCE_LEVELS)
      .describe('How sure the model is that the two facts contradict and match this label'),
    content: contentSchema
      .optional()
      .describe('With changed: what the newer fact says, now that it replaces the older'),
    reason: reasonSchema,
  })
);

export const maintenanceRewriteSchema = lazySchema(() =>
  z.object({
    id: idSchema,
    title: titleSchema.optional(),
    content: contentSchema,
    reason: reasonSchema,
  })
);

export const maintenanceSummarySchema = lazySchema(() =>
  z.object({
    id: idSchema,
    description: descriptionSchema.optional(),
    content: contentSchema,
    reason: reasonSchema,
  })
);

export const maintenanceRelationshipRemovalSchema = lazySchema(() =>
  z.object({ id: idSchema, reason: reasonSchema })
);

/** The changes the maintenance model proposes for one batch. */
export const maintenanceChangeSetSchema = lazySchema(() =>
  z.object({
    merges: z.array(maintenanceMergeSchema).max(MAX_CHANGES).default([]),
    contradictions: z.array(maintenanceContradictionSchema).max(MAX_CHANGES).default([]),
    rewrites: z.array(maintenanceRewriteSchema).max(MAX_CHANGES).default([]),
    summaries: z.array(maintenanceSummarySchema).max(MAX_CHANGES).default([]),
    relationships: z
      .array(maintenanceRelationshipRemovalSchema)
      .max(MAX_CHANGES * 5)
      .default([])
      .describe('Relationships to remove: duplicates, and inverses of another one'),
  })
);

export type MaintenanceChangeSet = z.infer<typeof maintenanceChangeSetSchema>;

export const applyMaintenanceChangesInputSchema = lazySchema(() =>
  z.object({
    ai_index_id: aiIndexIdSchema,
    batch: maintenanceBatchSchema
      .optional()
      .describe('The batch the model reviewed, as gathered. Changes may only touch its items'),
    changes: maintenanceChangeSetSchema
      .optional()
      .describe('The changes the maintenance model returned for the batch'),
    fixes: z
      .array(maintenanceChangeSchema)
      .max(MAX_MAINTENANCE_LISTED_CHANGES)
      .optional()
      .describe('The fixes the gather step listed: items and relationships to tombstone'),
    plan_only: z
      .boolean()
      .optional()
      .describe('Check and resolve the changes and report what they would do, without writing'),
    planned_ids: z
      .array(idSchema)
      .max(MAX_PLANNED_IDS)
      .optional()
      .describe(
        'Items earlier batches of the run already change. A change that names only these repeats one and is left out'
      ),
    conflict_resolution: z
      .enum(MAINTENANCE_CONFLICT_RESOLUTIONS)
      .optional()
      .describe(
        'Override the AI index slider preset controlling whether contradictions auto-settle or go to review'
      ),
    conflict_policy: z
      .enum(MAINTENANCE_CONFLICT_POLICIES)
      .optional()
      .describe('Override which contradiction labels may auto-settle'),
    min_confidence: z
      .enum(MAINTENANCE_CONFIDENCE_LEVELS)
      .optional()
      .describe('Override the minimum model confidence required to auto-settle a contradiction'),
    on_tie: z
      .enum(MAINTENANCE_TIE_POLICIES)
      .optional()
      .describe(
        'Override whether tied contradictions route to needs_review or break ties deterministically'
      ),
  })
);

export const applyMaintenanceChangesOutputSchema = lazySchema(() =>
  z.object({
    written: z.number().describe('Facts, entities and relationships written'),
    changes: z.array(maintenanceChangeSchema).describe('What changed, each with why'),
    needs_review: z
      .array(maintenanceChangeSchema)
      .describe('Changes not made because a person must decide, each with why'),
    review_items: z
      .array(maintenancePendingReviewSchema)
      .max(MAX_MAINTENANCE_LISTED_CHANGES)
      .describe(
        'Grouped conflicts and merges left for a person to review, with proposed resolutions'
      ),
    rejected: z.array(rejectedItemSchema).describe('Changes that broke a rule, each with why'),
    held_back: z
      .array(maintenanceHeldBackSchema)
      .max(1)
      .describe('The changes of a batch held back because the model would remove too many items'),
    removals: z
      .number()
      .describe('Items the model removed, or would: those absorbed by merges and conflict losers'),
    plans: z
      .array(
        z.object({
          batch: maintenanceBatchSchema,
          changes: maintenanceChangeSetSchema,
          rejected: z
            .array(rejectedItemSchema)
            .describe('Changes the plan rejected that applying it will not see again'),
        })
      )
      .max(1)
      .optional()
      .describe(
        'With plan_only and a batch: the batch and its changes, to pass back to apply them'
      ),
  })
);

export type ApplyMaintenanceChangesOutput = z.infer<typeof applyMaintenanceChangesOutputSchema>;

export const applyMaintenanceChangesStepCommonDefinition: CommonStepDefinition<
  typeof applyMaintenanceChangesInputSchema,
  typeof applyMaintenanceChangesOutputSchema
> = {
  id: APPLY_MAINTENANCE_CHANGES_STEP_ID,
  label: i18n.translate('xpack.contextEngine.workflows.steps.applyMaintenanceChanges.label', {
    defaultMessage: 'Apply memory maintenance changes',
  }),
  description: i18n.translate(
    'xpack.contextEngine.workflows.steps.applyMaintenanceChanges.description',
    {
      defaultMessage:
        'Merge duplicates, settle contradictions, rewrite and summarize facts and entities, and remove relationships in an AI index.',
    }
  ),
  category: StepCategory.Kibana,
  stability: 'tech_preview',
  inputSchema: applyMaintenanceChangesInputSchema,
  outputSchema: applyMaintenanceChangesOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.contextEngine.workflows.steps.applyMaintenanceChanges.documentation.details',
      {
        defaultMessage:
          'A merge keeps one item, adds the memories and sightings of the others to it with a ' +
          'supersedes reference to each, moves their relationships to it and tombstones them. ' +
          'Two contradicting facts that were true at different times are merged into the newer ' +
          'one; two that conflict keep the one seen last, and the other is tombstoned. Items a ' +
          'person edited keep their text and are never tombstoned; a change that would need ' +
          'either is listed for review and, where proposals are available, put up as a proposal ' +
          'a person approves or dismisses. Every item must belong to the batch and its audience. ' +
          'A merge that would absorb more than 3 items is listed for review, and a batch whose ' +
          'changes would remove more than half its items, and at least 4, is held back whole. ' +
          'With plan_only, nothing is written or proposed.',
      }
    ),
  },
};

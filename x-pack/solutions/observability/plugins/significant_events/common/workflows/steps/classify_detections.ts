/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { MAX_ID_LENGTH, skipMarkerSchema } from '@kbn/significant-events-schema';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { lazySchema, z } from '@kbn/zod/v4';
import { batchEntrySchema } from './detection_batch';

export const MAX_INPUT_ROWS = 1_000;
const MAX_ROW_COLUMNS = 20;

const rowsSchema = lazySchema(() =>
  z.array(z.array(z.unknown()).max(MAX_ROW_COLUMNS)).max(MAX_INPUT_ROWS)
);

export const classifyDetectionsInputSchema = lazySchema(() =>
  z.object({
    /**
     * The `get_detections` rows: `[rule_uuid, _source, ...]`. Absent when that query had none. A row
     * the flaky-rule gate held back says so in its `held_back` column: the classifier may skip it
     * when its live event still holds, and never hands it to the agent.
     */
    rows: rowsSchema.optional(),
    /**
     * The names of the row columns, in order, so each detection can be handed over by field name.
     * Absent with the rows when `get_detections` failed: an empty batch.
     */
    columns: z.array(z.string().max(64)).max(MAX_ROW_COLUMNS).default([]),
    space_id: z.string().max(MAX_ID_LENGTH),
    max_skip_age_hours: z
      .number()
      .min(1)
      .max(24 * 30),
    /**
     * How far back the live events a detection belongs to are read. It matches the default 90-day
     * `.rule-events` retention and is capped at 90: a live event with no version inside it reads
     * as "not a live member", and nothing warns when retention is raised above it.
     */
    live_lookback_days: z.number().min(1).max(90).default(90),
    /**
     * How long the gate keeps a detection from the agent: a held-back rule's change after a review
     * that covers it, and a detection that shows no change until a run has one.
     */
    review_fresh_minutes: z.number().int().min(15).max(1_440).default(240),
    /**
     * The most detections handed to the agent in one run (`detectionBatchMax`). `get_detections`
     * returns a pool of rows to classify, so a detection that waits does not take a slot from one
     * that shows a change; the rows past this wait for a later run.
     */
    batch_max: z.number().int().min(1).max(MAX_INPUT_ROWS).default(10),
  })
);

const countsSchema = lazySchema(() => z.record(z.string().max(64), z.number().int().min(0)));

export const classifyDetectionsOutputSchema = lazySchema(() =>
  z.object({
    /** The detections the agent reads, by field name: only the `needs_agent` ones. */
    batch: z.array(batchEntrySchema).max(MAX_INPUT_ROWS),
    /** Rules whose detections are stamped processed. */
    skipped_rule_uuids: z.array(z.string().max(MAX_ID_LENGTH)).max(MAX_INPUT_ROWS),
    /** Why each skipped rule was skipped, in the shape a processed marker stores. */
    skips: z
      .array(z.object({ rule_uuid: z.string().max(MAX_ID_LENGTH), skip: skipMarkerSchema }))
      .max(MAX_INPUT_ROWS),
    /** Number of detections in `batch`; a numeric field so workflows can tell an empty batch from a missing output. */
    row_count: z.number().int().min(0),
    skipped_count: z.number().int().min(0),
    /**
     * Detections the classifier would have sent to the agent but holds: a flaky rule's change, or a
     * detection that waits for a run with a change. They stay pending.
     */
    held_back_count: z.number().int().min(0),
    /** The held detections by why they stay pending: `flaky_rule`, `batch_cap`, or the waiting reason. */
    held_reason_counts: countsSchema,
    needs_agent_count: z.number().int().min(0),
    reason_counts: countsSchema,
    /** The decisions on `flaky_probe` rows of rules already in a live event, skips included. */
    flaky_live_reason_counts: countsSchema,
    /**
     * The skipped detections the classifier judged. A rule's older unprocessed detections are
     * stamped with them; a newer one, which the classifier never saw, is not.
     */
    skipped_detection_ids: z.array(z.string().max(MAX_ID_LENGTH)).max(MAX_INPUT_ROWS),
    /** The classification itself failed: `batch` holds every row the agent may read, unjudged. */
    failed: z.boolean(),
  })
);

export type ClassifyDetectionsOutput = z.infer<typeof classifyDetectionsOutputSchema>;

export const classifyDetectionsStepCommonDefinition: CommonStepDefinition<
  typeof classifyDetectionsInputSchema,
  typeof classifyDetectionsOutputSchema
> = {
  id: 'significantEvents.classifyDetections',
  label: i18n.translate('xpack.significantEvents.workflows.classifyDetectionsStepLabel', {
    defaultMessage: 'Classify significant events detections',
  }),
  category: StepCategory.Elasticsearch,
  description: i18n.translate(
    'xpack.significantEvents.workflows.classifyDetectionsStepDescription',
    {
      defaultMessage:
        'The gate before the discovery agent: decides per detection whether anything changed since someone last looked, by comparing whether the rule’s query returns rows now (the breach the rule itself recorded) with the member state in its live events and counting the time from the later of the verdict and the agent’s last review, so that only what the agent must reprocess reaches it. Read-only.',
    }
  ),
  exposure: 'managed_only',
  inputSchema: classifyDetectionsInputSchema,
  outputSchema: classifyDetectionsOutputSchema,
};

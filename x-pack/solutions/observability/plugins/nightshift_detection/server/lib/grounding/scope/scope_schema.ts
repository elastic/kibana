/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { TRIAGER_ANSWER_LIMITS } from '../../../../common/detection_triager_answer';
import { GROUNDING_BOUNDS } from '../grounding_limits';

const nameSchema = lazySchema(() => z.string().min(1).max(GROUNDING_BOUNDS.max_name_length));

/** A column and the value a line must have in it. */
const wherePairSchema = lazySchema(() =>
  z.strictObject({
    field: nameSchema.describe('Column to filter on.'),
    value: z
      .union([z.string().max(GROUNDING_BOUNDS.max_name_length), z.number(), z.boolean()])
      .describe(
        'Value observed in the rows, with its original type. For a multi-value column, give one value: only text and boolean columns match multi-value cells.'
      ),
    match: z
      .enum(['exact', 'phrase', 'substring'])
      .optional()
      .describe(
        'exact (default) compares the whole value. phrase matches consecutive analyzed words in a text column. substring matches characters literally in a text or keyword column, including inside words.'
      ),
  })
);

/**
 * Where a grounding tool reads: the population an evidence item of a case selects, or a source a
 * case of the batch names, over a window. Both are ids, timestamps and column names; the model
 * never writes query text. With no `detection_id`, a case is read only when it is the only one in
 * the conversation.
 */
export const groundingScopeSchema = lazySchema(() =>
  z
    .discriminatedUnion('type', [
      z.strictObject({
        type: z.literal('evidence').describe('Read a planned evidence item.'),
        evidence_id: z
          .string()
          .min(1)
          .max(TRIAGER_ANSWER_LIMITS.evidence_id_max_length)
          .describe(
            'ID of an item in the case evidence: E1 for the signal; a member names its own.'
          ),
        detection_id: z
          .string()
          .min(1)
          .max(TRIAGER_ANSWER_LIMITS.event_id_max_length)
          .optional()
          .describe('Case containing the item. Omit only when a single case is attached.'),
      }),
      z.strictObject({
        type: z.literal('source').describe('Follow up beyond the planned evidence.'),
        source_id: nameSchema.describe('Source ID from an attached case or event member.'),
        from: z.iso.datetime().describe('Inclusive start of the log window.'),
        to: z.iso
          .datetime()
          .describe(
            `Exclusive end, at most ${GROUNDING_BOUNDS.max_window_minutes} minutes after from.`
          ),
        where: z
          .array(wherePairSchema)
          .max(GROUNDING_BOUNDS.max_where_pairs)
          .default([])
          .describe('Provide at least one filter. Each row must match every pair.'),
        failing: z
          .array(wherePairSchema)
          .max(GROUNDING_BOUNDS.max_where_pairs)
          .optional()
          .describe(
            'Pairs that mark a failing row within the rows `where` selects. The summary then returns `failing` beside `total`, counted in the same read and window.'
          ),
      }),
    ])
    .describe('A case evidence item or a filtered time window on an attached source.')
);

export type GroundingScope = z.infer<typeof groundingScopeSchema>;

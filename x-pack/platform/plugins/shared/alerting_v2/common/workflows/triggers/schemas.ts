/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tagsSchema } from '@kbn/alerting-v2-schemas';
import { lazySchema, z } from '@kbn/zod/v4';

const MAX_RULE_SNAPSHOT_FIELD_LENGTH = 1024;

export const ruleSnapshotSchema = lazySchema(() =>
  z.object({
    ruleId: z.string().max(MAX_RULE_SNAPSHOT_FIELD_LENGTH).describe('Unique rule identifier.'),
    spaceId: z
      .string()
      .max(MAX_RULE_SNAPSHOT_FIELD_LENGTH)
      .describe('Kibana space ID where the rule lives.'),
    version: z
      .number()
      .int()
      .min(1)
      .nullable()
      .describe(
        'Rule version after the operation, incremented on every change. Matches `rule.version` on the rule events. Null when the rule state could not be read.'
      ),
    tags: tagsSchema.describe('Rule tags for categorization.'),
  })
);

export type RuleSnapshot = z.infer<typeof ruleSnapshotSchema>;

export const ruleLifecycleEventSchema = lazySchema(() =>
  z.object({
    rule: ruleSnapshotSchema.describe('Rule affected by this operation.'),
  })
);

export type RuleLifecycleEvent = z.infer<typeof ruleLifecycleEventSchema>;

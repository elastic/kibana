/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { MAX_TAG_LENGTH } from '@kbn/alerting-v2-constants';

/** Maximum number of tags a single rule-ID resolution request can carry. */
export const RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS = 100;

export const resolveRuleIdsByTagsBodySchema = lazySchema(() =>
  z
    .object({
      tags: z
        .array(z.string().min(1).max(MAX_TAG_LENGTH))
        .min(1)
        .max(RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS)
        .describe(
          'Exact rule tag values. A rule matches when its `metadata.tags` include at least one of them.'
        ),
    })
    .strict()
    .meta({ id: 'alerting_resolve_rule_ids_by_tags_request' })
);

export type ResolveRuleIdsByTagsBody = z.infer<typeof resolveRuleIdsByTagsBodySchema>;

export const resolveRuleIdsByTagsResponseSchema = lazySchema(() =>
  z
    .object({
      ids: z.array(z.string()).describe('The IDs of every matching alert rule.'),
    })
    .meta({ id: 'alerting_resolve_rule_ids_by_tags_response' })
);

export type ResolveRuleIdsByTagsResponse = z.infer<typeof resolveRuleIdsByTagsResponseSchema>;

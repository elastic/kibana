/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALLOWED_SCORE_TAGS } from '@kbn/nightshift-investigation-evaluators';

export const MAX_TAGS_PER_SCORE = 24;

/** The tags of a score's `metadata.tags` that are in the allowed set; anything else is dropped. */
export const readTags = (metadata: Record<string, unknown> | undefined): string[] => {
  const tags = metadata?.tags;
  return Array.isArray(tags)
    ? tags.filter((tag): tag is string => typeof tag === 'string' && ALLOWED_SCORE_TAGS.has(tag))
    : [];
};

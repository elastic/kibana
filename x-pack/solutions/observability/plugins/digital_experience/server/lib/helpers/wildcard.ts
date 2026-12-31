/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';

/** `value` as a wildcard pattern's literal text: `*` and `?` match themselves. */
export const escapeWildcard = (value: string): string => value.replace(/[\\*?]/g, '\\$&');

/**
 * A query for the documents whose `field` contains `text`, whatever its case unless
 * `caseInsensitive` is false, which a field that is stored in lowercase doesn't need.
 */
export const containsQuery = (
  field: string,
  text: string,
  { caseInsensitive = true }: { caseInsensitive?: boolean } = {}
): estypes.QueryDslQueryContainer => ({
  wildcard: {
    [field]: {
      value: `*${escapeWildcard(text)}*`,
      ...(caseInsensitive ? { case_insensitive: true } : {}),
    },
  },
});

/**
 * A query for the session summaries with `term`, whatever its case, anywhere in their id, user,
 * device and other values the summaries task copies into `search`, as a lowercase wildcard field.
 */
export const summarySearchQuery = (term: string): estypes.QueryDslQueryContainer =>
  containsQuery('search', term.trim().toLowerCase(), { caseInsensitive: false });

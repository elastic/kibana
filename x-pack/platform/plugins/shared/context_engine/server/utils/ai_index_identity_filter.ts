/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { createSpaceDslFilter } from './space_filter';

/**
 * Matches the documents that identify the given AI indices in `spaceId`: by `id`, or by `_id` for
 * entries saved before documents had an `id`.
 */
export const createAiIndexIdentityDslFilter = (
  aiIndexIds: string | readonly string[],
  spaceId: string
): QueryDslQueryContainer => {
  const ids = typeof aiIndexIds === 'string' ? [aiIndexIds] : [...aiIndexIds];
  return {
    bool: {
      filter: [
        createSpaceDslFilter(spaceId),
        {
          bool: {
            should: [{ terms: { id: ids } }, { ids: { values: ids } }],
            minimum_should_match: 1,
          },
        },
      ],
    },
  };
};

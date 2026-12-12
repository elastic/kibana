/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import type { OverviewFilters } from '../../../../common/overview_filters';
import { PAGE_LIST_ROWS } from '../../../../common/top_rows';
import type { ApplicationEntryPagesResponse } from '../../../../common/types/overview';
import type { CountedTermsAggregation } from '../../../lib/helpers/aggregations';
import { sessionScopeFilters } from '../../sessions/list_sessions';
import { summaryFilterClauses } from './summary_filters';

/** How many entry pages the Overview holds, which its table pages through. */
export const ENTRY_PAGES_SIZE = PAGE_LIST_ROWS;

interface EntryPageBucket {
  key: string | number;
  doc_count: number;
  bounced: { doc_count: number };
}

interface EntryPagesAggs {
  entry_pages: Omit<CountedTermsAggregation, 'buckets'> & { buckets: EntryPageBucket[] };
}

export const buildEntryPagesRequest = ({
  serviceName,
  start,
  end,
  environment,
  filters = {},
  indices,
}: {
  serviceName: string;
  start: number;
  end: number;
  environment?: string;
  filters?: OverviewFilters;
  /** The index expressions the summaries are read from. */
  indices: DigitalExperienceIndices;
}) => ({
  index: indices.browserSessions,
  ignore_unavailable: true,
  allow_no_indices: true,
  size: 0,
  allow_partial_search_results: false,
  query: {
    bool: {
      filter: [
        ...sessionScopeFilters({
          serviceName,
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
          environment,
        }),
        { exists: { field: 'entry_page' } },
        ...summaryFilterClauses(filters),
      ],
    },
  },
  aggs: {
    entry_pages: {
      terms: { field: 'entry_page', size: ENTRY_PAGES_SIZE },
      aggs: { bounced: { filter: { term: { bounced: true } } } },
    },
  },
});

/** The pages the application's sessions started on, from the session summaries. */
export const getEntryPages = async (
  client: ElasticsearchClient,
  params: Parameters<typeof buildEntryPagesRequest>[0],
  signal?: AbortSignal
): Promise<ApplicationEntryPagesResponse> => {
  const response: SearchResponse<unknown, EntryPagesAggs> = await client.search(
    buildEntryPagesRequest(params),
    { signal }
  );
  const aggs = response.aggregations;
  return {
    entryPages: (aggs?.entry_pages.buckets ?? []).map((bucket) => ({
      page: String(bucket.key),
      sessions: bucket.doc_count,
      bounceRate: bucket.doc_count > 0 ? bucket.bounced.doc_count / bucket.doc_count : 0,
    })),
  };
};

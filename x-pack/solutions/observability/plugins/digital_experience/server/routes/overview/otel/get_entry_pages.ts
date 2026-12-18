/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchRequest, SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import type { OverviewFilters } from '../../../../common/overview_filters';
import { SESSION_SAMPLING_RATE } from '../../../../common/session_sampling';
import { PAGE_LIST_ROWS } from '../../../../common/top_rows';
import type { ApplicationEntryPagesResponse } from '../../../../common/types/overview';
import type { CountedTermsAggregation } from '../../../lib/helpers/aggregations';
import { sessionWeightRuntimeMappings, sessionWeightSum } from '../../../lib/otel/session_weight';
import { sessionScopeFilters } from '../../sessions/list_sessions';
import { summaryFilterClauses } from './summary_filters';

/**
 * How many entry pages are read: more than Top pages lists, so a page of its list is rarely outside
 * them, as the pages sessions start on the most are among those viewed the most.
 */
export const ENTRY_PAGES_SIZE = PAGE_LIST_ROWS * 3;

interface WeightAgg {
  value: number | null;
}

interface EntryPageBucket {
  key: string | number;
  doc_count: number;
  weight: WeightAgg;
  bounced: { doc_count: number; weight: WeightAgg };
}

interface EntryPageTerms {
  pages: Omit<CountedTermsAggregation, 'buckets'> & {
    buckets: EntryPageBucket[];
    sum_other_doc_count?: number;
  };
}

interface EntryPagesAggs {
  matching: {
    doc_count: number;
    by_route: EntryPageTerms & { doc_count: number };
    by_path: EntryPageTerms & { doc_count: number };
    with_routes: { doc_count: number };
  };
}

/**
 * The sessions that started on each page, and those of them that bounced, extrapolated for
 * sampling (`sessionWeightSum`).
 */
const entryPageTerms = (field: string) => ({
  pages: {
    terms: { field, size: ENTRY_PAGES_SIZE, order: { weight: 'desc' as const } },
    aggs: {
      weight: sessionWeightSum(),
      bounced: {
        filter: { term: { bounced: true } },
        aggs: { weight: sessionWeightSum() },
      },
    },
  },
});

const HAS_ENTRY_ROUTE = { exists: { field: 'entry_route' } };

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
}): SearchRequest => ({
  index: indices.browserSessions,
  ignore_unavailable: true,
  allow_no_indices: true,
  size: 0,
  // Whether there are summaries at all: with none, the pages' entries are not known rather than 0
  track_total_hits: 1,
  allow_partial_search_results: false,
  runtime_mappings: sessionWeightRuntimeMappings(SESSION_SAMPLING_RATE),
  query: {
    bool: {
      filter: [
        ...sessionScopeFilters({
          serviceName,
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
          environment,
        }),
        {
          bool: {
            should: [HAS_ENTRY_ROUTE, { exists: { field: 'entry_page' } }],
            minimum_should_match: 1,
          },
        },
      ],
    },
  },
  aggs: {
    // The summaries of the filters: those that match none still say summaries exist
    matching: {
      filter: { bool: { filter: summaryFilterClauses(filters) } },
      aggs: {
        // Summaries that name pages by route; every one written since has its journey's routes
        with_routes: { filter: { exists: { field: 'journey_routes' } } },
        // Each page named as Top pages names it: by its route, or by its path without one
        by_route: { filter: HAS_ENTRY_ROUTE, aggs: entryPageTerms('entry_route') },
        // Summaries written before they named pages by route have the path only
        by_path: {
          filter: { bool: { must_not: [HAS_ENTRY_ROUTE] } },
          aggs: entryPageTerms('entry_page'),
        },
      },
    },
  },
});

/**
 * The pages of both lists, a page in both counted once, with the most sessions first: a range
 * with summaries written before and after the routes has a page's sessions in both.
 */
const mergeEntryPages = (
  lists: EntryPageBucket[][]
): ApplicationEntryPagesResponse['entryPages'] => {
  const pages = new Map<string, { sessions: number; bounced: number }>();
  for (const { key, weight, bounced } of lists.flat()) {
    const page = String(key);
    const counted = pages.get(page) ?? { sessions: 0, bounced: 0 };
    pages.set(page, {
      sessions: counted.sessions + (weight.value ?? 0),
      bounced: counted.bounced + (bounced.weight.value ?? 0),
    });
  }
  return [...pages]
    .map(([page, { sessions, bounced }]) => ({
      page,
      sessions: Math.round(sessions),
      bounceRate: sessions > 0 ? bounced / sessions : 0,
    }))
    .sort((a, b) => b.sessions - a.sessions || a.page.localeCompare(b.page));
};

const isComplete = (terms?: EntryPageTerms) => (terms?.pages.sum_other_doc_count ?? 0) === 0;

/**
 * The pages the application's sessions started on, from the session summaries, named as Top pages
 * names them.
 */
export const getEntryPages = async (
  client: ElasticsearchClient,
  params: Parameters<typeof buildEntryPagesRequest>[0],
  signal?: AbortSignal
): Promise<ApplicationEntryPagesResponse> => {
  const response: SearchResponse<unknown, EntryPagesAggs> = await client.search(
    buildEntryPagesRequest(params),
    { signal }
  );
  const aggs = response.aggregations?.matching;
  const total = response.hits.total;
  return {
    hasSummaries: (typeof total === 'number' ? total : (total?.value ?? 0)) > 0,
    entryPages: mergeEntryPages([
      aggs?.by_route.pages.buckets ?? [],
      aggs?.by_path.pages.buckets ?? [],
    ]),
    isComplete: isComplete(aggs?.by_route) && isComplete(aggs?.by_path),
    summariesWithoutRoutes: (aggs?.doc_count ?? 0) > 0 && aggs?.with_routes.doc_count === 0,
  };
};

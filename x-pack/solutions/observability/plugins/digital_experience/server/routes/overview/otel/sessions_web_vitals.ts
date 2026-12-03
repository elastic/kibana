/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { withSpan } from '@kbn/apm-utils';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { CORE_WEB_VITALS, type CoreWebVital } from '../../../../common/core_web_vitals';
import type { OverviewFilters } from '../../../../common/overview_filters';
import { SESSIONS_INDEX_PATTERN } from '../../../../common/sessions';
import type { WebVitals } from '../../../../common/types/applications';
import { p75Of, sumOf, type PercentilesAggregation } from '../../../lib/helpers/aggregations';
import {
  summedVitalAggs,
  toSummedVitalAggregation,
  toWebVitals,
  type SummedVitalBucket,
} from '../../../lib/helpers/web_vitals';
import { crossingEdgesFilter, withinEdgeShare } from '../../../services/sessions/summaries_cover';
import { sessionScopeFilters } from '../../sessions/list_sessions';
import { OVERVIEW_SESSIONS_WEB_VITALS_SPAN_NAME } from '../constants';
import { summaryFilterClauses } from './summary_filters';

export interface SessionsWebVitalsParams {
  serviceName: string;
  start: number;
  end: number;
  environment?: string;
  /** Only the filters the summaries have too (`canReadSummaries`) narrow the sessions. */
  filters?: OverviewFilters;
}

/**
 * The web vitals of the sessions that overlap the period, from their summaries: a session counts
 * with all its samples, as in the KPI row. The ratings add up the samples of every session, and
 * the p75 merges their histograms into one distribution, which their own p75s can't give.
 */
export const sessionsWebVitalsSearch = ({
  serviceName,
  start,
  end,
  environment,
  filters = {},
}: SessionsWebVitalsParams): estypes.SearchRequest => ({
  index: SESSIONS_INDEX_PATTERN,
  size: 0,
  // Whether there is a session at all.
  track_total_hits: 1,
  // Before sessions are set up there is no index, and no sessions.
  ignore_unavailable: true,
  allow_no_indices: true,
  // A shard that fails fails the search, so a failure is never shown as better or missing vitals.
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
        ...summaryFilterClauses(filters),
      ],
    },
  },
  aggs: Object.fromEntries(
    CORE_WEB_VITALS.map((vital) => [
      vital,
      summedVitalAggs(vital, {
        p75: p75Of(`web_vital_histograms.${vital}`),
        // The samples of the sessions crossing the period's edges, which bound those the
        // summaries have beyond the events.
        crossingEdges: {
          filter: crossingEdgesFilter(start, end),
          aggs: { samples: sumOf(`web_vital_samples.${vital}.count`) },
        },
      }),
    ])
  ),
});

type SessionsWebVitalsAggregations = Record<
  CoreWebVital,
  SummedVitalBucket & {
    p75: PercentilesAggregation;
    crossingEdges: { samples: { value: number | null } };
  }
>;

const isWithinEdgeShare = (aggregations: SessionsWebVitalsAggregations): boolean =>
  withinEdgeShare(
    CORE_WEB_VITALS.map((vital) => ({
      total: aggregations[vital].samples.value,
      crossing: aggregations[vital].crossingEdges.samples.value ?? 0,
    }))
  );

const toSessionsWebVitals = (aggregations: SessionsWebVitalsAggregations): WebVitals => {
  const vitalOf = (vital: CoreWebVital) =>
    toSummedVitalAggregation(aggregations[vital], aggregations[vital].p75);
  return toWebVitals({
    lcp: vitalOf('lcp'),
    inp: vitalOf('inp'),
    cls: vitalOf('cls'),
    fcp: vitalOf('fcp'),
    ttfb: vitalOf('ttfb'),
  });
};

const hasHits = ({ hits }: estypes.SearchResponse<unknown>): boolean =>
  (typeof hits.total === 'number' ? hits.total : (hits.total?.value ?? 0)) > 0;

/**
 * The web vitals of the period from the session summaries, or `undefined` when they can't answer:
 * the user can't read them, the period has no session, as when sessions are not enabled (yet), or
 * the sessions crossing its edges hold too many of a vital's samples (`withinEdgeShare`), and the
 * events have to.
 */
export const getSessionsWebVitals = (
  esClient: ElasticsearchClient,
  params: SessionsWebVitalsParams,
  signal?: AbortSignal
): Promise<WebVitals | undefined> =>
  withSpan(OVERVIEW_SESSIONS_WEB_VITALS_SPAN_NAME, async () => {
    try {
      const response = await esClient.search(sessionsWebVitalsSearch(params), { signal });
      const aggregations = response.aggregations as unknown as
        | SessionsWebVitalsAggregations
        | undefined;
      return hasHits(response) && aggregations && isWithinEdgeShare(aggregations)
        ? toSessionsWebVitals(aggregations)
        : undefined;
    } catch (error) {
      // The Overview route asks for the Overview's privileges, not the read of the summaries.
      if (isResponseError(error) && error.statusCode === 403) {
        return undefined;
      }
      throw error;
    }
  });

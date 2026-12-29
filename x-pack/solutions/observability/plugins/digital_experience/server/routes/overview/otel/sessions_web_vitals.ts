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
import type { DigitalExperienceIndices } from '../../../../common/indices';
import type { WebVitals } from '../../../../common/types/applications';
import { p75Of, sumOf, type PercentilesAggregation } from '../../../lib/helpers/aggregations';
import { totalHitsOf } from '../../../lib/helpers/values';
import {
  summedVitalAggs,
  type SummedVitalBucket,
  toSummedVitalAggregation,
  toWebVitals,
} from '../../../lib/helpers/web_vitals';
import { otelSearchDefaults } from '../../../lib/otel/queries';
import { withinEdgeShare } from '../../../services/sessions/summaries_cover';
import { OVERVIEW_SESSIONS_WEB_VITALS_SPAN_NAME } from '../constants';
import {
  crossingSessionsFilter,
  summariesScopeQuery,
  type SummariesScope,
} from './summary_filters';

export type SessionsWebVitalsParams = SummariesScope & {
  /** The index expressions the summaries are read from. */
  indices: DigitalExperienceIndices;
};

type SessionsWebVitalsAggregations = Record<
  CoreWebVital,
  SummedVitalBucket & { p75: PercentilesAggregation }
> & {
  crossing: Record<CoreWebVital, { value: number }>;
};

const sessionsWebVitalsSearch = (params: SessionsWebVitalsParams): estypes.SearchRequest => ({
  ...otelSearchDefaults(params.indices.browserSessions),
  // Distinguish no sessions from sessions without any vital samples.
  track_total_hits: 1,
  query: summariesScopeQuery(params),
  aggs: {
    // Native percentiles merge histograms without casting each session's five fields to t-digests.
    ...Object.fromEntries(
      CORE_WEB_VITALS.map((vital) => [
        vital,
        summedVitalAggs(vital, { p75: p75Of(`web_vital_histograms.${vital}`) }),
      ])
    ),
    crossing: {
      filter: crossingSessionsFilter(params.start, params.end),
      aggs: Object.fromEntries(
        CORE_WEB_VITALS.map((vital) => [vital, sumOf(`web_vital_samples.${vital}.count`)])
      ),
    },
  },
});

const toSessionsWebVitals = (aggs: SessionsWebVitalsAggregations): WebVitals => {
  const vitalOf = (vital: CoreWebVital) => toSummedVitalAggregation(aggs[vital], aggs[vital].p75);
  return toWebVitals({
    lcp: vitalOf('lcp'),
    inp: vitalOf('inp'),
    cls: vitalOf('cls'),
    fcp: vitalOf('fcp'),
    ttfb: vitalOf('ttfb'),
  });
};

const isWithinEdgeShare = (aggs: SessionsWebVitalsAggregations): boolean =>
  withinEdgeShare(
    CORE_WEB_VITALS.map((vital) => ({
      total: aggs[vital].samples.value,
      crossing: aggs.crossing[vital].value,
    }))
  );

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
      const { aggregations, hits } = await esClient.search<never, SessionsWebVitalsAggregations>(
        sessionsWebVitalsSearch(params),
        { signal }
      );
      return aggregations && totalHitsOf(hits.total) > 0 && isWithinEdgeShare(aggregations)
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

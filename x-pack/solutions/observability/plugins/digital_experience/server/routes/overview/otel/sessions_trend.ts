/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { DEFAULT_OVERVIEW_PERCENTILE } from '../../../../common/overview_filters';
import { SESSION_SAMPLING_RATE } from '../../../../common/session_sampling';
import { percentileOf, type PercentilesAggregation } from '../../../lib/helpers/aggregations';
import {
  webExperienceAggregation,
  type ExperienceAggregation,
} from '../../../lib/helpers/experience_rating';
import { dateHistogram } from '../../../lib/helpers/time_series';
import { otelSearchDefaults } from '../../../lib/otel/queries';
import { MAX_EDGE_SHARE } from '../../../services/sessions/summaries_cover';
import type { OverviewSearchParams } from './search_requests';
import type { TrendBucket } from './search_responses';
import { summariesScopeQuery } from './summary_filters';

/** A bucket of the sessions that started in it, with their ratings. */
export type SessionsTrendBucket = TrendBucket & { experience: ExperienceAggregation };

interface TrendAggregations {
  before: { weight: { value: number } };
  started: {
    doc_count: number;
    loadTime: PercentilesAggregation;
    trend: { buckets: SessionsTrendBucket[] };
  };
  ended: { trend: { buckets: Array<{ weight: { value: number } }> } };
}

export interface SessionsTrend {
  buckets: SessionsTrendBucket[];
  loadTime: PercentilesAggregation;
  eventRanges: estypes.QueryDslQueryContainer[];
  minimums: Map<number, number>;
}

const weight = {
  sum: {
    field: 'page_load_count',
    script: {
      source: `
        double rate = doc[params.rate].size() > 0 ? doc[params.rate].value : 1.0;
        return rate > 0 && rate <= 1 ? _value / rate : _value;
      `,
      params: { rate: SESSION_SAMPLING_RATE },
    },
  },
};

const trendSearch = (params: OverviewSearchParams): estypes.SearchRequest => {
  const {
    start,
    end,
    histogram,
    indices,
    apdexThresholdMs,
    percentile = DEFAULT_OVERVIEW_PERCENTILE,
  } = params;
  const loadTime = percentileOf('load_time.histogram', percentile);
  // The sessions are rated with the application's T, as the Sessions tab rates them.
  const experience = webExperienceAggregation(apdexThresholdMs);
  const trend = (field: string) => dateHistogram({ start, end, histogram, field });
  return {
    ...otelSearchDefaults(indices.browserSessions),
    query: summariesScopeQuery(params),
    aggs: {
      before: { filter: { range: { start_time: { lt: start } } }, aggs: { weight } },
      started: {
        filter: { range: { start_time: { gte: start } } },
        aggs: {
          loadTime,
          trend: { ...trend('start_time'), aggs: { weight, loadTime, experience } },
        },
      },
      ended: {
        filter: { range: { end_time: { lte: end } } },
        aggs: { trend: { ...trend('end_time'), aggs: { weight } } },
      },
    },
  };
};

const toSessionsTrend = (
  { before, started, ended }: TrendAggregations,
  { start, end }: OverviewSearchParams,
  until: number
): SessionsTrend => {
  const { buckets } = started.trend;
  const eventRanges: estypes.QueryDslQueryContainer[] = [];
  const minimums = new Map<number, number>();
  // Every load in a session still open at a boundary could fall on either side of it.
  // Subtracting ends from starts carries even sessions spanning several buckets forward.
  let incoming = before.weight.value;
  buckets.forEach(({ key, weight: { value } }, index) => {
    const count = value ?? 0;
    const outgoing = Math.max(0, incoming + count - ended.trend.buckets[index].weight.value);
    const minimum = Math.max(0, count - outgoing);
    const maximum = count + incoming;
    const next = buckets[index + 1]?.key ?? end + 1;
    if (
      minimum === 0 ||
      outgoing > MAX_EDGE_SHARE * minimum ||
      incoming > MAX_EDGE_SHARE * maximum ||
      next - 1 > until
    ) {
      minimums.set(key, minimum);
      eventRanges.push({ range: { '@timestamp': { gte: Math.max(start, key), lt: next } } });
    }
    incoming = outgoing;
  });
  return { buckets, loadTime: started.loadTime, eventRanges, minimums };
};

export const getSessionsTrend = async (
  esClient: ElasticsearchClient,
  params: OverviewSearchParams,
  until: number,
  signal?: AbortSignal
): Promise<SessionsTrend | undefined> => {
  try {
    const { aggregations } = await esClient.search<never, TrendAggregations>(trendSearch(params), {
      signal,
    });
    return aggregations?.started.doc_count
      ? toSessionsTrend(aggregations, params, until)
      : undefined;
  } catch (error) {
    if (isResponseError(error) && error.statusCode === 403) {
      return undefined;
    }
    throw error;
  }
};

export const mergeTrendBuckets = (
  sessions: SessionsTrend,
  events: TrendBucket[]
): TrendBucket[] | undefined => {
  const raw = new Map(events.map((bucket) => [bucket.key, bucket]));
  let estimated = false;
  const buckets = sessions.buckets.map((bucket) => {
    const minimum = sessions.minimums.get(bucket.key);
    const event = raw.get(bucket.key);
    // Retention can leave no events or only part of the first surviving bucket.
    if (minimum !== undefined && event?.doc_count && (event.weight.value ?? 0) >= minimum) {
      return event;
    }
    estimated ||= Boolean(bucket.weight.value);
    return bucket;
  });
  return estimated ? buckets : undefined;
};

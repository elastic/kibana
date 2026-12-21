/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApdexThreshold } from '../../../../common/apdex';
import { experienceScore } from '../../../../common/experience_score';
import type { OverviewPercentile } from '../../../../common/overview_filters';
import { toExperienceCounts } from '../../../lib/helpers/experience_rating';
import type { HistogramBuckets, WebVitals } from '../../../../common/types/applications';
import type { ApplicationOverview, OverviewTrendPoint } from '../../../../common/types/overview';
import { getPercentile } from '../../../lib/helpers/aggregations';
import { NO_WEB_VITALS } from '../../../../common/core_web_vitals';
import { toWebVitals } from '../../../lib/helpers/web_vitals';
import type { OverviewLogsAggregations, TrendBucket } from './search_responses';
import { mergeTrendBuckets, type SessionsTrend } from './sessions_trend';

/**
 * The trend of the charts: every bucket, with a `null` duration where nothing was timed. The
 * Session Apdex is of the sessions that started in the bucket, so `null` without session summaries.
 */
export const toTrend = (buckets: TrendBucket[], sessions?: SessionsTrend): OverviewTrendPoint[] => {
  const experienceByKey = new Map(
    (sessions?.buckets ?? []).map(({ key, experience }) => [key, experience])
  );
  return buckets.map(({ key, weight, loadTime }) => ({
    timestamp: key,
    pageLoads: Math.round(weight.value ?? 0),
    loadTimePercentileMs: getPercentile(loadTime),
    experienceScore: experienceScore(toExperienceCounts(experienceByKey.get(key))),
  }));
};

/**
 * One application's Overview vitals and trend. Missing aggregations are the empty data of indices
 * that do not exist: counts are zero, and percentiles without samples are `null`. `webVitals`, from
 * the session summaries, replaces the logs' when set. `scoredSessions` rates the trend's sessions
 * even when `sessions` is left out for its page loads, as a session's rating needs no vitals.
 */
export const toOverview = (
  serviceName: string,
  percentile: OverviewPercentile,
  trendHistogram: HistogramBuckets,
  logs?: OverviewLogsAggregations,
  {
    webVitals,
    sessions,
    scoredSessions = sessions,
    apdexThreshold,
  }: {
    webVitals?: WebVitals;
    /** The summaries' trend, for the page loads. */
    sessions?: SessionsTrend;
    /** The summaries' trend, for the Session Apdex; `sessions` by default. */
    scoredSessions?: SessionsTrend;
    apdexThreshold?: ApdexThreshold;
  } = {}
): ApplicationOverview => {
  const metrics = logs?.inEnvironment;
  const events = metrics?.pageLoads.trend.buckets ?? [];
  // Without the events' aggregations, e.g. their index gone, the summaries are the only trend.
  const trendSessions = sessions ?? (metrics ? undefined : scoredSessions);
  const estimated = trendSessions && mergeTrendBuckets(trendSessions, events);
  const trend = toTrend(estimated ?? events, scoredSessions);
  const loadTime = estimated ? trendSessions?.loadTime : metrics?.pageLoads.loadTime;
  return {
    serviceName,
    percentile,
    pageLoads: {
      count: estimated
        ? trend.reduce((total, point) => total + point.pageLoads, 0)
        : Math.round(metrics?.pageLoads.weight.value ?? 0),
    },
    loadTime: { percentileMs: loadTime ? getPercentile(loadTime) : null },
    webVitals: webVitals ?? (metrics ? toWebVitals(metrics) : NO_WEB_VITALS),
    trend,
    ...(apdexThreshold ? { apdexThreshold } : {}),
    ...(estimated ? { trendFromSummaries: true } : {}),
    trendHistogram,
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apdexScore } from '../../../../common/apdex';
import type { ApdexThreshold } from '../../../../common/apdex';
import type { OverviewPercentile } from '../../../../common/overview_filters';
import { toApdexCounts } from '../../../lib/helpers/apdex';
import type { HistogramBuckets, WebVitals } from '../../../../common/types/applications';
import type { ApplicationOverview, OverviewTrendPoint } from '../../../../common/types/overview';
import { getPercentile } from '../../../lib/helpers/aggregations';
import { NO_WEB_VITALS } from '../../../../common/core_web_vitals';
import { toWebVitals } from '../../../lib/helpers/web_vitals';
import type { OverviewLogsAggregations, TrendBucket } from './search_responses';
import { mergeTrendBuckets, type SessionsTrend } from './sessions_trend';

/** The trend of both charts: every bucket, with a `null` duration where nothing was timed. */
export const toTrend = (buckets: TrendBucket[]): OverviewTrendPoint[] =>
  buckets.map(({ key, weight, loadTime, apdex }) => ({
    timestamp: key,
    pageLoads: Math.round(weight.value ?? 0),
    loadTimePercentileMs: getPercentile(loadTime),
    apdex: apdexScore(toApdexCounts(apdex)),
  }));

/**
 * One application's Overview vitals and trend. Missing aggregations are the empty data of indices
 * that do not exist: counts are zero, and percentiles without samples are `null`. `webVitals`, from
 * the session summaries, replaces the logs' when set.
 */
export const toOverview = (
  serviceName: string,
  percentile: OverviewPercentile,
  trendHistogram: HistogramBuckets,
  logs?: OverviewLogsAggregations,
  webVitals?: WebVitals,
  sessions?: SessionsTrend,
  apdexThreshold?: ApdexThreshold
): ApplicationOverview => {
  const metrics = logs?.inEnvironment;
  const events = metrics?.pageLoads.trend.buckets ?? [];
  const estimated = sessions && mergeTrendBuckets(sessions, events);
  const trend = toTrend(estimated ?? events);
  const loadTime = estimated ? sessions?.loadTime : metrics?.pageLoads.loadTime;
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

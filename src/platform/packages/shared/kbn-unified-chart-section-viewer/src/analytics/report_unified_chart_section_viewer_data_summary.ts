/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AnalyticsServiceStart } from '@kbn/core/public';
import type { MetricsTelemetry } from '../types';
import {
  MAX_DIMENSIONS_REACHED_EVENT_TYPE,
  METRIC_AGGREGATION_CONFIG_CHANGED_EVENT_TYPE,
  METRICS_ESQL_QUERY_FAILURE_EVENT_TYPE,
  METRICS_INFO_EVENT_TYPE,
  METRICS_TIME_RANGE_LIMIT_EVENT_TYPE,
  type MetricAggregationConfigChangedEvent,
  type MetricsEsqlQueryFailureEvent,
  type MetricsTimeRangeLimitEvent,
} from '../components/observability/metrics/telemetry';

export interface UnifiedChartSectionViewerTelemetry {
  trackMetricsInfo: (telemetryPayload: MetricsTelemetry) => void;
  trackMaxDimensionsReached: (maxDimensions: number) => void;
  trackAggregationConfigChanged: (event: MetricAggregationConfigChangedEvent) => void;
  trackEsqlQueryFailure: (event: MetricsEsqlQueryFailureEvent) => void;
  trackTimeRangeLimit: (event: MetricsTimeRangeLimitEvent) => void;
}

export const createUnifiedChartSectionViewerTelemetry = (
  analytics?: AnalyticsServiceStart
): UnifiedChartSectionViewerTelemetry => ({
  trackMetricsInfo: (telemetryPayload: MetricsTelemetry) => {
    if (!analytics) {
      return;
    }
    analytics.reportEvent(METRICS_INFO_EVENT_TYPE, telemetryPayload);
  },
  trackMaxDimensionsReached: (maxDimensions: number) => {
    if (!analytics) {
      return;
    }
    analytics.reportEvent(MAX_DIMENSIONS_REACHED_EVENT_TYPE, {
      max_dimensions: maxDimensions,
    });
  },
  trackAggregationConfigChanged: (event: MetricAggregationConfigChangedEvent) => {
    if (!analytics) {
      return;
    }
    analytics.reportEvent(METRIC_AGGREGATION_CONFIG_CHANGED_EVENT_TYPE, event);
  },
  trackEsqlQueryFailure: (event: MetricsEsqlQueryFailureEvent) => {
    if (!analytics) {
      return;
    }
    analytics.reportEvent(METRICS_ESQL_QUERY_FAILURE_EVENT_TYPE, event);
  },
  trackTimeRangeLimit: (event: MetricsTimeRangeLimitEvent) => {
    if (!analytics) {
      return;
    }
    analytics.reportEvent(METRICS_TIME_RANGE_LIMIT_EVENT_TYPE, event);
  },
});

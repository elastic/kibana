/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { termQuery, termsQuery } from '@kbn/es-query';
import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import { CORE_WEB_VITAL } from '../../../../common/core_web_vitals';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import { percentileOf } from '../../../lib/helpers/aggregations';
import { apdexAggregation } from '../../../lib/helpers/apdex';
import type { HistogramParams } from '../../../lib/helpers/time_series';
import { dateHistogram } from '../../../lib/helpers/time_series';
import type { OverviewFilters, OverviewPercentile } from '../../../../common/overview_filters';
import { DEFAULT_OVERVIEW_PERCENTILE } from '../../../../common/overview_filters';
import {
  EVENT_EXCEPTION,
  EVENT_NAVIGATION_TIMING,
  EVENT_WEB_VITAL,
  NAVIGATION_TIMING_LOAD_EVENT_END,
} from '../../../../common/otel_data';
import {
  browserDocuments,
  byEnvironment,
  otelSearchDefaults,
  serviceDocuments,
  webVital,
} from '../../../lib/otel/queries';
import {
  documentFilters,
  filterOptionsAggs,
  filterRuntimeMappings,
  pageLoadFilters,
} from '../../../lib/otel/overview_filters';
import { sessionWeightRuntimeMappings, sessionWeightSum } from '../../../lib/otel/session_weight';

export interface OverviewSearchParams {
  serviceName: string;
  start: number;
  end: number;
  /** Only this environment's data when set. */
  environment?: string;
  /** Only the data of the selected browser, OS, device and country, and the page loads of the page. */
  filters?: OverviewFilters;
  /** The percentile of the load time and its trend; 75 when left out. */
  percentile?: OverviewPercentile;
  /** Only the documents this query (the Overview's KQL, as a query) matches. */
  kuery?: estypes.QueryDslQueryContainer;
  /** The application's Apdex target T in milliseconds, which the trend's Apdex is computed with. */
  apdexThresholdMs: number;
  /** The buckets of the trend. */
  histogram: HistogramParams;
  /** Whether to aggregate the web vitals, which the session summaries can give instead. */
  withWebVitals?: boolean;
  /** Only buckets the summaries could not answer; omitted for an events-only trend. */
  eventRanges?: estypes.QueryDslQueryContainer[];
  /** Session summaries can supply all listed filter options except page URLs. */
  onlyPageOptions?: boolean;
  /** The index expressions the logs are read from: this cluster's and the remote clusters'. */
  indices: DigitalExperienceIndices;
}

/**
 * Page loads, load time, web vitals and the trend of one application, from the logs. The KPI row
 * has its own route (`get_otel_overview_kpis.ts`).
 *
 * Page loads count the navigation-timing events only, so soft navigations (`browser.navigation`)
 * and resource timings (`browser.resource_timing`), which carry timing attributes of their own, are
 * left out.
 *
 * The selected filters narrow the metrics only: the lists of the filters, and the environments of
 * the picker, are over the whole range so that every value stays selectable.
 */
export const logsSearch = ({
  serviceName,
  start,
  end,
  environment,
  filters = {},
  percentile = DEFAULT_OVERVIEW_PERCENTILE,
  kuery,
  apdexThresholdMs,
  histogram,
  withWebVitals = true,
  eventRanges,
  onlyPageOptions,
  indices,
}: OverviewSearchParams): estypes.SearchRequest => ({
  ...otelSearchDefaults(indices.logs),
  runtime_mappings: { ...filterRuntimeMappings(), ...sessionWeightRuntimeMappings() },
  query: {
    bool: {
      filter: [
        ...browserDocuments(start, end),
        ...serviceDocuments(serviceName),
        ...(kuery ? [kuery] : []),
        // Exceptions only contribute environments when the picker reads events.
        ...(onlyPageOptions && !withWebVitals
          ? termQuery(OTEL_EVENT_NAME, EVENT_NAVIGATION_TIMING)
          : termsQuery(OTEL_EVENT_NAME, [
              EVENT_NAVIGATION_TIMING,
              EVENT_WEB_VITAL,
              EVENT_EXCEPTION,
            ])),
      ],
    },
  },
  aggs: {
    ...byEnvironment(
      environment,
      {
        pageLoads: {
          // The web vitals carry no URL, so only page loads have the URL text to match.
          filter: {
            bool: {
              filter: [
                ...termQuery(OTEL_EVENT_NAME, EVENT_NAVIGATION_TIMING),
                ...pageLoadFilters(filters),
                ...(eventRanges
                  ? [eventRanges.length ? { bool: { should: eventRanges } } : { match_none: {} }]
                  : []),
              ],
            },
          },
          aggs: {
            // Page loads without a load event are counted but left out of the percentile.
            loadTime: percentileOf(NAVIGATION_TIMING_LOAD_EVENT_END, percentile),
            // Each page load counts as the sessions it comes from stand for, as the KPI row does.
            weight: sessionWeightSum(),
            // The counts of the trend sum to the page loads, and both charts share its buckets.
            trend: {
              ...dateHistogram({ start, end, histogram }),
              aggs: {
                loadTime: percentileOf(NAVIGATION_TIMING_LOAD_EVENT_END, percentile),
                weight: sessionWeightSum(),
                // Unweighted: Apdex is a ratio of samples from the same sessions.
                apdex: apdexAggregation(NAVIGATION_TIMING_LOAD_EVENT_END, apdexThresholdMs),
              },
            },
          },
        },
        ...(withWebVitals
          ? {
              lcp: webVital(CORE_WEB_VITAL.lcp),
              inp: webVital(CORE_WEB_VITAL.inp),
              cls: webVital(CORE_WEB_VITAL.cls),
              fcp: webVital(CORE_WEB_VITAL.fcp),
              ttfb: webVital(CORE_WEB_VITAL.ttfb),
            }
          : {}),
      },
      documentFilters(filters)
    ),
    ...filterOptionsAggs(filters, environment, onlyPageOptions ? ['pageUrl'] : undefined),
  },
});

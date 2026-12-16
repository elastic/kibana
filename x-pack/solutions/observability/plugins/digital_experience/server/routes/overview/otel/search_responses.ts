/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PercentilesAggregation } from '../../../lib/helpers/aggregations';
import type { ApdexAggregation } from '../../../lib/helpers/apdex';
import type { WebVitalAggregations } from '../../../lib/helpers/web_vitals';
import type { ByEnvironmentAggregations } from '../../../lib/otel/environments';
import type { FilterOptionsAggregations } from '../../../lib/otel/overview_filters';

// The aggregations `search_requests.ts` asks for, by the same names.

/** One bucket of the trend: the page loads it holds, as many as their sessions stand for, and their load time. */
export interface TrendBucket {
  key: number;
  doc_count: number;
  /** The sum of the weights of the page loads: `1 / rate` for each, as sampled sessions stand for more. */
  weight: { value: number | null };
  loadTime: PercentilesAggregation;
  /** The page loads of the bucket by Apdex band, not weighted. */
  apdex: ApdexAggregation;
}

/**
 * `logsSearch`: the metrics in the selected environment and filters, every environment for the
 * picker, and the filter values not supplied by sessions.
 */
export type OverviewLogsAggregations = ByEnvironmentAggregations<
  WebVitalAggregations & {
    pageLoads: {
      doc_count: number;
      weight: { value: number | null };
      loadTime: PercentilesAggregation;
      trend: { buckets: TrendBucket[] };
    };
  }
> &
  Partial<FilterOptionsAggregations>;

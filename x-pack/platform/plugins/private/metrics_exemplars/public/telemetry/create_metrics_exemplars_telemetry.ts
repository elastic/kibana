/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core/public';
import { METRICS_EXEMPLARS_INSPECTED_EVENT_TYPE } from './constants';
import type { MetricsExemplarInspectedEvent } from './types';

export interface MetricsExemplarsTelemetry {
  trackExemplarInspected: (event: MetricsExemplarInspectedEvent) => void;
}

export const createMetricsExemplarsTelemetry = (
  analytics: AnalyticsServiceSetup
): MetricsExemplarsTelemetry => ({
  trackExemplarInspected: (event: MetricsExemplarInspectedEvent) => {
    analytics.reportEvent(METRICS_EXEMPLARS_INSPECTED_EVENT_TYPE, event);
  },
});

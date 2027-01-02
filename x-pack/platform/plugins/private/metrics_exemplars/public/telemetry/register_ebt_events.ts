/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core/public';
import { METRICS_EXEMPLARS_INSPECTED_EVENT_TYPE } from './constants';

export const registerMetricsExemplarsEbtEvents = (analytics: AnalyticsServiceSetup) => {
  analytics.registerEventType({
    eventType: METRICS_EXEMPLARS_INSPECTED_EVENT_TYPE,
    schema: {
      has_trace: {
        type: 'boolean',
        _meta: {
          description:
            'Whether the inspected exemplar has a trace ID and a span ID, so its flyout offers the trace overview',
        },
      },
    },
  });
};

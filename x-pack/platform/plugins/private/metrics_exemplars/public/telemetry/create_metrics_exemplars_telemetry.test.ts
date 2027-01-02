/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core/public';
import { METRICS_EXEMPLARS_INSPECTED_EVENT_TYPE } from './constants';
import { createMetricsExemplarsTelemetry } from './create_metrics_exemplars_telemetry';

describe('createMetricsExemplarsTelemetry', () => {
  it('reports an inspected exemplar', () => {
    const analytics = {
      reportEvent: jest.fn(),
    } as unknown as AnalyticsServiceSetup;
    const telemetry = createMetricsExemplarsTelemetry(analytics);

    telemetry.trackExemplarInspected({ has_trace: true });

    expect(analytics.reportEvent).toHaveBeenCalledWith(METRICS_EXEMPLARS_INSPECTED_EVENT_TYPE, {
      has_trace: true,
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import {
  LENS_ESQL_CONVERSION_EVENT_TYPE,
  lensEsqlConversionEventType,
  registerEsqlConversionEventType,
  reportEsqlConversionEvent,
} from './esql_conversion_events';

describe('ES|QL conversion telemetry events', () => {
  it('registers the event type', () => {
    const { analytics } = coreMock.createSetup();

    registerEsqlConversionEventType(analytics);

    expect(analytics.registerEventType).toHaveBeenCalledWith(lensEsqlConversionEventType);
    expect(lensEsqlConversionEventType.eventType).toBe(LENS_ESQL_CONVERSION_EVENT_TYPE);
  });

  it('reports the event with its params', () => {
    const { analytics } = coreMock.createStart();

    reportEsqlConversionEvent(analytics, {
      event_name: 'unavailable',
      failure_reason: 'formula_not_supported',
    });

    expect(analytics.reportEvent).toHaveBeenCalledWith(LENS_ESQL_CONVERSION_EVENT_TYPE, {
      event_name: 'unavailable',
      failure_reason: 'formula_not_supported',
    });
  });
});

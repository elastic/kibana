/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { getApdexThreshold } from '../../lib/apdex/apdex_thresholds';
import { applicationRouteTestCases } from '../application_route.test_helpers';
import { APPLICATION_USAGE_ENDPOINT, usageRouteRepository } from './route';
import { getOtelUsage } from './otel/get_otel_usage';

jest.mock('./otel/get_otel_usage');
jest.mock('../../lib/apdex/apdex_thresholds');

const THRESHOLD = { thresholdMs: 2000, isDefault: false };

describe('GET /internal/digital_experience/applications/{serviceName}/usage', () => {
  beforeEach(() => {
    jest.mocked(getApdexThreshold).mockResolvedValue(THRESHOLD);
  });

  applicationRouteTestCases({
    route: () => {
      return usageRouteRepository[APPLICATION_USAGE_ENDPOINT];
    },
    getData: jest.mocked(getOtelUsage),
    hasFilters: true,
  });

  it("reads the application's Apdex target on every request and passes it on", async () => {
    jest.mocked(getOtelUsage).mockResolvedValue({} as never);
    const handler = usageRouteRepository[APPLICATION_USAGE_ENDPOINT].handler as (
      resources: unknown
    ) => Promise<unknown>;

    await handler({
      params: {
        path: { serviceName: 'shop' },
        query: { start: '2021-01-18T12:00:00.000Z', end: '2021-01-18T13:00:00.000Z' },
      },
      context: {
        core: Promise.resolve({
          elasticsearch: { client: { asCurrentUser: { search: jest.fn() } } },
          savedObjects: { client: {} },
          featureFlags: { getBooleanValue: async () => true },
        }),
      },
      request: { events: { aborted$: NEVER } },
      plugins: {},
      isServerless: false,
      isUxEnabled: true,
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => false,
    });

    expect(getApdexThreshold).toHaveBeenCalledWith({}, 'shop', expect.anything());
    expect(getOtelUsage).toHaveBeenCalledWith(
      expect.objectContaining({ apdexThreshold: THRESHOLD })
    );
  });
});

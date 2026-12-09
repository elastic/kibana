/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { applicationRouteTestCases } from '../application_route.test_helpers';
import { getOtelNetwork } from './otel/get_otel_network';
import { APPLICATION_NETWORK_ENDPOINT, networkRouteRepository } from './route';

jest.mock('./otel/get_otel_network');

describe('GET /internal/digital_experience/applications/{serviceName}/network', () => {
  applicationRouteTestCases({
    route: () => {
      return networkRouteRepository[APPLICATION_NETWORK_ENDPOINT];
    },
    getData: jest.mocked(getOtelNetwork),
  });

  it("reads the indices of the backend spans from APM's settings, only when asked", async () => {
    const getApmIndices = jest
      .fn()
      .mockResolvedValue({ transaction: 'traces-apm*', span: 'apm-*-span*' });
    const savedObjectsClient = {};
    jest.mocked(getOtelNetwork).mockResolvedValue({} as never);

    await (
      networkRouteRepository[APPLICATION_NETWORK_ENDPOINT].handler as (
        resources: unknown
      ) => Promise<unknown>
    )({
      params: {
        path: { serviceName: 'shop' },
        query: { start: '2021-01-18T12:00:00.000Z', end: '2021-01-18T13:00:00.000Z' },
      },
      context: {
        core: Promise.resolve({
          elasticsearch: { client: { asCurrentUser: {} } },
          savedObjects: { client: savedObjectsClient },
          featureFlags: { getBooleanValue: async () => true },
        }),
      },
      request: { events: { aborted$: NEVER } },
      plugins: { apmDataAccess: { getApmIndices } },
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => false,
    });

    const [[{ getBackendIndices }]] = jest.mocked(getOtelNetwork).mock.calls;
    expect(getApmIndices).not.toHaveBeenCalled();
    await expect(getBackendIndices()).resolves.toBe('traces-apm*,apm-*-span*');
    expect(getApmIndices).toHaveBeenCalledWith(savedObjectsClient);
  });

  it('looks for the backend spans on the remote clusters the space searches too', async () => {
    const getApmIndices = jest
      .fn()
      .mockResolvedValue({ transaction: 'traces-apm*', span: 'apm-*-span*' });
    // The space searches every remote cluster.
    const savedObjectsClient = {
      get: jest.fn().mockResolvedValue({
        attributes: { useAllRemoteClusters: true, selectedRemoteClusters: [] },
      }),
    };
    jest.mocked(getOtelNetwork).mockResolvedValue({} as never);

    await (
      networkRouteRepository[APPLICATION_NETWORK_ENDPOINT].handler as (
        resources: unknown
      ) => Promise<unknown>
    )({
      params: {
        path: { serviceName: 'shop' },
        query: { start: '2021-01-18T12:00:00.000Z', end: '2021-01-18T13:00:00.000Z' },
      },
      context: {
        core: Promise.resolve({
          elasticsearch: { client: { asCurrentUser: {} } },
          savedObjects: { client: savedObjectsClient },
          featureFlags: { getBooleanValue: async () => true },
        }),
      },
      request: { events: { aborted$: NEVER } },
      plugins: { apmDataAccess: { getApmIndices } },
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => false,
    });

    const [[{ getBackendIndices, getApmIndices: readApmIndices }]] =
      jest.mocked(getOtelNetwork).mock.calls;
    await expect(getBackendIndices()).resolves.toBe(
      'traces-apm*,apm-*-span*,*:traces-apm*,*:apm-*-span*'
    );
    // What APM is configured to read decides whether it can open a trace: this cluster's alone,
    // and read once for both.
    await expect(readApmIndices?.()).resolves.toBe('traces-apm*,apm-*-span*');
    expect(getApmIndices).toHaveBeenCalledTimes(1);
  });
});

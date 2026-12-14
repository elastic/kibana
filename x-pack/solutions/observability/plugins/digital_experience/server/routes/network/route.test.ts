/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { encode } from '@kbn/rison';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import { applicationRouteTestCases } from '../application_route.test_helpers';
import { networkApplicationTabRouteParams } from '../application_tab_route';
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

  it('accepts only the shared dimensions and valid network facets, without KQL', () => {
    const parse = (params: object) =>
      networkApplicationTabRouteParams.shape.query.safeParse({
        start: '2021-01-18T12:00:00.000Z',
        end: '2021-01-18T13:00:00.000Z',
        ...params,
      });
    const include = (value: string) => [{ value, exclude: false }];
    const facets = { method: include('GET'), statusCode: include('0') };
    const filters = encodeOverviewFilters({
      browser: include('Chrome'),
      os: include('Mac OS'),
      country: include('US'),
    });
    expect(parse({ filters, networkFacets: encode(facets) }).data).toMatchObject({
      filters,
      networkFacets: facets,
    });
    for (const name of ['pageUrl', 'pageContains', 'device', 'appVersion']) {
      expect(parse({ filters: encodeOverviewFilters({ [name]: include('value') }) }).success).toBe(
        false
      );
    }
    expect(parse({ kuery: 'browser.name: Chrome' }).success).toBe(false);
    expect(parse({ networkFacets: 'invalid' }).success).toBe(false);
    expect(parse({ networkFacets: encode({ errorType: include('TypeError') }) }).success).toBe(
      false
    );
    expect(parse({ networkFacets: encode({ statusCode: include('600') }) }).success).toBe(false);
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
});

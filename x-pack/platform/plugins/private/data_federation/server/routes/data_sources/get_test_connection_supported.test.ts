/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { RequestHandler } from '@kbn/core/server';
import {
  coreMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { License } from '@kbn/license-api-guard-plugin/server';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';

import {
  DATA_SOURCE_TEST_SUPPORTED_ROUTE_PATH,
  MINIMUM_LICENSE_TYPE,
  PLUGIN_ID,
  PLUGIN_NAME,
} from '../../../common';
import { registerGetTestConnectionSupported } from './get_test_connection_supported';

const createEnterpriseLicense = (): License => {
  const license = new License();
  license.setup({ pluginName: PLUGIN_NAME, logger: loggingSystemMock.createLogger() });
  license.start({
    pluginId: PLUGIN_ID,
    minimumLicenseType: MINIMUM_LICENSE_TYPE,
    licensing: {
      license$: new BehaviorSubject(
        licensingMock.createLicense({ license: { type: 'enterprise' } })
      ),
    },
  });
  return license;
};

const setup = () => {
  const router = httpServiceMock.createRouter();
  registerGetTestConnectionSupported(router, createEnterpriseLicense());

  const [[routeConfig, handler]] = router.get.mock.calls;
  const coreContext = coreMock.createRequestHandlerContext();
  const context = coreMock.createCustomRequestHandlerContext({ core: coreContext });
  const esRequest = coreContext.elasticsearch.client.asInternalUser.transport.request;
  const response = httpServerMock.createResponseFactory();

  const callRoute = () =>
    (handler as RequestHandler)(
      context,
      httpServerMock.createKibanaRequest({ method: 'get' }),
      response
    );

  return { routeConfig, esRequest, response, callRoute };
};

describe('registerGetTestConnectionSupported', () => {
  it('registers an internal GET route', () => {
    const { routeConfig } = setup();

    expect(routeConfig.path).toBe(DATA_SOURCE_TEST_SUPPORTED_ROUTE_PATH);
    expect(routeConfig.options).toEqual({ access: 'internal' });
  });

  it('asks Elasticsearch for the connection test capability as the internal user', async () => {
    const { esRequest, response, callRoute } = setup();
    esRequest.mockResolvedValue({ supported: true });

    await callRoute();

    expect(esRequest).toHaveBeenCalledWith({
      method: 'GET',
      path: '/_capabilities',
      querystring: {
        method: 'POST',
        path: '/_query/data_source/_test',
        capabilities: 'data_source_test_connection',
      },
    });
    expect(response.ok).toHaveBeenCalledWith({ body: { supported: true } });
  });

  it.each([
    ['the feature flag is off', { supported: false }],
    ['some nodes cannot tell', { supported: null }],
  ])('reports no support when %s', async (_, capabilities) => {
    const { esRequest, response, callRoute } = setup();
    esRequest.mockResolvedValue(capabilities);

    await callRoute();

    expect(response.ok).toHaveBeenCalledWith({ body: { supported: false } });
  });

  it('does not report an Elasticsearch error as missing support', async () => {
    const { esRequest, response, callRoute } = setup();
    const error = Object.assign(new Error('api_not_available_exception'), { statusCode: 410 });
    esRequest.mockRejectedValue(error);

    await expect(callRoute()).rejects.toBe(error);
    expect(response.ok).not.toHaveBeenCalled();
  });
});

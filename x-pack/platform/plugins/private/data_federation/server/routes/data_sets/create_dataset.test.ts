/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import { errors } from '@elastic/elasticsearch';
import type { TransportResult } from '@elastic/elasticsearch';
import type { RequestHandler } from '@kbn/core/server';
import {
  coreMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { License } from '@kbn/license-api-guard-plugin/server';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { MINIMUM_LICENSE_TYPE, PLUGIN_ID, PLUGIN_NAME } from '../../../common';
import { registerCreateDataset } from './create_dataset';

const notFoundError = new errors.ResponseError({
  body: {},
  statusCode: 404,
  headers: {},
  warnings: [],
  meta: {} as TransportResult['meta'],
});

const setup = () => {
  const router = httpServiceMock.createRouter();
  const license = new License();
  license.setup({ pluginName: PLUGIN_NAME, logger: loggingSystemMock.createLogger() });
  license.start({
    pluginId: PLUGIN_ID,
    minimumLicenseType: MINIMUM_LICENSE_TYPE,
    licensing: {
      license$: new BehaviorSubject(licensingMock.createLicense({ license: { type: 'trial' } })),
    },
  });

  registerCreateDataset(router, license);

  const [[, handler]] = router.put.mock.calls;
  const core = coreMock.createRequestHandlerContext();
  const { request: esRequest } = core.elasticsearch.client.asCurrentUser.transport;

  const callHandler = async (query: Record<string, boolean>) => {
    const response = httpServerMock.createResponseFactory();
    await (handler as RequestHandler)(
      coreMock.createCustomRequestHandlerContext({ core }),
      httpServerMock.createKibanaRequest({
        params: { id: 'logs' },
        query,
        body: { data_source: 'ds', resource: 's3://bucket/*' },
      }),
      response
    );
    return response;
  };

  return { esRequest, callHandler };
};

describe('registerCreateDataset', () => {
  it('replaces the data set without checking for an existing one by default', async () => {
    const { esRequest, callHandler } = setup();
    esRequest.mockResolvedValue({});

    const response = await callHandler({ create: false });

    expect(response.ok).toHaveBeenCalled();
    expect(esRequest).toHaveBeenCalledTimes(1);
    expect(esRequest).toHaveBeenCalledWith(expect.objectContaining({ method: 'PUT' }));
  });

  it('returns 409 without saving when create is set and the name exists', async () => {
    const { esRequest, callHandler } = setup();
    esRequest.mockResolvedValue({});

    const response = await callHandler({ create: true });

    expect(response.conflict).toHaveBeenCalledWith({
      body: { message: 'A dataset named [logs] already exists.' },
    });
    expect(esRequest).toHaveBeenCalledTimes(1);
    expect(esRequest).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET' }));
  });

  it('saves when create is set and the name does not exist', async () => {
    const { esRequest, callHandler } = setup();
    esRequest.mockRejectedValueOnce(notFoundError).mockResolvedValueOnce({});

    const response = await callHandler({ create: true });

    expect(response.ok).toHaveBeenCalled();
    expect(esRequest).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'PUT' }));
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { ObjectType } from '@kbn/config-schema';
import type { RequestHandler, RouteConfig } from '@kbn/core/server';
import {
  coreMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { License } from '@kbn/license-api-guard-plugin/server';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import {
  DATA_SET_STATE_ROUTE_PATHS,
  MINIMUM_LICENSE_TYPE,
  PLUGIN_ID,
  PLUGIN_NAME,
  type ResourceStateAction,
} from '../../../common';
import { registerSetDatasetState } from './set_dataset_state';

const setup = (action: ResourceStateAction) => {
  const router = httpServiceMock.createRouter();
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

  registerSetDatasetState(router, license, action);

  const [[config, handler]] = router.post.mock.calls;
  return {
    config: config as RouteConfig<unknown, unknown, unknown, 'post'>,
    handler: handler as RequestHandler,
  };
};

const callHandler = async (action: ResourceStateAction, transportResult: Promise<unknown>) => {
  const { handler } = setup(action);
  const core = coreMock.createRequestHandlerContext();
  core.elasticsearch.client.asCurrentUser.transport.request.mockReturnValue(
    transportResult as ReturnType<typeof core.elasticsearch.client.asCurrentUser.transport.request>
  );
  const response = httpServerMock.createResponseFactory();
  await handler(
    coreMock.createCustomRequestHandlerContext({ core }),
    httpServerMock.createKibanaRequest({ params: { id: 'logs' } }),
    response
  );
  return { request: core.elasticsearch.client.asCurrentUser.transport.request, response };
};

describe('registerSetDatasetState', () => {
  it.each<[ResourceStateAction, string]>([
    ['open', '/_query/dataset/logs/_open'],
    ['close', '/_query/dataset/logs/_close'],
  ])('WHEN %s SHOULD POST to %s', async (action, esPath) => {
    const { config } = setup(action);
    expect(config.path).toBe(DATA_SET_STATE_ROUTE_PATHS[action]);

    const { request, response } = await callHandler(
      action,
      Promise.resolve({ acknowledged: true })
    );

    expect(request).toHaveBeenCalledWith({ method: 'POST', path: esPath });
    expect(response.ok).toHaveBeenCalled();
  });

  it('SHOULD return a bad request with the Elasticsearch error message on failure', async () => {
    const { response } = await callHandler('close', Promise.reject(new Error('dataset missing')));

    expect(response.badRequest).toHaveBeenCalledWith({ body: { message: 'dataset missing' } });
  });

  it.each(['logs,metrics', 'logs*', '*'])(
    'SHOULD reject %s, which would target more than one dataset',
    (id) => {
      const { config } = setup('close');
      const params = (config.validate as { params: ObjectType }).params;

      expect(() => params.validate({ id })).toThrow('must name a single dataset');
      expect(() => params.validate({ id: 'logs' })).not.toThrow();
    }
  );
});

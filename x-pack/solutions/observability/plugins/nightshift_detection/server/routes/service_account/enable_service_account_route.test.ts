/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { EngineHttpError } from '../../lib/errors/engine_http_error';
import type { DetectionSetupService } from '../../lib/service_account/setup_service';
import type { EngineRouteContext } from '../engine_route_context';
import { EnableServiceAccountRoute } from './enable_service_account_route';

const createRoute = (enable: jest.Mock) => {
  const retireAfterEnable = jest.fn(async () => {});
  const route = new EnableServiceAccountRoute(
    {
      response: httpServerMock.createResponseFactory(),
      availability: { isAvailable: async () => true },
      isSupportedSpace: async () => true,
      getSpaceId: () => 'space-a',
    } as unknown as EngineRouteContext,
    httpServerMock.createKibanaRequest({
      method: 'post',
      body: { serviceAccountId: 'kibana/nightshift_detection' },
    }),
    { enable } as unknown as DetectionSetupService,
    { retireAfterEnable }
  );
  return { route, retireAfterEnable };
};

describe('EnableServiceAccountRoute', () => {
  it('retires Discovery in the space once the space is set up', async () => {
    const { route, retireAfterEnable } = createRoute(
      jest.fn(async () => ({ spaceId: 'space-a', serviceAccountId: 'kibana/nightshift_detection' }))
    );

    await route.handle();

    expect(retireAfterEnable.mock.calls).toEqual([['space-a']]);
  });

  it('does not retire Discovery when the setup fails', async () => {
    const { route, retireAfterEnable } = createRoute(
      jest.fn(async () => {
        throw new EngineHttpError('The role does not exist', 400);
      })
    );

    await route.handle();

    expect(retireAfterEnable).not.toHaveBeenCalled();
  });
});

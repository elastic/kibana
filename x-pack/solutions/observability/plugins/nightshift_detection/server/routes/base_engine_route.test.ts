/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { RouteMethod } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import {
  createNightshiftSpaceGate,
  NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE,
} from '@kbn/nightshift-shared';
import { BaseEngineRoute } from './base_engine_route';
import type { EngineRouteContext } from './engine_route_context';

class TestRoute extends BaseEngineRoute {
  public readonly execute = jest.fn(async () => this.ctx.response.ok({ body: 'done' }));
}

const createRoute = ({
  method,
  spaceId,
  multiSpaceEnabled = false,
}: {
  method: RouteMethod;
  spaceId: string;
  multiSpaceEnabled?: boolean;
}) => {
  const response = httpServerMock.createResponseFactory();
  const spaceGate = createNightshiftSpaceGate();
  spaceGate.followMultiSpaceFlag(new BehaviorSubject(multiSpaceEnabled));
  const route = new TestRoute(
    {
      response,
      availability: { isAvailable: async () => true },
      getSpaceId: () => spaceId,
      isSupportedSpace: (id: string) => spaceGate.isSupportedSpace(id),
    } as unknown as EngineRouteContext,
    httpServerMock.createKibanaRequest({ method })
  );
  return { route, response };
};

describe('BaseEngineRoute', () => {
  it('refuses a write outside the default space', async () => {
    const { route, response } = createRoute({ method: 'post', spaceId: 'marketing' });

    await route.handle();

    expect(route.execute).not.toHaveBeenCalled();
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: { message: NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE },
    });
  });

  it('runs a write in the default space', async () => {
    const { route } = createRoute({ method: 'post', spaceId: 'default' });

    await route.handle();

    expect(route.execute).toHaveBeenCalledTimes(1);
  });

  it('runs a write in any space once the multi-space flag is on', async () => {
    const { route } = createRoute({
      method: 'post',
      spaceId: 'marketing',
      multiSpaceEnabled: true,
    });

    await route.handle();

    expect(route.execute).toHaveBeenCalledTimes(1);
  });

  it('leaves reads open in any space', async () => {
    const { route } = createRoute({ method: 'get', spaceId: 'marketing' });

    await route.handle();

    expect(route.execute).toHaveBeenCalledTimes(1);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, KibanaResponseFactory } from '@kbn/core/server';
import type { EntityStoreRequestHandlerContext } from '../../types';
import { entityTypeEnabledMiddleware } from './entity_type_enabled';

describe('entityTypeEnabledMiddleware', () => {
  const createCtx = (isEntityTypeEnabled: jest.Mock) =>
    ({
      entityStore: Promise.resolve({ isEntityTypeEnabled }),
    }) as unknown as EntityStoreRequestHandlerContext;

  const createRes = () =>
    ({
      notFound: jest.fn(({ body }) => ({ status: 404, payload: body })),
    }) as unknown as KibanaResponseFactory;

  const reqFor = (entityType: string) => ({ params: { entityType } }) as unknown as KibanaRequest;

  it('passes through when the type is enabled', async () => {
    const isEntityTypeEnabled = jest.fn().mockResolvedValue(true);
    const res = createRes();

    await expect(
      entityTypeEnabledMiddleware(createCtx(isEntityTypeEnabled), reqFor('ai_agent'), res)
    ).resolves.toBeUndefined();
    expect(isEntityTypeEnabled).toHaveBeenCalledWith('ai_agent');
    expect(res.notFound).not.toHaveBeenCalled();
  });

  it('returns 404 when the type is not enabled', async () => {
    const res = createRes();

    const result = await entityTypeEnabledMiddleware(
      createCtx(jest.fn().mockResolvedValue(false)),
      reqFor('ai_agent'),
      res
    );

    expect(result).toEqual({
      status: 404,
      payload: { message: 'Entity type ai_agent is not enabled' },
    });
  });

  it('leaves an unknown type to route validation', async () => {
    const isEntityTypeEnabled = jest.fn();

    await expect(
      entityTypeEnabledMiddleware(createCtx(isEntityTypeEnabled), reqFor('not_a_type'), createRes())
    ).resolves.toBeUndefined();
    expect(isEntityTypeEnabled).not.toHaveBeenCalled();
  });
});

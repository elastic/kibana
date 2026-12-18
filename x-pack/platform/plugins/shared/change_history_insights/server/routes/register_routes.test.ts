/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { httpServerMock, httpServiceMock } from '@kbn/core-http-server-mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { InsightsService } from '../services/insights_service';
import { registerRoutes } from './register_routes';

const OBJECT = '/internal/change_history_insights/providers/{providerId}/objects/{objectId}';
const OBJECT_PARAMS = { providerId: 'rules', objectId: 'rule-1' };

interface SafeParseSchema {
  safeParse: (value: unknown) => { success: boolean };
}

const setup = ({ spaces }: { spaces?: SpacesPluginStart } = {}) => {
  const insights = {
    getObjectInsights: jest.fn().mockResolvedValue({ versions: [] }),
  };
  const router = httpServiceMock.createRouter();
  registerRoutes({
    router,
    getServices: async () => ({ insights: insights as unknown as InsightsService, spaces }),
  });

  const getRoute = (path: string) => {
    const call = router.get.mock.calls.find(([config]) => config.path === path);
    if (!call) throw new Error(`Route ${path} is not registered`);
    const [config, handler] = call;
    return { config, handler };
  };

  const asCurrentUser = elasticsearchServiceMock.createElasticsearchClient();
  const savedObjectsClient = savedObjectsClientMock.create();
  const call = async (
    path: string,
    { params, query }: { params?: Record<string, string>; query?: Record<string, unknown> } = {}
  ) => {
    const request = httpServerMock.createKibanaRequest({ params, query });
    const res = httpServerMock.createResponseFactory();
    const ctx = {
      core: Promise.resolve({
        elasticsearch: { client: { asCurrentUser } },
        savedObjects: { client: savedObjectsClient },
      }),
    };
    await getRoute(path).handler(ctx as never, request, res);
    return { res, request };
  };

  const getSchemas = (path: string) =>
    (
      getRoute(path).config.validate as {
        request: { params: SafeParseSchema; query: SafeParseSchema };
      }
    ).request;

  return { insights, router, call, getSchemas, asCurrentUser, savedObjectsClient };
};

describe('registerRoutes', () => {
  it('registers only the object insights route, with delegated authorization', () => {
    const { router } = setup();

    expect(router.get.mock.calls.map(([config]) => config.path)).toEqual([OBJECT]);
    expect(router.get.mock.calls[0][0].security).toEqual({
      authz: { enabled: false, reason: expect.stringContaining('insights providers') },
    });
  });

  it('hands the service a request context scoped to the caller and space', async () => {
    const getSpaceId = jest.fn().mockReturnValue('team-a');
    const { insights, call, asCurrentUser, savedObjectsClient } = setup({
      spaces: { spacesService: { getSpaceId } } as unknown as SpacesPluginStart,
    });

    const { res, request } = await call(OBJECT, { params: OBJECT_PARAMS });

    expect(insights.getObjectInsights).toHaveBeenCalledWith(
      {
        request,
        spaceId: 'team-a',
        esClient: { asCurrentUser },
        savedObjectsClient,
      },
      expect.anything()
    );
    expect(getSpaceId).toHaveBeenCalledWith(request);
    expect(res.ok).toHaveBeenCalledWith({ body: { versions: [] } });
  });

  it('uses the default space without the spaces plugin', async () => {
    const { insights, call } = setup();

    await call(OBJECT, { params: OBJECT_PARAMS });

    expect(insights.getObjectInsights).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: 'default' }),
      expect.anything()
    );
  });

  it('passes path and query parameters to the service', async () => {
    const { insights, call } = setup();

    await call(OBJECT, { params: OBJECT_PARAMS, query: { limit: 3 } });

    expect(insights.getObjectInsights).toHaveBeenCalledWith(expect.anything(), {
      providerId: 'rules',
      objectId: 'rule-1',
      limit: 3,
    });
  });

  it.each([
    [Boom.notFound('Provider not found'), 404],
    [Boom.forbidden('Missing privileges'), 403],
    [Boom.badRequest('Bad object'), 400],
    [Boom.serverUnavailable('Not ready'), 503],
  ])('responds to %s with status %s', async (error, statusCode) => {
    const { insights, call } = setup();
    insights.getObjectInsights.mockRejectedValue(error);

    const { res } = await call(OBJECT, { params: OBJECT_PARAMS });

    expect(res.customError).toHaveBeenCalledWith({
      statusCode,
      body: { message: error.message },
    });
    expect(res.ok).not.toHaveBeenCalled();
  });

  it('lets unexpected errors and Boom 500s reach the router', async () => {
    const { insights, call } = setup();
    insights.getObjectInsights.mockRejectedValue(new Error('boom'));
    await expect(call(OBJECT, { params: OBJECT_PARAMS })).rejects.toThrow('boom');

    const internalBoom = Boom.internal('saved objects failed');
    insights.getObjectInsights.mockRejectedValue(internalBoom);
    await expect(call(OBJECT, { params: OBJECT_PARAMS })).rejects.toBe(internalBoom);
  });

  describe('validation', () => {
    it.each([
      [{ providerId: 'rules', objectId: 'rule-1' }, true],
      [{ providerId: '', objectId: 'rule-1' }, false],
      [{ providerId: 'x'.repeat(257), objectId: 'rule-1' }, false],
      [{ providerId: 'rules', objectId: 'rule-1', extra: 'x' }, false],
      [{ providerId: 'rules', objectId: '' }, false],
      [{ providerId: 'rules', objectId: 'x'.repeat(513) }, false],
    ])('object params %j valid=%s', (params, valid) => {
      expect(setup().getSchemas(OBJECT).params.safeParse(params).success).toBe(valid);
    });

    it.each([
      [{}, true],
      [{ limit: '25' }, true],
      [{ limit: '26' }, false],
      [{ limit: '0' }, false],
      [{ limit: 'ten' }, false],
    ])('object query %j valid=%s', (query, valid) => {
      expect(setup().getSchemas(OBJECT).query.safeParse(query).success).toBe(valid);
    });
  });
});

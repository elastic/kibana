/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { ChangeHistoryInsightsPlugin } from './plugin';
import type { ChangeHistoryInsightsStartDependencies, InsightsProvider } from './types';

const PROVIDER_ID = 'rules';

const createProvider = (): InsightsProvider & { authorize: jest.Mock } => ({
  id: PROVIDER_ID,
  label: 'Rules',
  metrics: [],
  changeHistoryScope: { module: 'alerting', dataset: 'rules', objectType: 'rule' },
  authorize: jest.fn().mockRejectedValue(Boom.notFound('Rule not found')),
  getMetrics: jest.fn().mockResolvedValue({}),
});

const setupPlugin = (deps: ChangeHistoryInsightsStartDependencies = {}) => {
  const plugin = new ChangeHistoryInsightsPlugin(coreMock.createPluginInitializerContext());
  const coreSetup = coreMock.createSetup({ pluginStartDeps: deps });
  const provider = createProvider();
  plugin.setup(coreSetup, {}).registerProvider(provider);
  const coreStart = coreMock.createStart();
  const start = plugin.start(coreStart, deps);
  return { coreSetup, coreStart, provider, start };
};

describe('ChangeHistoryInsightsPlugin', () => {
  describe('start().getObjectInsights', () => {
    it('authorizes the object with clients scoped to the request and its space', async () => {
      const getSpaceId = jest.fn().mockReturnValue('team-a');
      const { coreStart, provider, start } = setupPlugin({
        spaces: { spacesService: { getSpaceId } } as unknown as SpacesPluginStart,
      });
      const request = httpServerMock.createKibanaRequest();

      await expect(
        start.getObjectInsights(request, { providerId: PROVIDER_ID, objectId: 'rule-1' })
      ).rejects.toMatchObject({ output: { statusCode: 404 } });

      const asScoped = jest.mocked(coreStart.elasticsearch.client.asScoped);
      const { getScopedClient } = coreStart.savedObjects;
      expect(asScoped).toHaveBeenCalledWith(request);
      expect(getScopedClient).toHaveBeenCalledWith(request);
      expect(provider.authorize).toHaveBeenCalledWith(
        {
          request,
          spaceId: 'team-a',
          esClient: { asCurrentUser: asScoped.mock.results[0].value.asCurrentUser },
          savedObjectsClient: getScopedClient.mock.results[0].value,
        },
        'rule-1'
      );
      expect(getSpaceId).toHaveBeenCalledWith(request);
    });

    it('uses the default space without the spaces plugin', async () => {
      const { provider, start } = setupPlugin();

      await expect(
        start.getObjectInsights(httpServerMock.createKibanaRequest(), {
          providerId: PROVIDER_ID,
          objectId: 'rule-1',
        })
      ).rejects.toMatchObject({ output: { statusCode: 404 } });

      expect(provider.authorize).toHaveBeenCalledWith(
        expect.objectContaining({ spaceId: 'default' }),
        'rule-1'
      );
    });

    it('rejects an unknown provider with 404', async () => {
      const { start } = setupPlugin();

      await expect(
        start.getObjectInsights(httpServerMock.createKibanaRequest(), {
          providerId: 'unknown',
          objectId: 'rule-1',
        })
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });
  });

  it('serves the HTTP route with the providers registered during setup', async () => {
    const { coreSetup, provider } = setupPlugin();
    const router = coreSetup.http.createRouter.mock.results[0].value;
    const [, handler] = router.get.mock.calls[0];
    const request = httpServerMock.createKibanaRequest({
      params: { providerId: PROVIDER_ID, objectId: 'rule-1' },
    });
    const res = httpServerMock.createResponseFactory();
    const ctx = {
      core: Promise.resolve({
        elasticsearch: { client: { asCurrentUser: {} } },
        savedObjects: { client: {} },
      }),
    };

    await handler(ctx as never, request, res);

    expect(provider.authorize).toHaveBeenCalledWith(expect.objectContaining({ request }), 'rule-1');
    expect(res.customError).toHaveBeenCalledWith({
      statusCode: 404,
      body: { message: 'Rule not found' },
    });
  });
});

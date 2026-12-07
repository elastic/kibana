/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RequestHandlerContext } from '@kbn/core/server';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { registerLegacyVisualizationRoute } from './register_legacy_visualization_route';

describe('legacy visualization route', () => {
  const setup = ({ flagEnabled = true }: { flagEnabled?: boolean } = {}) => {
    const router = coreMock.createSetup().http.createRouter();
    const logger = loggingSystemMock.createLogger();
    registerLegacyVisualizationRoute(router.versioned, undefined, logger);
    const [, handler] = (router.versioned.get as jest.Mock).mock.results[0].value.addVersion.mock
      .calls[0];

    const coreContext = coreMock.createRequestHandlerContext();
    coreContext.featureFlags.getBooleanValue.mockResolvedValue(flagEnabled);
    const ctx = {
      resolve: jest.fn(async () => ({ core: coreContext })),
    } as unknown as RequestHandlerContext;

    const request = async (attributes: Record<string, unknown>) => {
      coreContext.savedObjects.client.get.mockResolvedValue({
        id: 'legacy-vis',
        type: 'visualization',
        attributes,
        references: [],
      });
      const res = httpServerMock.createResponseFactory();
      await handler(ctx, httpServerMock.createKibanaRequest({ params: { id: 'legacy-vis' } }), res);
      return res;
    };

    return { logger, request, getSavedObject: coreContext.savedObjects.client.get };
  };

  const vegaVisState = JSON.stringify({ type: 'vega', params: { spec: '{ mark: bar }' } });

  it('is not found when vega.legacyPanelReplacement is off', async () => {
    const { request, getSavedObject } = setup({ flagEnabled: false });

    const res = await request({ title: 'Legacy', visState: vegaVisState });

    expect(res.notFound).toHaveBeenCalled();
    expect(getSavedObject).not.toHaveBeenCalled();
  });

  it('logs a warning when the conversion drops the query', async () => {
    const { logger, request } = setup();

    const res = await request({
      title: 'Legacy',
      visState: vegaVisState,
      kibanaSavedObjectMeta: {
        searchSourceJSON: JSON.stringify({
          query: { language: 'lucene', query: { match_all: {} } },
          filter: [],
        }),
      },
    });

    expect(res.ok).toHaveBeenCalledWith({
      body: { title: 'Legacy', spec: { format: 'hjson', value: '{ mark: bar }' } },
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'Dropped a legacy Vega panel query stored as Elasticsearch DSL'
    );
  });
});

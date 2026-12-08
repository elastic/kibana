/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KnowledgeIndicatorVisualization } from '@kbn/significant-events-schema';
import { internalKIVisualizationsRoutes } from './route';

jest.mock('../../../utils/assert_significant_events_access', () => ({
  assertSignificantEventsAccess: jest.fn().mockResolvedValue(undefined),
}));

const persistRoute =
  internalKIVisualizationsRoutes['POST /internal/streams/{sourceId}/visualizations/_persist'];
type PersistParams = Parameters<typeof persistRoute.handler>[0];

const visualization: KnowledgeIndicatorVisualization = {
  id: 'v-1',
  title: 'Checkout errors over time',
  description: 'Error lines per bucket for checkout',
  esql: { query: 'FROM $.nightshift.sources.default.checkout | STATS errors = COUNT(*)' },
  chart_type: 'metric',
  y: ['errors'],
  features: [{ id: 'checkout' }],
};

const callPersist = (enabled: boolean) => {
  const replaceSourceVisualizations = jest.fn().mockResolvedValue({ applied: 1, skipped: 0 });
  const params = {
    params: { path: { sourceId: 'checkout' }, body: { visualizations: [visualization] } },
    request: { spaceId: 'default' },
    getScopedClients: jest.fn().mockResolvedValue({
      sourcesClient: {
        get: jest.fn().mockResolvedValue({ source: { id: 'checkout', enabled } }),
      },
      licensing: {},
      getKnowledgeIndicatorClient: jest.fn().mockResolvedValue({
        getDefaultExpiresAt: () => '2027-01-06T00:00:00.000Z',
        replaceSourceVisualizations,
      }),
    }),
    server: {},
    maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
  } as unknown as PersistParams;
  return { result: persistRoute.handler(params), replaceSourceVisualizations };
};

describe('listVisualizationsRoute', () => {
  const listRoute =
    internalKIVisualizationsRoutes['GET /internal/streams/{sourceId}/visualizations'];

  it("returns the source's visualizations after checking the caller can read the source", async () => {
    const assertReadable = jest.fn().mockRejectedValue(new Error('not readable'));
    const getVisualizationLinks = jest.fn();
    const params = {
      params: { path: { sourceId: 'checkout' } },
      request: { spaceId: 'default' },
      getScopedClients: jest.fn().mockResolvedValue({
        licensing: {},
        sourcesClient: { assertReadable },
        getKnowledgeIndicatorClient: jest.fn().mockResolvedValue({ getVisualizationLinks }),
      }),
      server: {},
    } as unknown as Parameters<typeof listRoute.handler>[0];

    await expect(listRoute.handler(params)).rejects.toThrow('not readable');
    expect(getVisualizationLinks).not.toHaveBeenCalled();

    assertReadable.mockResolvedValue(undefined);
    getVisualizationLinks.mockResolvedValue([{ source_id: 'checkout', visualization }]);
    await expect(listRoute.handler(params)).resolves.toEqual({
      visualizations: [visualization],
      total: 1,
    });
    expect(getVisualizationLinks).toHaveBeenCalledWith(['checkout']);
  });
});

describe('persistVisualizationsRoute', () => {
  it("replaces the source's visualizations, each expiring like other KIs", async () => {
    const { result, replaceSourceVisualizations } = callPersist(true);

    await expect(result).resolves.toEqual({ applied: 1, skipped: 0 });
    expect(replaceSourceVisualizations).toHaveBeenCalledWith('checkout', [
      { ...visualization, expires_at: '2027-01-06T00:00:00.000Z' },
    ]);
  });

  it('rejects a disabled source, so a stale run cannot add charts back', async () => {
    const { result, replaceSourceVisualizations } = callPersist(false);

    await expect(result).rejects.toMatchObject({ output: { statusCode: 409 } });
    expect(replaceSourceVisualizations).not.toHaveBeenCalled();
  });
});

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

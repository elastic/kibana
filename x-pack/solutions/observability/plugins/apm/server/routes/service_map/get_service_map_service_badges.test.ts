/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApmSloClient } from '../../lib/helpers/get_apm_slo_client';
import { getServiceMapServiceBadges } from './get_service_map_service_badges';

describe('getServiceMapServiceBadges', () => {
  const createSloClient = (getGroupedStats: ApmSloClient['getGroupedStats']): ApmSloClient => ({
    getSummaryIndices: jest.fn(),
    getGroupedStats,
    findSlos: jest.fn(),
    getSlo: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    getDefinition: jest.fn(),
    findDefinitions: jest.fn(),
  });

  const params = {
    serviceNames: ['service-a'],
    environment: 'ENVIRONMENT_ALL',
    start: 0,
    end: 1,
  };

  it('returns the SLO badges', async () => {
    const sloClient = createSloClient(
      jest.fn().mockResolvedValue({
        results: [
          {
            entity: 'service-a',
            summary: { violated: 1, degrading: 0, healthy: 2, noData: 0 },
          },
        ],
      })
    );

    await expect(getServiceMapServiceBadges({ ...params, sloClient })).resolves.toEqual({
      alerts: [],
      slos: [{ serviceName: 'service-a', sloStatus: 'violated', sloCount: 1 }],
    });
  });

  it('returns no SLO badges when the SLO client rejects', async () => {
    const sloClient = createSloClient(jest.fn().mockRejectedValue(new Error('forbidden')));

    await expect(getServiceMapServiceBadges({ ...params, sloClient })).resolves.toEqual({
      alerts: [],
      slos: [],
    });
  });
});

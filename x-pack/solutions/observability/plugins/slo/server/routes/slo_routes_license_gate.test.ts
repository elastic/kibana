/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { getSloRouteRepository } from './route';

const DIAGNOSIS_ENDPOINT = 'GET /internal/observability/slos/_diagnosis';

const createResources = () => {
  const licensing = licensingMock.createStart();
  licensing.getLicense.mockResolvedValue(
    licensingMock.createLicense({ license: { type: 'basic' } })
  );
  const getScopedClients = jest.fn().mockRejectedValue(new Error('license gate not enforced'));
  const ensureInstalled = jest.fn().mockRejectedValue(new Error('license gate not enforced'));

  return {
    getScopedClients,
    ensureInstalled,
    resources: {
      request: {},
      logger: { debug: jest.fn(), error: jest.fn() },
      context: {
        core: Promise.resolve({
          featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
        }),
      },
      plugins: { licensing: { start: jest.fn().mockResolvedValue(licensing) } },
      resourceInstallState: { ensureInstalled },
      getScopedClients,
    } as never,
  };
};

describe.each([false, true])('SLO routes license gate (isServerless: %s)', (isServerless) => {
  const repository = getSloRouteRepository({ isServerless });
  const gatedRoutes = Object.entries(repository).filter(
    ([endpoint]) => endpoint !== DIAGNOSIS_ENDPOINT
  );

  it.each(gatedRoutes)(
    '%s responds 403 without a platinum license before using any client',
    async (_endpoint, route) => {
      const { resources, getScopedClients, ensureInstalled } = createResources();

      await expect(route.handler(resources)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(getScopedClients).not.toHaveBeenCalled();
      expect(ensureInstalled).not.toHaveBeenCalled();
    }
  );

  it('does not gate the diagnosis route on the license', async () => {
    const { resources, getScopedClients } = createResources();

    await expect(repository[DIAGNOSIS_ENDPOINT].handler(resources)).rejects.toThrow(
      'license gate not enforced'
    );
    expect(getScopedClients).toHaveBeenCalledTimes(1);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { clearAutomationTeams } from '../lib/automations/clear_automation_teams';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { ownershipRoutes } from './ownership';
import { purgePrivileges } from './purge_knowledge';

jest.mock('../lib/automations/clear_automation_teams', () => ({
  clearAutomationTeams: jest.fn().mockResolvedValue(0),
}));

const preview = ownershipRoutes['GET /internal/nightshift/ownership/_purge/preview'];
const purge = ownershipRoutes['POST /internal/nightshift/ownership/_purge'];

const seed = () => {
  const ownership = setupOwnership();
  ownership.seed({
    teams: [
      { slug: 'a', name: 'A', services: [{ name: 'x' }, { name: 'y' }] },
      { slug: 'b', name: 'B', services: [{ name: 'y' }] },
    ],
    services: [{ name: 'z' }],
  } as never);
  return ownership;
};

const soClient = { find: jest.fn(), bulkUpdate: jest.fn() };
const getAutomationsSoClient = jest.fn().mockReturnValue(soClient);

const call = (route: { handler: unknown }, ownershipClient: unknown) =>
  (route.handler as (r: unknown) => Promise<unknown>)({
    request: { spaceId: 'default' },
    params: {},
    ownershipClient,
    getAutomationsSoClient,
    context: {
      core: Promise.resolve({
        savedObjects: { client: { getCurrentNamespace: () => 'default' } },
      }),
    },
  });

describe('ownership purge routes', () => {
  beforeEach(() => {
    jest.mocked(clearAutomationTeams).mockClear().mockResolvedValue(0);
    getAutomationsSoClient.mockClear().mockReturnValue(soClient);
  });

  it('need the same privileges as the knowledge purge', () => {
    for (const route of [preview, purge]) {
      expect(route.security.authz).toEqual({ requiredPrivileges: purgePrivileges });
    }
    expect(purgePrivileges).toEqual(
      expect.arrayContaining([
        NIGHTSHIFT_API_PRIVILEGES.configure,
        NIGHTSHIFT_API_PRIVILEGES.manage,
      ])
    );
  });

  it('previews counts without deleting', async () => {
    const { client, stored } = seed();

    expect(await call(preview, client)).toEqual({ teams: 2, services: 3 });
    expect(stored()).toBeDefined();
    expect(clearAutomationTeams).not.toHaveBeenCalled();
  });

  it('purges and returns the deleted counts, zero when there is nothing', async () => {
    const { client, stored } = seed();

    expect(await call(purge, client)).toEqual({ teams: 2, services: 3 });
    expect(stored()).toBeUndefined();
    expect(await call(purge, client)).toEqual({ teams: 0, services: 0 });
  });

  it('clears automation team assignments before deleting ownership', async () => {
    const { client, stored } = seed();
    const order: string[] = [];
    jest.mocked(clearAutomationTeams).mockImplementation(async () => {
      order.push('automations');
      expect(stored()).toBeDefined();
      return 2;
    });
    const originalPurge = client.purge.bind(client);
    client.purge = async (request: never) => {
      order.push('ownership');
      return originalPurge(request);
    };

    await call(purge, client);

    expect(getAutomationsSoClient).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: 'default' }),
      'default'
    );
    expect(clearAutomationTeams).toHaveBeenCalledWith(soClient);
    expect(order).toEqual(['automations', 'ownership']);
    expect(stored()).toBeUndefined();
  });
});

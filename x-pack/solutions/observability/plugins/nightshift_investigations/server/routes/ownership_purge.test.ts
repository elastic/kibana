/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { ownershipRoutes } from './ownership';
import { purgePrivileges } from './purge_knowledge';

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

const call = (route: { handler: unknown }, ownershipClient: unknown) =>
  (route.handler as (r: unknown) => Promise<unknown>)({
    request: { spaceId: 'default' },
    params: {},
    ownershipClient,
  });

describe('ownership purge routes', () => {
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
  });

  it('purges and returns the deleted counts, zero when there is nothing', async () => {
    const { client, stored } = seed();

    expect(await call(purge, client)).toEqual({ teams: 2, services: 3 });
    expect(stored()).toBeUndefined();
    expect(await call(purge, client)).toEqual({ teams: 0, services: 0 });
  });
});

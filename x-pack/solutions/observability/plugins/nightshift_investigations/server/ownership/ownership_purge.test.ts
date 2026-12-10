/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { createOwnershipClient } from './ownership_client';
import { createMemoryOwnershipStore } from './ownership_store';

const request = httpServerMock.createKibanaRequest();

/** An ownership client over one in-memory document, with the delete the purge needs. */
const setup = (stateCacheMs?: number) => {
  const store = createMemoryOwnershipStore();
  const client = createOwnershipClient({
    ...(stateCacheMs === undefined ? {} : { stateCacheMs }),
    getStore: () => store,
    getDeps: () =>
      ({
        security: { authc: { getCurrentUser: () => ({ username: 'ana', full_name: 'Ana' }) } },
      }) as never,
  });
  return { client, store, stored: () => store.peek() };
};

const seedTwoTeams = async (client: ReturnType<typeof setup>['client']) => {
  await client.upsertTeam(request, undefined, { name: 'Opex Team' });
  await client.upsertTeam(request, undefined, { name: 'Billing' });
  await client.setServiceOwner(request, 'checkout', 'opex-team');
  await client.setServiceOwner(request, 'payments', 'billing');
  await client.createService(request, { name: 'loose-service' });
};

describe('ownership purge', () => {
  it('counts teams and distinct services, then deletes the document', async () => {
    const { client, store, stored } = setup(0);
    await seedTwoTeams(client);

    expect(await client.countAll(request)).toEqual({ teams: 2, services: 3 });
    expect(store.calls.delete).toBe(0);

    expect(await client.purge(request)).toEqual({ teams: 2, services: 3 });
    expect(store.calls.delete).toBe(1);
    expect(stored()).toBeUndefined();
    expect(await client.listTeams(request)).toEqual([]);
  });

  it('is a success with zero counts when nothing is stored', async () => {
    const { client, store } = setup(0);

    expect(await client.purge(request)).toEqual({ teams: 0, services: 0 });
    expect(await client.countAll(request)).toEqual({ teams: 0, services: 0 });
    expect(store.calls.delete).toBe(0);
  });

  it('rethrows delete errors', async () => {
    const { client, store } = setup(0);
    await seedTwoTeams(client);
    store.failNextDelete(new Error('boom'));

    await expect(client.purge(request)).rejects.toThrow('boom');
  });

  it('clears the cached records so the lists are empty right after', async () => {
    const { client, store } = setup(60_000);
    await seedTwoTeams(client);
    expect(await client.listTeams(request)).toHaveLength(2);
    store.calls.read = 0;

    await client.purge(request);

    expect(await client.listTeams(request)).toEqual([]);
    expect(store.calls.read).toBeGreaterThan(0);
  });
});

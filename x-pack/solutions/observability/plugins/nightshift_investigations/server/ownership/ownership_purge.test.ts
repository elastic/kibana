/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { createOwnershipClient } from './ownership_client';
import type { NightshiftOwnershipAttributes } from '../saved_objects/ownership_saved_object';

const request = httpServerMock.createKibanaRequest();

/** A saved objects client over one in-memory object, with the delete the purge needs. */
const setup = (stateCacheMs?: number) => {
  let attributes: NightshiftOwnershipAttributes | undefined;
  let version = 0;
  const notFound = () =>
    SavedObjectsErrorHelpers.createGenericNotFoundError('nightshift-ownership', 'ownership');
  const so = {
    get: jest.fn(async () => {
      if (!attributes) throw notFound();
      return { attributes: structuredClone(attributes), version: String(version) };
    }),
    create: jest.fn(async (_t: string, next: NightshiftOwnershipAttributes) => {
      attributes = structuredClone(next);
      version += 1;
      return { attributes };
    }),
    update: jest.fn(async (_t: string, _id: string, next: NightshiftOwnershipAttributes) => {
      attributes = structuredClone(next);
      version += 1;
      return { attributes };
    }),
    delete: jest.fn(async () => {
      if (!attributes) throw notFound();
      attributes = undefined;
      return {};
    }),
  };
  const getScopedClient = jest.fn(() => ({ asScopedToNamespace: () => so }));
  const client = createOwnershipClient({
    ...(stateCacheMs === undefined ? {} : { stateCacheMs }),
    getDeps: () =>
      ({
        savedObjects: { getScopedClient },
        security: { authc: { getCurrentUser: () => ({ username: 'ana', full_name: 'Ana' }) } },
      }) as never,
  });
  return { client, so, getScopedClient, stored: () => attributes };
};

const seedTwoTeams = async (client: ReturnType<typeof setup>['client']) => {
  await client.upsertTeam(request, undefined, { name: 'Opex Team' });
  await client.upsertTeam(request, undefined, { name: 'Billing' });
  await client.setServiceOwner(request, 'checkout', 'opex-team');
  await client.setServiceOwner(request, 'payments', 'billing');
  await client.createService(request, { name: 'loose-service' });
};

describe('ownership purge', () => {
  it('counts teams and distinct services, then deletes the object', async () => {
    const { client, so, getScopedClient, stored } = setup(0);
    await seedTwoTeams(client);

    expect(await client.countAll(request)).toEqual({ teams: 2, services: 3 });
    expect(so.delete).not.toHaveBeenCalled();

    expect(await client.purge(request)).toEqual({ teams: 2, services: 3 });
    expect(so.delete).toHaveBeenCalledWith('nightshift-ownership', 'ownership', {
      refresh: 'wait_for',
    });
    expect(stored()).toBeUndefined();
    expect(await client.listTeams(request)).toEqual([]);
    // Same scoped client as reads and writes: the hidden type is included, for this space only.
    expect(getScopedClient).toHaveBeenCalledWith(
      request,
      expect.objectContaining({ includedHiddenTypes: ['nightshift-ownership'] })
    );
  });

  it('is a success with zero counts when nothing is stored', async () => {
    const { client, so } = setup(0);

    expect(await client.purge(request)).toEqual({ teams: 0, services: 0 });
    expect(await client.countAll(request)).toEqual({ teams: 0, services: 0 });
    expect(so.delete).not.toHaveBeenCalled();
  });

  it('treats an object deleted in the meantime as purged', async () => {
    const { client, so } = setup(0);
    await seedTwoTeams(client);
    so.delete.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createGenericNotFoundError('nightshift-ownership', 'ownership')
    );

    expect(await client.purge(request)).toEqual({ teams: 2, services: 3 });
  });

  it('rethrows other delete errors', async () => {
    const { client, so } = setup(0);
    await seedTwoTeams(client);
    so.delete.mockRejectedValueOnce(new Error('boom'));

    await expect(client.purge(request)).rejects.toThrow('boom');
  });

  it('clears the cached records so the lists are empty right after', async () => {
    const { client, so } = setup(60_000);
    await seedTwoTeams(client);
    expect(await client.listTeams(request)).toHaveLength(2);
    so.get.mockClear();

    await client.purge(request);

    expect(await client.listTeams(request)).toEqual([]);
    expect(so.get).toHaveBeenCalled();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { createOwnershipClient, OwnershipNotFoundError } from './ownership_client';
import type { Team } from '../../common/ownership';

const request = httpServerMock.createKibanaRequest();

/** A saved objects client that keeps one object in memory, like the real one would. */
const setup = () => {
  let teams: Team[] | undefined;
  let version = 0;
  const so = {
    get: jest.fn(async () => {
      if (!teams) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(
          'nightshift-ownership',
          'ownership'
        );
      }
      return { attributes: { teams }, version: String(version) };
    }),
    create: jest.fn(async (_type: string, attributes: { teams: Team[] }) => {
      teams = attributes.teams;
      version += 1;
      return { attributes };
    }),
    update: jest.fn(async (_type: string, _id: string, attributes: { teams: Team[] }) => {
      teams = attributes.teams;
      version += 1;
      return { attributes };
    }),
  };
  const client = createOwnershipClient({
    getDeps: () =>
      ({
        savedObjects: {
          getScopedClient: () => ({ asScopedToNamespace: () => so }),
        },
        security: { authc: { getCurrentUser: () => ({ username: 'ana', full_name: 'Ana' }) } },
      }) as never,
  });
  const seed = (initial: Team[]) => {
    teams = initial;
  };
  return { client, so, seed };
};

describe('ownership client', () => {
  it('reads the records once for calls that follow each other, and again after a write', async () => {
    const { client, so } = setup();
    await client.upsertTeam(request, undefined, { name: 'Opex Team' });
    so.get.mockClear();

    await Promise.all([client.listTeams(request), client.listServices(request)]);
    await client.listTeams(request);
    expect(so.get).toHaveBeenCalledTimes(1);

    await client.upsertTeam(request, 'opex-team', { email: 'opex@example.com' });
    so.get.mockClear();
    const [team] = await client.listTeams(request);
    expect(team.email).toBe('opex@example.com');
    expect(so.get).toHaveBeenCalledTimes(1);
  });

  it('creates a team with a slug and a history entry', async () => {
    const { client } = setup();

    const team = await client.upsertTeam(request, undefined, { name: 'Opex Team' });

    expect(team).toMatchObject({ slug: 'opex-team', name: 'Opex Team', status: 'accepted' });
    expect(team.history[0]).toMatchObject({ by: 'Ana', change: 'created the team' });
  });

  it('a confirmed owner replaces the other owners of a service', async () => {
    const { client } = setup();
    await client.upsertTeam(request, undefined, { name: 'Opex' });
    await client.upsertTeam(request, undefined, { name: 'Platform' });
    await client.setServiceOwner(request, 'autoops', 'opex', { status: 'suggested' });

    await client.setServiceOwner(request, 'autoops', 'platform');

    const { owners } = await client.ownersOf(request, 'AutoOps');
    expect(owners).toEqual([
      expect.objectContaining({ team: 'platform', status: 'accepted', source: 'person' }),
    ]);
    expect((await client.getTeam(request, 'opex')).history[0].change).toContain(
      'moved to Platform'
    );
  });

  it('a suggested owner sits next to the existing one instead of replacing it', async () => {
    const { client } = setup();
    await client.upsertTeam(request, undefined, { name: 'Opex' });
    await client.upsertTeam(request, undefined, { name: 'Platform' });
    await client.setServiceOwner(request, 'autoops', 'opex');

    await client.setServiceOwner(request, 'autoops', 'platform', { status: 'suggested' });

    const { owners } = await client.ownersOf(request, 'autoops');
    expect(owners.map(({ team, status }) => [team, status])).toEqual([
      ['opex', 'accepted'],
      ['platform', 'suggested'],
    ]);
  });

  it('confirming a suggestion settles the service and drops the other suggestions', async () => {
    const { client } = setup();
    await client.upsertTeam(request, undefined, { name: 'Opex' });
    await client.upsertTeam(request, undefined, { name: 'Platform' });
    await client.setServiceOwner(request, 'autoops', 'opex', { status: 'suggested' });
    await client.setServiceOwner(request, 'autoops', 'platform', { status: 'suggested' });

    await client.confirmService(request, 'opex', 'autoops');

    expect((await client.ownersOf(request, 'autoops')).owners).toEqual([
      expect.objectContaining({ team: 'opex', status: 'accepted' }),
    ]);
  });

  it('import adds teams and services but never moves a service or changes a confirmed team', async () => {
    const { client } = setup();
    await client.upsertTeam(request, undefined, { name: 'Opex', status: 'accepted' });
    await client.setServiceOwner(request, 'autoops', 'opex');

    const result = await client.importTeams(request, [
      { name: 'Opex', status: 'suggested', services: ['autoops', 'analyzer'] },
      { name: 'Platform', status: 'suggested', services: ['autoops', 'billing'] },
    ]);

    expect(result).toEqual({ teams: 1, services: 2 });
    expect((await client.getTeam(request, 'opex')).status).toBe('accepted');
    expect((await client.ownersOf(request, 'autoops')).owners).toHaveLength(1);
    expect((await client.getTeam(request, 'platform')).services.map((s) => s.name)).toEqual([
      'billing',
    ]);
  });

  it('import tells an existing team the other names it goes by, without touching its status', async () => {
    const { client } = setup();
    await client.upsertTeam(request, undefined, {
      name: 'Opex',
      status: 'accepted',
      aliases: ['PagerDuty: Opex'],
    });

    await client.importTeams(request, [
      { name: 'Opex', status: 'suggested', aliases: ['Rootly: Opex', 'PagerDuty: Opex'] },
    ]);
    await client.importTeams(request, [{ name: 'Opex', aliases: ['Rootly: Opex'] }]);

    const team = await client.getTeam(request, 'opex');
    expect(team.status).toBe('accepted');
    expect(team.aliases).toEqual(['PagerDuty: Opex', 'Rootly: Opex']);
    expect(team.history.filter((entry) => entry.change.startsWith('added names'))).toHaveLength(1);
  });

  it('removing a service records it, and an unknown team is a not-found error', async () => {
    const { client } = setup();
    await client.upsertTeam(request, undefined, { name: 'Opex' });
    await client.setServiceOwner(request, 'autoops', 'opex');

    const team = await client.removeService(request, 'opex', 'AUTOOPS');

    expect(team.services).toEqual([]);
    expect(team.history[0].change).toBe('removed AUTOOPS');
    await expect(client.getTeam(request, 'nope')).rejects.toBeInstanceOf(OwnershipNotFoundError);
  });

  it('stores where a teams investigations are sent and clears it when emptied', async () => {
    const { client } = setup();
    await client.upsertTeam(request, undefined, { name: 'Opex' });

    const set = await client.upsertTeam(request, 'opex', {
      destinations: { slack_channel: ' #opex-oncall ', pagerduty_routing_key: 'abc' },
    });
    expect(set.destinations).toEqual({
      slack_channel: '#opex-oncall',
      pagerduty_routing_key: 'abc',
    });
    expect(set.history[0].change).toContain('where its investigations are sent');

    const cleared = await client.upsertTeam(request, 'opex', {
      destinations: { slack_channel: '', pagerduty_routing_key: '' },
    });
    expect(cleared.destinations).toBeUndefined();
  });

  it('splits comma-separated services, lower-cases them and drops duplicates', async () => {
    const { client } = setup();
    await client.upsertTeam(request, undefined, { name: 'Opex' });

    await client.setServiceOwner(request, 'Payment, Email,, payment', 'opex');
    await client.importTeams(request, [{ name: 'Opex', services: ['cart, Email'] }]);

    expect((await client.getTeam(request, 'opex')).services.map((s) => s.name)).toEqual([
      'cart',
      'email',
      'payment',
    ]);
    expect((await client.ownersOf(request, 'payment, email')).owners).toHaveLength(2);
  });

  it('reads an old record holding "payment, email" as separate services', async () => {
    const { client, seed } = setup();
    seed([
      {
        slug: 'opex',
        name: 'Opex',
        status: 'accepted',
        aliases: [],
        history: [],
        services: [{ name: 'payment, email', status: 'accepted' }],
      },
    ]);

    expect((await client.getTeam(request, 'opex')).services.map((s) => s.name)).toEqual([
      'payment',
      'email',
    ]);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setupOwnership } from './ownership_test_utils';

const request = { spaceId: 'default' } as never;

describe('confirming a suggested owner', () => {
  const seed = async () => {
    const { client } = setupOwnership();
    await client.observeMany(request, [
      {
        entity: 'service',
        name: 'shipping',
        field: 'owner',
        value: 'ai-sre-fulfillment',
        source: 'GitHub',
        evidence_source: 'github',
      },
    ]);
    await client.observeMany(request, [
      {
        entity: 'service',
        name: 'shipping',
        field: 'owner',
        value: 'Fulfillment',
        source: 'GitHub',
        aliases: ['ai-sre-fulfillment'],
      },
    ]);
    return client;
  };

  it('confirms the team and the service by slug, and it stays confirmed', async () => {
    const client = await seed();
    await client.setServiceOwner(request, 'shipping', 'ai-sre-fulfillment', {
      status: 'accepted',
    });
    const service = await client.getService(request, 'shipping');
    expect(service.owner).toMatchObject({ team: 'ai-sre-fulfillment', status: 'accepted' });
    const [team] = await client.listTeams(request);
    expect(team.status).toBe('accepted');
  });

  it('finds the team by its display name or alias when the page sends that', async () => {
    const client = await seed();
    await client.setServiceOwner(request, 'shipping', 'Fulfillment', { status: 'accepted' });
    expect((await client.getService(request, 'shipping')).owner).toMatchObject({
      team: 'ai-sre-fulfillment',
      status: 'accepted',
    });
  });

  it('still says when there is no such team', async () => {
    const client = await seed();
    await expect(
      client.setServiceOwner(request, 'shipping', 'Nobody', { status: 'accepted' })
    ).rejects.toThrow('No team "Nobody"');
  });
});

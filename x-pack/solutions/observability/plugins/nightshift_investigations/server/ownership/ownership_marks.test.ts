/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setupOwnership } from './ownership_test_utils';

const request = { spaceId: 'default' } as never;

describe('created and accepted marks', () => {
  it('a team made by a person is created and accepted by them, in the UI', async () => {
    const { client } = setupOwnership();
    const team = await client.upsertTeam(request, undefined, { name: 'Checkout' });
    expect(team.created).toMatchObject({ by: expect.any(String), via: expect.any(String) });
    expect(team.accepted).toMatchObject({ by: team.created?.by, via: team.created?.via });
  });

  it('an observation creates a suggestion with the source and no accepted mark; accepting adds it', async () => {
    const { client } = setupOwnership();
    await client.observe(request, { entity: 'service', name: 'ghost', source: 'PagerDuty' });
    const [before] = await client.listServices(request);
    expect(before.created).toMatchObject({ source: 'PagerDuty' });
    expect(before.accepted).toBeUndefined();

    await client.acceptService(request, 'ghost');
    const after = await client.getService(request, 'ghost');
    expect(after.accepted).toMatchObject({ by: expect.any(String) });
    expect(after.created).toEqual(before.created);
  });

  it('a service created by a write is created and accepted', async () => {
    const { client } = setupOwnership();
    const service = await client.createService(request, { name: 'cart' });
    expect(service.created).toBeDefined();
    expect(service.accepted).toBeDefined();
  });
});

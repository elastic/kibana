/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setupOwnership } from './ownership_test_utils';

const request = { spaceId: 'default' } as never;

describe('importers record observations through the observe code', () => {
  afterEach(() => jest.useRealTimers());

  it('an imported service owner is an observation with the source, time and evidence text', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T10:00:00Z'));
    const { client } = setupOwnership();
    await client.importTeams(request, [
      {
        name: 'Checkout',
        services: ['cart'],
        source: 'PagerDuty',
        evidence: 'PagerDuty team: Checkout https://pd.example/teams/1',
      },
    ]);
    const service = await client.getService(request, 'cart');
    expect(service.meta?.owner?.observation).toEqual({
      value: 'Checkout',
      source: 'PagerDuty',
      seen_at: '2026-12-01T10:00:00.000Z',
      evidence: 'PagerDuty team: Checkout https://pd.example/teams/1',
    });
  });

  it('seeing the same owner again refreshes seen_at', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T10:00:00Z'));
    const { client } = setupOwnership();
    const teams = [{ name: 'Checkout', services: ['cart'], source: 'Rootly', evidence: 'e' }];
    await client.importTeams(request, teams);
    jest.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    await client.importTeams(request, teams);
    const service = await client.getService(request, 'cart');
    expect(service.meta?.owner?.observation?.seen_at).toBe('2026-12-05T10:00:00.000Z');
  });

  it('a different owner from the same source suggests a move beside the accepted one', async () => {
    const { client } = setupOwnership();
    await client.createService(request, { name: 'cart', team: undefined });
    await client.upsertTeam(request, undefined, { name: 'Checkout' });
    await client.setServiceOwner(request, 'cart', 'checkout');
    await client.importTeams(request, [
      { name: 'Payments', services: ['cart'], source: 'PagerDuty', evidence: 'e' },
    ]);
    const service = await client.getService(request, 'cart');
    expect(service.suggestions).toEqual([
      expect.objectContaining({ field: 'owner', value: 'Payments', source: 'PagerDuty' }),
    ]);
  });

  it('contact fields it knows are observed: same value agrees, a different one is a suggestion', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Checkout', slack_channel: '#a' });
    await client.importTeams(request, [
      { name: 'Checkout', slack_channel: '#a', source: 'Rootly', evidence: 'Rootly team' },
    ]);
    let team = await client.getTeam(request, 'checkout');
    expect(team.meta?.slack_channel?.observation).toMatchObject({ value: '#a', source: 'Rootly' });
    expect(team.suggestions).toBeUndefined();

    await client.importTeams(request, [
      { name: 'Checkout', slack_channel: '#b', source: 'Rootly', evidence: 'Rootly team' },
    ]);
    team = await client.getTeam(request, 'checkout');
    expect(team.suggestions).toEqual([
      expect.objectContaining({ field: 'slack_channel', value: '#b', source: 'Rootly' }),
    ]);
  });
});

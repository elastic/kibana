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
      // An import reads its own system, so that is where the evidence came from.
      evidence_source: 'pagerduty',
      seen_at: '2026-12-01T10:00:00.000Z',
      evidence: 'PagerDuty team: Checkout https://pd.example/teams/1',
      summary: 'PagerDuty team: Checkout',
      url: 'https://pd.example/teams/1',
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

describe('importers record the name a team has in each source', () => {
  afterEach(() => jest.useRealTimers());
  const pagerduty = {
    name: 'CP Hosted Infra',
    source: 'PagerDuty',
    evidence: 'PagerDuty team: CP Hosted Infra https://elastic.pagerduty.com/teams/PABC',
  };

  it('an existing team gets a name observation with time and the evidence link', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T10:00:00Z'));
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'CP Hosted Infra' });
    await client.importTeams(request, [pagerduty]);
    const team = await client.getTeam(request, 'cp-hosted-infra');
    expect(team.meta?.name?.observation).toEqual({
      value: 'CP Hosted Infra',
      source: 'PagerDuty',
      evidence_source: 'pagerduty',
      seen_at: '2026-12-01T10:00:00.000Z',
      evidence: 'PagerDuty team: CP Hosted Infra https://elastic.pagerduty.com/teams/PABC',
      url: 'https://elastic.pagerduty.com/teams/PABC',
    });
    expect(team.created).toMatchObject({ via: 'ui' });
    expect(team.suggestions).toBeUndefined();
  });

  it('a team without a created mark does not get one', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'CP Hosted Infra' });
    const before = (await client.getTeam(request, 'cp-hosted-infra')).created;
    await client.importTeams(request, [pagerduty]);
    expect((await client.getTeam(request, 'cp-hosted-infra')).created).toEqual(before);
  });

  it('running twice refreshes seen_at and never suggests the name', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T10:00:00Z'));
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'CP Hosted Infra' });
    const rootly = { ...pagerduty, source: 'Rootly', name: 'CP Hosted Infra' };
    await client.importTeams(request, [{ ...rootly }]);
    jest.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    await client.importTeams(request, [{ ...rootly }]);
    const team = await client.getTeam(request, 'cp-hosted-infra');
    expect(team.meta?.name?.observation?.seen_at).toBe('2026-12-05T10:00:00.000Z');
    expect(team.suggestions).toBeUndefined();
  });

  it('a new team gets the observation too, and http links are dropped', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T10:00:00Z'));
    const { client } = setupOwnership();
    await client.importTeams(request, [
      {
        ...pagerduty,
        evidence: 'PagerDuty team: X http://insecure.example/t https://ok.example/t',
      },
    ]);
    const team = await client.getTeam(request, 'cp-hosted-infra');
    expect(team.meta?.name?.observation).toMatchObject({
      seen_at: '2026-12-01T10:00:00.000Z',
      evidence: 'PagerDuty team: X https://ok.example/t',
    });
    expect(team.suggestions).toBeUndefined();
  });
});

describe('a team seen under a slug and then under its display name', () => {
  it('is renamed while it is a suggestion, and keeps the slug as an alias', async () => {
    const { client } = setupOwnership();
    await client.observeMany(request, [
      {
        entity: 'service',
        name: 'shipping',
        field: 'owner',
        value: 'ai-sre-fulfillment',
        source: 'GitHub',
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
        url: 'https://github.com/elastic/ai-sre-astroshop-shipping/blob/main/OWNERS.yaml',
      },
    ]);
    const teams = await client.listTeams(request);
    expect(teams).toHaveLength(1);
    expect(teams[0]).toMatchObject({ name: 'Fulfillment', slug: 'ai-sre-fulfillment' });
    expect(teams[0].services[0].meta?.owner?.observation?.url).toContain('OWNERS.yaml');
    // Seen again by the display name, it is still the one team.
    await client.observeMany(request, [
      { entity: 'service', name: 'cart', field: 'owner', value: 'Fulfillment', source: 'GitHub' },
    ]);
    expect(await client.listTeams(request)).toHaveLength(1);
  });
});

describe('observations keep every source', () => {
  it('a PagerDuty import does not wipe the Rootly evidence for the same team name', async () => {
    const { client } = setupOwnership();
    await client.importTeams(request, [
      {
        name: 'Opex Team',
        source: 'Rootly',
        evidence: 'Rootly team: Opex Team https://rootly.example/teams/opex',
        url: 'https://rootly.example/teams/opex',
      },
    ]);
    await client.importTeams(request, [
      {
        name: 'Opex Team',
        source: 'PagerDuty',
        evidence: 'PagerDuty team: Opex Team https://pd.example/teams/opex',
        url: 'https://pd.example/teams/opex',
      },
    ]);
    const team = await client.getTeam(request, 'opex-team');
    const urls = (team.meta?.name?.by_source ?? []).map(({ url }) => url).sort();
    expect(urls).toEqual(['https://pd.example/teams/opex', 'https://rootly.example/teams/opex']);
    expect(team.meta?.name?.observation?.source).toBe('PagerDuty');
  });

  it('a team named by an owner report keeps the file the owner was read in', async () => {
    const { client } = setupOwnership();
    await client.observe(request, {
      entity: 'service',
      name: 'agentless-controller',
      field: 'owner',
      value: 'managed-inputs',
      source: 'GitHub',
      evidence: 'catalog-info.yaml in elastic/agentless-controller',
      evidence_source: 'github',
      url: 'https://github.com/elastic/agentless-controller/blob/HEAD/catalog-info.yaml',
    });
    const team = await client.getTeam(request, 'managed-inputs');
    expect(team.meta?.name?.observation).toMatchObject({
      source: 'GitHub',
      evidence_source: 'github',
      url: 'https://github.com/elastic/agentless-controller/blob/HEAD/catalog-info.yaml',
    });
  });

  it('a service owner links to the service page when the source gave one', async () => {
    const { client } = setupOwnership();
    await client.importTeams(request, [
      {
        name: 'Checkout',
        services: ['cart', 'pay'],
        source: 'PagerDuty',
        evidence: 'PagerDuty team: Checkout https://pd.example/teams/1',
        url: 'https://pd.example/teams/1',
        service_links: {
          cart: {
            url: 'https://pd.example/service-directory/CART',
            evidence:
              'PagerDuty service: cart, team Checkout https://pd.example/service-directory/CART',
          },
        },
      },
    ]);
    const cart = await client.getService(request, 'cart');
    const pay = await client.getService(request, 'pay');
    expect(cart.meta?.owner?.observation?.url).toBe('https://pd.example/service-directory/CART');
    expect(pay.meta?.owner?.observation?.url).toBe('https://pd.example/teams/1');
  });
});

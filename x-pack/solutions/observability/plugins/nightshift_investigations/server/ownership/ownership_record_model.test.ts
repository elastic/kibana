/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { Team } from '../../common/ownership';
import { API_KEY_USER, setupOwnership } from './ownership_test_utils';
import { resolveTeam, suggestTeams } from './resolve_team';

const request = httpServerMock.createKibanaRequest();

const team = (partial: Partial<Team> & Pick<Team, 'slug' | 'name'>): Team => ({
  status: 'accepted',
  aliases: [],
  services: [],
  history: [],
  ...partial,
});

describe('the record model', () => {
  it('reads old confirmed records as accepted without writing anything', async () => {
    const { client, seed, so } = setupOwnership();
    seed({
      teams: [
        team({
          slug: 'opex',
          name: 'Opex',
          status: 'confirmed',
          services: [
            { name: 'autoops', status: 'confirmed' },
            { name: 'billing', status: 'suggested' },
          ],
        }),
      ],
    });

    const opex = await client.getTeam(request, 'opex');

    expect(opex.status).toBe('accepted');
    expect(opex.services.map(({ name, status }) => [name, status])).toEqual([
      ['autoops', 'accepted'],
      ['billing', 'suggested'],
    ]);
    expect(so.update).not.toHaveBeenCalled();
    expect(so.create).not.toHaveBeenCalled();
  });

  it('stores the new contact fields and the kind and telemetry names of a service', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, {
      name: 'Checkout',
      slack_channel: '#checkout-oncall',
      email: 'checkout@example.com',
      pagerduty: 'Checkout Primary',
      fallback_team: 'commerce',
    });
    await client.createService(request, {
      name: 'checkout-api',
      team: 'checkout',
      kind: 'service',
      telemetry_names: ['checkout-api', 'checkout'],
    });

    expect(await client.getTeam(request, 'checkout')).toMatchObject({
      slack_channel: '#checkout-oncall',
      email: 'checkout@example.com',
      pagerduty: 'Checkout Primary',
      fallback_team: 'commerce',
    });
    expect(await client.getService(request, 'checkout-api')).toMatchObject({
      kind: 'service',
      telemetry_names: ['checkout-api', 'checkout'],
      owner: { team: 'checkout', status: 'accepted' },
    });
  });

  it('keeps only the latest observation of a field, with its evidence', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Checkout' });
    for (const [value, evidence] of [
      ['#c1', 'first'],
      ['#c2', 'second'],
    ]) {
      await client.observe(request, {
        entity: 'team',
        name: 'Checkout',
        field: 'slack_channel',
        value,
        source: 'agent',
        evidence,
      });
    }

    const checkout = await client.getTeam(request, 'checkout');

    expect(checkout.meta?.slack_channel?.observation).toMatchObject({
      value: '#c2',
      source: 'agent',
      evidence: 'second',
    });
    expect(checkout.meta?.slack_channel?.observation?.seen_at).toBeDefined();
  });
});

describe('suggested records are never owners', () => {
  it('resolveTeam ignores a suggested team and a suggested claim on an accepted team', () => {
    const teams = [
      team({
        slug: 'es',
        name: 'Elasticsearch',
        status: 'suggested',
        services: [{ name: 'api', status: 'accepted' }],
      }),
      team({ slug: 'ops', name: 'Ops', services: [{ name: 'api', status: 'suggested' }] }),
    ];

    expect(resolveTeam({ services: ['api'], teams })).toMatchObject({
      status: 'suggested',
      team: 'es',
    });
    expect(suggestTeams({ services: ['api'], teams })).toEqual(['es', 'ops']);
    expect(
      resolveTeam({
        services: ['api'],
        teams: [
          ...teams,
          team({ slug: 'real', name: 'Real', services: [{ name: 'api', status: 'accepted' }] }),
        ],
      })
    ).toMatchObject({ team: 'real', status: 'confirmed' });
  });

  it('ignores dismissed records', () => {
    const teams = [
      team({
        slug: 'a',
        name: 'A',
        status: 'dismissed',
        services: [{ name: 'api', status: 'accepted' }],
      }),
      team({ slug: 'c', name: 'C', services: [{ name: 'api', status: 'dismissed' }] }),
    ];

    expect(resolveTeam({ services: ['api'], teams })).toBeUndefined();
    expect(suggestTeams({ services: ['api'], teams })).toEqual([]);
  });
});

describe('provenance', () => {
  it('records the person and the UI on a write, per field', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Checkout' });

    const updated = await client.upsertTeam(request, 'checkout', { slack_channel: '#a' });

    expect(updated.meta?.slack_channel?.last_set).toMatchObject({ by: 'Ana', via: 'ui' });
    expect(updated.history[0]).toMatchObject({ by: 'Ana', change: 'changed slack channel' });
  });

  it('records the key name and "api" when an API key writes', async () => {
    const { client, actAs } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Checkout', slack_channel: '#a' });
    actAs(API_KEY_USER);

    const updated = await client.upsertTeam(request, 'checkout', { slack_channel: '#b' });

    expect(updated.meta?.slack_channel?.last_set).toMatchObject({ by: 'gitops-sync', via: 'api' });
    expect(updated.slack_channel).toBe('#b');
    expect(updated.status).toBe('accepted');
  });

  it('a write by a person is accepted straight away', async () => {
    const { client } = setupOwnership();

    expect((await client.upsertTeam(request, undefined, { name: 'Checkout' })).status).toBe(
      'accepted'
    );
  });
});

describe('moving a service', () => {
  it('an accepted owner replaces the previous one, with no typed confirmation', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Opex' });
    await client.upsertTeam(request, undefined, { name: 'Platform' });
    await client.setServiceOwner(request, 'autoops', 'opex');

    await client.setServiceOwner(request, 'autoops', 'platform');

    expect((await client.ownersOf(request, 'autoops')).owners.map((o) => o.team)).toEqual([
      'platform',
    ]);
  });

  it('accepting a suggested owner settles the service on that team', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Opex' });
    await client.upsertTeam(request, undefined, { name: 'Platform' });
    await client.setServiceOwner(request, 'autoops', 'opex');
    await client.setServiceOwner(request, 'autoops', 'platform', { status: 'suggested' });

    await client.confirmService(request, 'platform', 'autoops');

    expect((await client.ownersOf(request, 'autoops')).owners).toEqual([
      expect.objectContaining({ team: 'platform', status: 'accepted' }),
    ]);
  });
});

describe('imports write observations', () => {
  it('an import from a source observes the owner of each service and a second import refreshes it', async () => {
    const { client } = setupOwnership();

    await client.importTeams(request, [
      { name: 'Checkout', source: 'PagerDuty', status: 'suggested', services: ['checkout-api'] },
    ]);
    const first = await client.getService(request, 'checkout-api');
    await client.importTeams(request, [
      { name: 'Checkout', source: 'PagerDuty', status: 'suggested', services: ['checkout-api'] },
    ]);

    expect(first).toMatchObject({ owner: { team: 'checkout', status: 'suggested' } });
    const second = await client.getService(request, 'checkout-api');
    expect(second.meta?.owner?.observation).toMatchObject({
      value: 'Checkout',
      source: 'PagerDuty',
    });
    expect(second.status).toBe('suggested');
  });

  it('an import never creates an accepted team, even when it asks for one', async () => {
    const { client } = setupOwnership();

    await client.importTeams(request, [
      { name: 'Checkout', source: 'GitHub', status: 'accepted', services: ['checkout-api'] },
    ]);

    expect((await client.getTeam(request, 'checkout')).status).toBe('suggested');
    expect((await client.getService(request, 'checkout-api')).owner?.status).toBe('suggested');
  });

  it('an import that names another owner for an accepted service suggests it, never moves it', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Opex' });
    await client.setServiceOwner(request, 'autoops', 'opex');

    await client.importTeams(request, [
      { name: 'Platform', source: 'Rootly', status: 'suggested', services: ['autoops'] },
    ]);

    const service = await client.getService(request, 'autoops');
    expect(service.owner).toMatchObject({ team: 'opex', status: 'accepted' });
    expect(service.suggestions).toEqual([
      expect.objectContaining({ field: 'owner', value: 'Platform', source: 'Rootly' }),
    ]);
  });
});

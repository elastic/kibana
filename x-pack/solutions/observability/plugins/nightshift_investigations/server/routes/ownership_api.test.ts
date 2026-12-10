/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isBoom } from '@hapi/boom';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { API_KEY_USER, setupOwnership } from '../ownership/ownership_test_utils';
import { ownershipApiRoutes } from './ownership_api';
import { ownershipRoutes } from './ownership';

type Endpoint = keyof typeof ownershipApiRoutes;

const setup = () => {
  const ownership = setupOwnership();
  const reapplyOwnership = jest.fn().mockResolvedValue({});
  const request = { spaceId: 'default' };
  const call = (endpoint: Endpoint, params: Record<string, unknown> = {}) =>
    (ownershipApiRoutes[endpoint] as { handler: (r: unknown) => Promise<unknown> }).handler({
      request,
      params,
      ownershipClient: ownership.client,
      getSeenServices: async () => [],
      isWikiEnabled: () => false,
      reapplyOwnership,
    });
  const statusOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return 200;
    } catch (error) {
      return isBoom(error) ? error.output.statusCode : 500;
    }
  };
  return { ...ownership, call, statusOf, reapplyOwnership };
};

describe('privileges', () => {
  const requiredOf = (endpoint: Endpoint) => {
    const { authz } = ownershipApiRoutes[endpoint].security;
    return 'requiredPrivileges' in authz ? authz.requiredPrivileges : undefined;
  };

  it('needs Nightshift all (manage) for every write other than observations', () => {
    const writes = (Object.keys(ownershipApiRoutes) as Endpoint[]).filter(
      (endpoint) =>
        !endpoint.startsWith('GET ') && endpoint !== 'POST /internal/ownership/observations'
    );

    expect(writes.length).toBeGreaterThanOrEqual(8);
    for (const endpoint of writes) {
      expect(requiredOf(endpoint)).toEqual([NIGHTSHIFT_API_PRIVILEGES.manage]);
    }
    expect(requiredOf('POST /internal/ownership/teams/{id}/_accept')).toEqual([
      NIGHTSHIFT_API_PRIVILEGES.manage,
    ]);
  });

  it('needs read for lists and for observations, with no privilege of its own', () => {
    expect(requiredOf('GET /internal/ownership/teams')).toEqual([NIGHTSHIFT_API_PRIVILEGES.read]);
    expect(requiredOf('GET /internal/ownership/services')).toEqual([
      NIGHTSHIFT_API_PRIVILEGES.read,
    ]);
    expect(requiredOf('POST /internal/ownership/observations')).toEqual([
      NIGHTSHIFT_API_PRIVILEGES.read,
    ]);
  });
});

describe('teams and services routes', () => {
  it('creates an accepted team, lists it, filters by status and patches it', async () => {
    const { call } = setup();

    await call('POST /internal/ownership/teams', { body: { name: 'Checkout' } });
    await call('POST /internal/ownership/teams', { body: { name: 'Maybe', status: 'suggested' } });
    await call('PATCH /internal/ownership/teams/{id}', {
      path: { id: 'checkout' },
      body: { email: 'checkout@example.com' },
    });

    const all = (await call('GET /internal/ownership/teams')) as { teams: Array<{ slug: string }> };
    const suggested = (await call('GET /internal/ownership/teams', {
      query: { status: 'suggested' },
    })) as { teams: Array<{ slug: string }> };
    expect(all.teams.map((t) => t.slug)).toEqual(['checkout', 'maybe']);
    expect(suggested.teams.map((t) => t.slug)).toEqual(['maybe']);
    expect(
      await call('GET /internal/ownership/teams/{id}', { path: { id: 'checkout' } })
    ).toMatchObject({
      status: 'accepted',
      email: 'checkout@example.com',
    });
  });

  it('accepts and dismisses teams', async () => {
    const { call } = setup();
    await call('POST /internal/ownership/teams', { body: { name: 'A', status: 'suggested' } });
    await call('POST /internal/ownership/teams', { body: { name: 'B', status: 'suggested' } });

    expect(
      await call('POST /internal/ownership/teams/{id}/_accept', { path: { id: 'a' } })
    ).toMatchObject({ status: 'accepted' });
    expect(
      await call('POST /internal/ownership/teams/{id}/_dismiss', { path: { id: 'b' } })
    ).toMatchObject({ status: 'dismissed' });
  });

  it('a missing team is a 404', async () => {
    const { call, statusOf } = setup();

    expect(
      await statusOf(call('GET /internal/ownership/teams/{id}', { path: { id: 'nope' } }))
    ).toBe(404);
  });

  it('creates, lists, patches, accepts and dismisses services', async () => {
    const { call, reapplyOwnership } = setup();
    await call('POST /internal/ownership/teams', { body: { name: 'Checkout' } });
    await call('POST /internal/ownership/teams', { body: { name: 'Payments' } });

    await call('POST /internal/ownership/services', {
      body: { name: 'checkout-api', team: 'checkout', kind: 'service' },
    });
    await call('POST /internal/ownership/services', {
      body: { name: 'orphan', status: 'suggested' },
    });
    await call('PATCH /internal/ownership/services/{id}', {
      path: { id: 'checkout-api' },
      body: { telemetry_names: ['checkout-api'] },
    });

    const list = (await call('GET /internal/ownership/services')) as {
      services: Array<{ id: string; owner?: { team: string } }>;
    };
    expect(list.services.map((s) => [s.id, s.owner?.team])).toEqual([
      ['checkout-api', 'checkout'],
      ['orphan', undefined],
    ]);
    expect(
      (
        (await call('GET /internal/ownership/services', { query: { status: 'suggested' } })) as {
          services: Array<{ id: string }>;
        }
      ).services.map((s) => s.id)
    ).toEqual(['orphan']);
    expect(
      await call('POST /internal/ownership/services/{id}/_accept', { path: { id: 'orphan' } })
    ).toMatchObject({ status: 'accepted' });
    expect(
      await call('POST /internal/ownership/services/{id}/_dismiss', { path: { id: 'orphan' } })
    ).toMatchObject({ status: 'dismissed' });
    // A rejected service can be taken back by confirming it.
    expect(
      await call('POST /internal/ownership/services/{id}/_accept', { path: { id: 'orphan' } })
    ).toMatchObject({ status: 'accepted' });
    // Ownership changes never re-route investigations that already exist.
    expect(reapplyOwnership).not.toHaveBeenCalled();
  });

  it('accepting a suggested owner link also confirms the team, recording who and when', async () => {
    const { call, stored } = setup();
    await call('POST /internal/ownership/observations', {
      body: {
        entity: 'service',
        name: 'frontend',
        field: 'owner',
        value: 'Billing',
        source: 'PagerDuty',
      },
    });
    expect(stored()!.teams[0]).toMatchObject({ slug: 'billing', status: 'suggested' });

    await call('POST /internal/ownership/services/{id}/_accept', {
      path: { id: 'frontend' },
      body: { team: 'billing' },
    });

    const [billing] = stored()!.teams;
    expect(billing.status).toBe('accepted');
    expect(billing.accepted).toMatchObject({ by: 'Ana', via: 'ui' });
    expect(billing.services[0]).toMatchObject({
      name: 'frontend',
      status: 'accepted',
      accepted: { by: 'Ana', via: 'ui', at: expect.any(String) },
    });
  });

  it('moving an owned service to another team just moves it, as the person asked', async () => {
    const { call } = setup();
    await call('POST /internal/ownership/teams', { body: { name: 'Checkout' } });
    await call('POST /internal/ownership/teams', { body: { name: 'Payments' } });
    await call('POST /internal/ownership/services', { body: { name: 'api', team: 'checkout' } });

    await call('PATCH /internal/ownership/services/{id}', {
      path: { id: 'api' },
      body: { team: 'payments' },
    });

    expect(
      await call('GET /internal/ownership/services/{id}', { path: { id: 'api' } })
    ).toMatchObject({ owner: { team: 'payments', status: 'accepted' } });
  });

  it('records the key name and "api" on a write by an API key', async () => {
    const { call, actAs } = setup();
    actAs(API_KEY_USER);

    await call('POST /internal/ownership/teams', { body: { name: 'Checkout', email: 'a@x.io' } });

    expect(
      await call('GET /internal/ownership/teams/{id}', { path: { id: 'checkout' } })
    ).toMatchObject({
      status: 'accepted',
      meta: { email: { last_set: { by: 'gitops-sync', via: 'api' } } },
    });
  });
});

describe('observations', () => {
  it('a differing observation becomes a field suggestion and leaves the accepted value alone', async () => {
    const { call } = setup();
    await call('POST /internal/ownership/teams', {
      body: { name: 'Checkout', slack_channel: '#checkout-alerts' },
    });

    const result = (await call('POST /internal/ownership/observations', {
      body: {
        entity: 'team',
        name: 'Checkout',
        field: 'slack_channel',
        value: '#checkout-oncall',
        source: 'my-agent',
        evidence: 'Escalation on 8 Dec used this channel',
      },
    })) as { status: string; suggestion_id: string };

    expect(result).toMatchObject({ status: 'suggested', suggestion_id: expect.any(String) });
    const team = (await call('GET /internal/ownership/teams/{id}', {
      path: { id: 'checkout' },
    })) as {
      slack_channel: string;
      suggestions: Array<{ field: string; value: string }>;
    };
    expect(team.slack_channel).toBe('#checkout-alerts');
    expect(team.suggestions).toEqual([
      expect.objectContaining({ field: 'slack_channel', value: '#checkout-oncall' }),
    ]);
  });

  it('accepting the field suggestion sets the value, as an edit by the person', async () => {
    const { call } = setup();
    await call('POST /internal/ownership/teams', {
      body: { name: 'Checkout', slack_channel: '#a' },
    });
    const { suggestion_id } = (await call('POST /internal/ownership/observations', {
      body: { entity: 'team', name: 'Checkout', field: 'slack_channel', value: '#b', source: 's' },
    })) as { suggestion_id: string };

    const team = (await call('POST /internal/ownership/teams/{id}/_accept', {
      path: { id: 'checkout' },
      body: { suggestion_id },
    })) as {
      slack_channel: string;
      suggestions?: unknown[];
      meta: Record<string, { last_set: { via: string } }>;
    };

    expect(team.slack_channel).toBe('#b');
    expect(team.suggestions).toBeUndefined();
    expect(team.meta.slack_channel.last_set.via).toBe('ui');
  });

  it('an observation for an unknown team or service creates a suggested record', async () => {
    const { call } = setup();

    await call('POST /internal/ownership/observations', {
      body: { entity: 'team', name: 'Platform SRE', source: 'agent' },
    });
    await call('POST /internal/ownership/observations', {
      body: {
        entity: 'service',
        name: 'Pay API',
        field: 'owner',
        value: 'Payments',
        source: 'Rootly',
      },
    });

    expect(
      (
        (await call('GET /internal/ownership/teams', { query: { status: 'suggested' } })) as {
          teams: Array<{ slug: string }>;
        }
      ).teams.map((t) => t.slug)
    ).toEqual(['payments', 'platform-sre']);
    expect(
      await call('GET /internal/ownership/services/{id}', { path: { id: 'pay api' } })
    ).toMatchObject({
      owner: { team: 'payments', status: 'suggested' },
    });
  });

  it('a different owner for an accepted service is a suggestion on it, not a move', async () => {
    const { call } = setup();
    await call('POST /internal/ownership/teams', { body: { name: 'Checkout' } });
    await call('POST /internal/ownership/teams', { body: { name: 'Payments' } });
    await call('POST /internal/ownership/services', { body: { name: 'api', team: 'checkout' } });

    await call('POST /internal/ownership/observations', {
      body: { entity: 'service', name: 'api', field: 'owner', value: 'Payments', source: 'Rootly' },
    });

    const service = (await call('GET /internal/ownership/services/{id}', {
      path: { id: 'api' },
    })) as {
      owner: { team: string };
      suggestions: Array<{ field: string; value: string }>;
    };
    expect(service.owner.team).toBe('checkout');
    expect(service.suggestions).toEqual([
      expect.objectContaining({ field: 'owner', value: 'Payments' }),
    ]);
  });

  it('keeping the current value ignores the same value from the same source afterwards', async () => {
    const { call } = setup();
    await call('POST /internal/ownership/teams', { body: { name: 'Checkout', email: 'a@x.io' } });
    const observation = {
      entity: 'team',
      name: 'Checkout',
      field: 'email',
      value: 'b@x.io',
      source: 'Rootly',
    };
    const { suggestion_id } = (await call('POST /internal/ownership/observations', {
      body: observation,
    })) as { suggestion_id: string };
    await call('POST /internal/ownership/teams/{id}/_dismiss', {
      path: { id: 'checkout' },
      body: { suggestion_id },
    });

    const again = await call('POST /internal/ownership/observations', { body: observation });
    const other = await call('POST /internal/ownership/observations', {
      body: { ...observation, source: 'PagerDuty' },
    });

    expect(again).toEqual({ status: 'ignored' });
    expect(other).toMatchObject({ status: 'suggested' });
  });

  it('a dismissed team is not suggested again by the same source, but is by a new one', async () => {
    const { call } = setup();
    await call('POST /internal/ownership/observations', {
      body: { entity: 'team', name: 'Opex', source: 'Rootly' },
    });
    await call('POST /internal/ownership/teams/{id}/_dismiss', { path: { id: 'opex' } });

    expect(
      await call('POST /internal/ownership/observations', {
        body: { entity: 'team', name: 'Opex', source: 'Rootly' },
      })
    ).toEqual({ status: 'ignored' });
    await call('POST /internal/ownership/observations', {
      body: { entity: 'team', name: 'Opex', source: 'PagerDuty' },
    });

    expect(
      await call('GET /internal/ownership/teams/{id}', { path: { id: 'opex' } })
    ).toMatchObject({
      status: 'suggested',
      previously_dismissed: true,
    });
  });

  it('an observation that agrees refreshes the field and creates nothing', async () => {
    const { call } = setup();
    await call('POST /internal/ownership/teams', { body: { name: 'Checkout', email: 'a@x.io' } });

    const result = await call('POST /internal/ownership/observations', {
      body: {
        entity: 'team',
        name: 'Checkout',
        field: 'email',
        value: 'a@x.io',
        source: 'PagerDuty',
      },
    });

    expect(result).toEqual({ status: 'unchanged' });
    expect(
      (
        (await call('GET /internal/ownership/teams/{id}', { path: { id: 'checkout' } })) as {
          meta: Record<string, { observation: { value: string; source: string } }>;
        }
      ).meta.email.observation
    ).toMatchObject({ value: 'a@x.io', source: 'PagerDuty' });
  });

  it('an unknown field is a 400', async () => {
    const { call, statusOf } = setup();

    expect(
      await statusOf(
        call('POST /internal/ownership/observations', {
          body: { entity: 'team', name: 'Checkout', field: 'owner', value: 'x', source: 's' },
        })
      )
    ).toBe(400);
  });
});

describe('the older routes keep working on the same records', () => {
  it('say confirmed where the record is accepted, and hide dismissed teams', async () => {
    const { client } = setupOwnership();
    const legacy = ownershipRoutes['GET /internal/nightshift/ownership/teams'];
    const request = { spaceId: 'default' };
    await client.upsertTeam(request as never, undefined, { name: 'Opex' });
    await client.setServiceOwner(request as never, 'autoops', 'opex');
    await client.upsertTeam(request as never, undefined, { name: 'Gone', status: 'dismissed' });

    const { teams } = (await legacy.handler({
      request,
      params: {},
      ownershipClient: client,
    } as never)) as {
      teams: Array<{ slug: string; status: string; services: Array<{ status: string }> }>;
    };

    expect(teams.map((t) => [t.slug, t.status, t.services.map((s) => s.status)])).toEqual([
      ['opex', 'confirmed', ['confirmed']],
    ]);
  });

  it('PUT .../owner still moves a service, as it did before', async () => {
    const { client } = setupOwnership();
    const request = { spaceId: 'default' };
    await client.upsertTeam(request as never, undefined, { name: 'Opex' });
    await client.upsertTeam(request as never, undefined, { name: 'Platform' });
    await client.setServiceOwner(request as never, 'autoops', 'opex');

    await ownershipRoutes['PUT /internal/nightshift/ownership/services/{service}/owner'].handler({
      request,
      params: { path: { service: 'autoops' }, body: { team: 'platform', status: 'confirmed' } },
      ownershipClient: client,
      reapplyOwnership: jest.fn(),
    } as never);

    expect((await client.ownersOf(request as never, 'autoops')).owners.map((o) => o.team)).toEqual([
      'platform',
    ]);
  });
});

describe('GET /internal/ownership/services with the data', () => {
  it('adds seen_in_data to matches and records unmatched names once, with no owner', async () => {
    const ownership = setupOwnership();
    await ownership.client.createService({ spaceId: 'default' } as never, { name: 'cart' });
    const handler = (
      ownershipApiRoutes['GET /internal/ownership/services'] as unknown as {
        handler: (
          r: unknown
        ) => Promise<{ services: Array<{ name: string; no_record?: boolean }> }>;
      }
    ).handler;
    const call = (query?: object) =>
      handler({
        request: { spaceId: 'default' },
        params: query ? { query } : {},
        ownershipClient: ownership.client,
        isWikiEnabled: () => false,
        getSeenServices: async () => [
          { name: 'cart', last_seen: 'x', signals: [] },
          { name: 'ghost', last_seen: 'y', signals: [] },
        ],
      });

    // A filtered list must not make known names look new, and still creates the unmatched one.
    expect((await call({ status: 'accepted' })).services.map(({ name }) => name)).toEqual(['cart']);
    expect((await call()).services).toEqual([
      expect.objectContaining({ name: 'cart', seen_in_data: { last_seen: 'x', signals: [] } }),
      expect.objectContaining({
        name: 'ghost',
        status: 'suggested',
        seen_in_data: { last_seen: 'y', signals: [] },
      }),
    ]);
    // Listing again creates nothing more.
    expect((await call()).services.map(({ name }) => name)).toEqual(['cart', 'ghost']);
  });

  it('skips the search of the data with seen_in_data=false, returning the records only', async () => {
    const ownership = setupOwnership();
    await ownership.client.createService({ spaceId: 'default' } as never, { name: 'cart' });
    const getSeenServices = jest.fn();
    const { services } = await (
      ownershipApiRoutes['GET /internal/ownership/services'] as unknown as {
        handler: (r: unknown) => Promise<{ services: Array<{ name: string; seen_in_data?: {} }> }>;
      }
    ).handler({
      request: { spaceId: 'default' },
      params: { query: { seen_in_data: 'false' } },
      ownershipClient: ownership.client,
      isWikiEnabled: () => false,
      getSeenServices,
    });

    expect(getSeenServices).not.toHaveBeenCalled();
    expect(services.map(({ name }) => name)).toEqual(['cart']);
    expect(services[0].seen_in_data).toBeUndefined();
  });
});

describe('POST /internal/ownership/observations for a name seen in the data', () => {
  it('creates the service record once, as a suggestion from Data (service.name) with its evidence', async () => {
    const { call } = setup();
    const body = {
      entity: 'service',
      name: 'ghost',
      source: 'Data (service.name)',
      evidence: 'Seen in traces (apm) in the last 7 days',
    };
    const first = (await call('POST /internal/ownership/observations', { body })) as {
      created?: string;
    };
    const second = (await call('POST /internal/ownership/observations', { body })) as {
      created?: string;
    };
    expect(first.created).toBe('service');
    expect(second.created).toBeUndefined();

    const { services } = (await call('GET /internal/ownership/services', {})) as never as {
      services: Array<{ name: string; status: string; source?: string; meta?: object }>;
    };
    expect(services.filter(({ name }) => name === 'ghost')).toHaveLength(1);
    expect(services[0]).toMatchObject({ status: 'suggested', source: 'Data (service.name)' });
    expect(JSON.stringify(services[0].meta)).toContain('Seen in traces (apm)');
  });
});

describe('wiki links', () => {
  const pagesOf = (list: unknown[]) => ({ list: jest.fn().mockResolvedValue({ pages: list }) });

  const withWiki = async () => {
    const ownership = setupOwnership();
    const request = { spaceId: 'default' };
    await ownership.client.upsertTeam(request as never, undefined, { name: 'Checkout' });
    const store = pagesOf([
      {
        id: 'r1',
        entity_type: 'runbook',
        title: 'Restart checkout',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ]);
    const getWikiPageStore = jest.fn().mockReturnValue(store);
    const resources = {
      request,
      params: {},
      ownershipClient: ownership.client,
      isWikiEnabled: () => true,
      getWikiPageStore,
      getSeenServices: async () => [],
      getSpaceId: () => 'default',
    };
    const run = (endpoint: Endpoint, extra: object = {}) =>
      (
        ownershipApiRoutes[endpoint] as unknown as { handler: (r: unknown) => Promise<never> }
      ).handler({ ...resources, ...extra });
    return { run, getWikiPageStore, store };
  };

  it('the lists never read the wiki and carry no counts', async () => {
    const { run, getWikiPageStore } = await withWiki();
    const { teams } = (await run('GET /internal/ownership/teams')) as { teams: object[] };
    const { services } = (await run('GET /internal/ownership/services')) as {
      services: object[];
    };
    expect(getWikiPageStore).not.toHaveBeenCalled();
    for (const record of [...teams, ...services]) {
      expect(record).not.toHaveProperty('wiki_count');
      expect(record).not.toHaveProperty('wiki_by_type');
    }
  });

  it('one team carries its entry counts, and the wiki links are kept between calls', async () => {
    const { run, store } = await withWiki();
    const get = () =>
      run('GET /internal/ownership/teams/{id}', { params: { path: { id: 'checkout' } } });
    expect(await get()).toMatchObject({ wiki_count: 1, wiki_by_type: { runbook: 1 } });
    await get();
    expect(store.list).toHaveBeenCalledTimes(2);
  });

  it("names the record's own wiki page even when it does not exist yet", async () => {
    const { run } = await withWiki();
    expect(
      await run('GET /internal/ownership/teams/{id}', { params: { path: { id: 'checkout' } } })
    ).toMatchObject({ wiki_page_id: 'wiki_team_checkout' });
  });
});

describe('About', () => {
  const page = {
    id: 'wiki_team_checkout',
    title: 'Checkout',
    description: 'Owns the cart.',
    content: 'Runs the cart.',
    status: 'established',
    updated_at: '2026-12-01T00:00:00Z',
    learned_in: { id: 'c1', label: 'Chat' },
  };
  const run = async (store: object) => {
    const ownership = setupOwnership();
    const request = { spaceId: 'default' };
    await ownership.client.upsertTeam(request as never, undefined, {
      name: 'Checkout',
      source: 'GitHub',
    });
    return (
      ownershipApiRoutes['GET /internal/ownership/teams/{id}'] as unknown as {
        handler: (r: unknown) => Promise<{ about?: Record<string, unknown> }>;
      }
    ).handler({
      request,
      params: { path: { id: 'checkout' } },
      ownershipClient: ownership.client,
      isWikiEnabled: () => true,
      getWikiPageStore: () => store,
      getSeenServices: async () => [],
      getSpaceId: () => 'default',
    });
  };

  it("returns the finder's page as it is, and writes nothing", async () => {
    const store = {
      list: jest.fn().mockResolvedValue({ pages: [] }),
      get: jest.fn().mockResolvedValue(page),
      create: jest.fn(),
    };
    expect((await run(store)).about).toMatchObject({
      description: 'Owns the cart.',
      content: 'Runs the cart.',
      updated_at: '2026-12-01T00:00:00Z',
      learned_in: { id: 'c1' },
    });
    expect(store.create).not.toHaveBeenCalled();
  });

  it('writes a page from what is known when none exists, so About is never missing', async () => {
    const store = {
      list: jest.fn().mockResolvedValue({ pages: [] }),
      get: jest.fn().mockResolvedValue(undefined),
      create: jest.fn().mockImplementation(async (input) => ({
        ...page,
        ...input,
        updated_at: '2026-12-02T00:00:00Z',
      })),
    };
    const { about } = await run(store);
    expect(store.create).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'team', slug: 'checkout', status: 'tentative' })
    );
    expect(about?.description).toContain('Checkout');
  });

  it('still returns text when the page cannot be written', async () => {
    const store = {
      list: jest.fn().mockResolvedValue({ pages: [] }),
      get: jest.fn().mockResolvedValue(undefined),
      create: jest.fn().mockRejectedValue(new Error('forbidden')),
    };
    expect((await run(store)).about?.content).toContain('Found by GitHub');
  });
});

describe('weave and "Same as?" routes', () => {
  it('weaves on demand and returns the counts, with the names in the data', async () => {
    const { call } = setup();
    await call('POST /internal/ownership/observations', {
      body: { entity: 'service', name: 'checkout-api', source: 'GitHub' },
    });
    await call('POST /internal/ownership/observations', {
      body: { entity: 'service', name: 'Checkout API (prod)', source: 'PagerDuty' },
    });

    const counts = await call('POST /internal/nightshift/ownership/_weave');

    expect(counts).toEqual({
      linked: 1,
      same_as_suggested: 0,
      owners_filled: 0,
      multi_source: 1,
      truncated: false,
    });
    const { services } = (await call('GET /internal/ownership/services')) as {
      services: Array<{ name: string }>;
    };
    expect(services.map(({ name }) => name)).toEqual(['checkout-api']);
  });

  it('accepts and dismisses a "Same as?", and answers 404 for records it does not know', async () => {
    const { call, statusOf } = setup();
    // Teams only match by the strict rules: the same words reordered, or one letter apart.
    await call('POST /internal/ownership/teams', { body: { name: 'Inventory Planning' } });
    await call('POST /internal/ownership/teams', {
      body: { name: 'Planning Inventory', status: 'suggested' },
    });
    await call('POST /internal/ownership/teams', {
      body: { name: 'Inventory Plannin', status: 'suggested' },
    });
    expect(
      ((await call('POST /internal/nightshift/ownership/_weave')) as { same_as_suggested: number })
        .same_as_suggested
    ).toBe(2);

    expect(
      await call('POST /internal/ownership/{kind}/{id}/_same_as/{other_id}/_accept', {
        path: { kind: 'teams', id: 'inventory-planning', other_id: 'planning-inventory' },
      })
    ).toEqual({
      kept: 'inventory-planning',
      kept_name: 'Inventory Planning',
      linked: 'planning-inventory',
      linked_name: 'Planning Inventory',
    });
    expect(
      await call('POST /internal/ownership/{kind}/{id}/_same_as/{other_id}/_dismiss', {
        path: { kind: 'teams', id: 'inventory-planning', other_id: 'inventory-plannin' },
      })
    ).toEqual({ dismissed: true });

    const { teams } = (await call('GET /internal/ownership/teams')) as {
      teams: Array<{ slug: string; same_as_suggestions?: unknown[]; dismissed_same_as?: string[] }>;
    };
    expect(teams.map(({ slug }) => slug).sort()).toEqual([
      'inventory-plannin',
      'inventory-planning',
    ]);
    const kept = teams.find(({ slug }) => slug === 'inventory-planning')!;
    expect(kept.same_as_suggestions).toBeUndefined();
    expect(kept.dismissed_same_as).toEqual(['inventory-plannin']);

    expect(
      await statusOf(
        call('POST /internal/ownership/{kind}/{id}/_same_as/{other_id}/_accept', {
          path: { kind: 'teams', id: 'inventory-planning', other_id: 'nope' },
        })
      )
    ).toBe(404);
  });
});

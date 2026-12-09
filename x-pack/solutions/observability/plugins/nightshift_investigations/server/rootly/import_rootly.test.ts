/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { Team } from '../../common/ownership';
import type { WikiEvidence, WikiPage, WikiPageStatus } from '../../common/wiki';
import { mergeEvidence } from '../wiki/evidence';
import { createOwnershipClient } from '../ownership/ownership_client';
import { toWikiPageId, type WikiPageStore } from '../wiki/page_store';
import { importFromRootly } from './import_rootly';
import { createRootlyClient, type ExecuteRootlyRequest } from './rootly_client';

const request = httpServerMock.createKibanaRequest();
const CONNECTOR = 'rootly';

const createOwnership = (initial: Team[] = []) => {
  let teams: Team[] | undefined = initial.length > 0 ? initial : undefined;
  const so = {
    get: jest.fn(async () => {
      if (!teams) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(
          'nightshift-ownership',
          'ownership'
        );
      }
      return { attributes: { teams }, version: '1' };
    }),
    create: jest.fn(async (_type: string, attributes: { teams: Team[] }) => {
      teams = attributes.teams;
      return { attributes };
    }),
    update: jest.fn(async (_type: string, _id: string, attributes: { teams: Team[] }) => {
      teams = attributes.teams;
      return { attributes };
    }),
  };
  return createOwnershipClient({
    getDeps: () =>
      ({
        savedObjects: { getScopedClient: () => ({ asScopedToNamespace: () => so }) },
        security: { authc: { getCurrentUser: () => ({ username: 'ana', full_name: 'Ana' }) } },
      }) as never,
  });
};

type StoredPage = Pick<
  WikiPage,
  'title' | 'description' | 'content' | 'status' | 'corroborations' | 'sources' | 'slug'
> & {
  entity_type: string;
  confirmed_by?: Array<{ user: string; at: string }>;
  evidence?: WikiEvidence[];
};

/** A wiki store that keeps pages in memory, with the same create/upsert rules as the real one. */
const createFakeStore = (seed: Record<string, StoredPage> = {}) => {
  const pages = new Map<string, StoredPage>(Object.entries(seed));
  const store = {
    get: jest.fn(async (id: string) => pages.get(id) as unknown as WikiPage | undefined),
    create: jest.fn(async (page: StoredPage & { entityType: string }) => {
      const id = toWikiPageId(page.entityType as never, page.slug);
      if (pages.has(id)) return undefined;
      pages.set(id, {
        slug: page.slug,
        entity_type: page.entityType,
        title: page.title,
        description: page.description,
        content: page.content,
        status: page.status as WikiPageStatus,
        corroborations: 0,
        sources: page.sources,
        evidence: page.evidence,
      });
      return pages.get(id) as unknown as WikiPage;
    }),
    upsert: jest.fn(async (page: StoredPage & { entityType: string }) => {
      const id = toWikiPageId(page.entityType as never, page.slug);
      const existing = pages.get(id);
      pages.set(id, {
        ...(existing as StoredPage),
        slug: page.slug,
        entity_type: page.entityType,
        title: page.title,
        description: page.description,
        content: page.content,
        status: page.status,
        corroborations: page.corroborations ?? 0,
        sources: [...new Set([...(existing?.sources ?? []), ...(page.sources ?? [])])],
        evidence: mergeEvidence(existing?.evidence, page.evidence),
      });
      return pages.get(id) as unknown as WikiPage;
    }),
  };
  return { store: store as unknown as WikiPageStore, pages, raw: store };
};

const rows = {
  teams: [
    {
      id: 't1',
      type: 'groups',
      attributes: { name: 'Payments', slug: 'payments', incidents_count: 4 },
    },
    { id: 't2', type: 'groups', attributes: { name: 'Idle', slug: 'idle', incidents_count: 0 } },
    {
      id: 't3',
      type: 'groups',
      attributes: { name: 'Opex Team', slug: 'opex-team', incidents_count: 0 },
    },
  ],
  services: [
    {
      id: 's1',
      type: 'services',
      attributes: {
        name: 'checkout',
        slug: 'checkout',
        description: 'Takes orders and calls payment.',
        incidents_count: 5,
        owner_group_ids: ['t1'],
      },
    },
    {
      id: 's2',
      type: 'services',
      attributes: {
        name: 'quiet',
        slug: 'quiet',
        description: 'Nobody calls it.',
        incidents_count: 0,
      },
    },
  ],
  retrospectives: [
    {
      id: 'p1',
      type: 'incident_post_mortems',
      attributes: {
        incident_id: 'i1',
        created_at: '2099-01-01T00:00:00Z',
        content: '<p>Jane Doe</p>',
      },
    },
  ],
  incident: {
    id: 'i1',
    type: 'incidents',
    attributes: {
      title: 'Checkout outage',
      sequential_id: 41,
      severity: { data: { attributes: { name: 'SEV1' } } },
      summary: 'Payment refused connections.',
      url: 'https://rootly.com/account/incidents/41-checkout-outage',
    },
    relationships: { services: { data: [{ id: 's1', type: 'services' }] } },
  },
};

/** Serves the rows above through the connector contract, in pages like the real API. */
const createFakeRootly = () => {
  const calls: string[] = [];
  const execute: ExecuteRootlyRequest = async ({ path, query = {} }) => {
    calls.push(
      `${path}?${Object.entries(query)
        .map(([k, v]) => `${k}=${v}`)
        .join('&')}`
    );
    const respond = (data: unknown[], included: unknown[] = []) => {
      const size = Number(query['page[size]'] ?? 25);
      const number = Number(query['page[number]'] ?? 1);
      const slice = data.slice((number - 1) * size, number * size);
      return {
        status: 'ok' as const,
        data: {
          status: 200,
          data: {
            data: slice,
            included,
            meta: { next_page: number * size < data.length ? number + 1 : null },
          },
        },
      };
    };
    if (path === '/teams') return respond(rows.teams);
    if (path === '/services') return respond(rows.services);
    if (path === '/post_mortems') return respond(rows.retrospectives);
    if (path === '/incidents/i1') {
      return {
        status: 'ok' as const,
        data: {
          status: 200,
          data: { data: rows.incident, included: [rows.services[0]] },
        },
      };
    }
    return { status: 'error' as const, message: `unexpected ${path}` };
  };
  return { execute, calls };
};

const run = async ({
  ownership,
  store,
  execute,
}: {
  ownership: ReturnType<typeof createOwnership>;
  store: WikiPageStore;
  execute: ExecuteRootlyRequest;
}) =>
  importFromRootly({
    client: createRootlyClient({ execute }),
    ownership,
    getWikiStore: () => store,
    request,
    options: { connectorId: CONNECTOR },
    logger: loggingSystemMock.createLogger(),
  });

describe('importFromRootly', () => {
  it('records suggested owners, a service page and a retrospective page, all marked as from Rootly', async () => {
    const ownership = createOwnership();
    const { store, pages } = createFakeStore();

    const summary = await run({ ownership, store, execute: createFakeRootly().execute });

    expect(summary).toMatchObject({
      teams_created: 1, // Payments only: the others had no incidents and own nothing
      services_linked: 1,
      pages_created: 2,
      errors: 0,
    });
    const payments = (await ownership.listTeams(request)).find(({ slug }) => slug === 'payments')!;
    expect(payments).toMatchObject({ status: 'suggested', source: 'Rootly' });
    expect(payments.aliases).toEqual(['Rootly: Payments']);
    expect(payments.services).toEqual([
      expect.objectContaining({ name: 'checkout', status: 'suggested', source: 'Rootly' }),
    ]);
    expect([...pages.keys()].sort()).toEqual([
      toWikiPageId('postmortem', 'rootly-incident-41-checkout-outage'),
      toWikiPageId('service', 'checkout'),
    ]);
    for (const page of pages.values()) {
      expect(page.status).toBe('tentative');
      expect(page.sources).toEqual([CONNECTOR]);
    }
    const retrospective = pages.get(
      toWikiPageId('postmortem', 'rootly-incident-41-checkout-outage')
    )!;
    expect(retrospective.content).toContain('Severity: SEV1.');
    expect(retrospective.content).toContain('Services: checkout.');
    expect(retrospective.content).not.toContain('Jane Doe');
    // Each page says what it was read from and where to see it in Rootly.
    expect(retrospective.evidence).toEqual([
      {
        source: CONNECTOR,
        label: 'Rootly incident: Checkout outage',
        url: 'https://rootly.com/account/incidents/41-checkout-outage',
      },
    ]);
    expect(pages.get(toWikiPageId('service', 'checkout'))!.evidence).toEqual([
      {
        source: CONNECTOR,
        label: 'Rootly service: checkout',
        url: 'https://rootly.com/account/services',
      },
    ]);
  });

  it('adds Rootly evidence to a page it already wrote without it, and to a team page', async () => {
    const { store, pages } = createFakeStore({
      [toWikiPageId('service', 'checkout')]: {
        slug: 'checkout',
        entity_type: 'service',
        title: 'checkout',
        content: '## Overview\nTakes orders.',
        status: 'tentative',
        corroborations: 0,
        sources: [CONNECTOR],
      },
      [toWikiPageId('team', 'payments')]: {
        slug: 'payments',
        entity_type: 'team',
        title: 'Payments',
        content: '## Overview\nA team.',
        status: 'tentative',
        corroborations: 0,
        sources: ['pagerduty-import'],
      },
    });

    const summary = await run({
      ownership: createOwnership(),
      store,
      execute: createFakeRootly().execute,
    });

    expect(summary.team_pages_updated).toBe(1);
    expect(pages.get(toWikiPageId('service', 'checkout'))!.evidence?.[0]).toMatchObject({
      source: CONNECTOR,
      url: 'https://rootly.com/account/services',
    });
    expect(pages.get(toWikiPageId('service', 'checkout'))!.content).toBe(
      '## Overview\nTakes orders.'
    );
    expect(pages.get(toWikiPageId('team', 'payments'))).toMatchObject({
      sources: ['pagerduty-import', CONNECTOR],
      content: '## Overview\nA team.',
      evidence: [
        {
          source: CONNECTOR,
          label: 'Rootly team: Payments',
          url: 'https://rootly.com/account/teams',
        },
      ],
    });
  });

  it('skips teams and services that did nothing, and never creates a team that is not wanted', async () => {
    const ownership = createOwnership();
    const { store, pages } = createFakeStore();

    await run({ ownership, store, execute: createFakeRootly().execute });

    expect((await ownership.listTeams(request)).map(({ slug }) => slug)).not.toContain('idle');
    expect(pages.has(toWikiPageId('service', 'quiet'))).toBe(false);
  });

  it('is safe to run again: nothing new is written the second time', async () => {
    const ownership = createOwnership();
    const { store, raw } = createFakeStore();
    const rootly = createFakeRootly();
    await run({ ownership, store, execute: rootly.execute });
    raw.create.mockClear();
    raw.upsert.mockClear();

    const second = await run({ ownership, store, execute: rootly.execute });

    expect(second).toMatchObject({
      teams_created: 0,
      teams_updated: 0,
      services_linked: 0,
      pages_created: 0,
      pages_updated: 0,
      errors: 0,
    });
    expect(raw.create).not.toHaveBeenCalled();
    expect(raw.upsert).not.toHaveBeenCalled();
  });

  it('never rewrites a page that is already there; it only adds Rootly as a source', async () => {
    const existing: StoredPage = {
      slug: 'checkout',
      entity_type: 'service',
      title: 'checkout',
      description: 'Checked by a person.',
      content: '## Overview\nWritten and confirmed by a person.',
      status: 'established',
      corroborations: 3,
      sources: ['customer-0'],
      confirmed_by: [{ user: 'ana', at: '2026-12-01T00:00:00Z' }],
    };
    const { store, pages, raw } = createFakeStore({
      [toWikiPageId('service', 'checkout')]: existing,
    });

    const summary = await run({
      ownership: createOwnership(),
      store,
      execute: createFakeRootly().execute,
    });

    const after = pages.get(toWikiPageId('service', 'checkout'))!;
    expect(after.content).toBe(existing.content);
    expect(after.status).toBe('established');
    expect(after.corroborations).toBe(3);
    expect(after.confirmed_by).toEqual(existing.confirmed_by);
    expect(after.sources).toEqual(['customer-0', CONNECTOR]);
    expect(summary.pages_updated).toBe(1);
    expect(raw.create).toHaveBeenCalledTimes(1); // only the retrospective page
  });

  it('adds an alias to a team Nightshift already knows by another spelling and leaves its status alone', async () => {
    const ownership = createOwnership([
      {
        slug: 'payments-team',
        name: 'Payments Team',
        status: 'confirmed',
        aliases: ['PagerDuty: Payments'],
        services: [],
        history: [],
      },
    ]);
    const { store } = createFakeStore();

    const summary = await run({ ownership, store, execute: createFakeRootly().execute });

    const teams = await ownership.listTeams(request);
    const known = teams.find(({ slug }) => slug === 'payments-team')!;
    expect(known.status).toBe('accepted');
    expect(known.aliases).toEqual(['PagerDuty: Payments', 'Rootly: Payments']);
    expect(known.services.map(({ name }) => name)).toEqual(['checkout']);
    expect(teams.map(({ slug }) => slug)).not.toContain('payments');
    expect(summary.teams_updated).toBe(1);
  });

  it('reads Rootly in small pages and counts a failed incident as an error, not a crash', async () => {
    const rootly = createFakeRootly();
    const failing: ExecuteRootlyRequest = async (call) =>
      call.path.startsWith('/incidents/')
        ? { status: 'error', message: 'nope' }
        : rootly.execute(call);
    const { store } = createFakeStore();

    const summary = await run({ ownership: createOwnership(), store, execute: failing });

    expect(summary.errors).toBe(1);
    expect(summary.pages_created).toBe(1); // the service page still lands
    expect(rootly.calls.find((call) => call.startsWith('/post_mortems'))).toContain(
      'page[size]=10'
    );
  });
});

describe('importFromRootly: recent incidents (first scan)', () => {
  const incident = (n: number, created: string, extra: Record<string, unknown> = {}) => ({
    id: `inc${n}`,
    type: 'incidents',
    attributes: {
      title: `Outage number ${n}`,
      sequential_id: n,
      created_at: created,
      started_at: created,
      kind: 'normal',
      url: `https://rootly.com/account/incidents/${n}`,
      severity: { data: { attributes: { name: 'SEV2' } } },
      ...extra,
    },
    relationships: {
      services: { data: [{ id: 's1', type: 'services' }] },
      groups: { data: [{ id: 't1', type: 'groups' }] },
    },
  });
  const recent = [
    incident(10, '2099-03-05T10:00:00Z'),
    incident(9, '2099-03-04T10:00:00Z'),
    incident(8, '2099-03-03T10:00:00Z', { private: true }),
    incident(7, '2099-03-02T10:00:00Z'),
    incident(1, '2000-01-01T10:00:00Z'), // older than the window
  ];

  const withIncidents = (): ExecuteRootlyRequest => {
    const base = createFakeRootly().execute;
    return async (call) => {
      if (call.path !== '/incidents') return base(call);
      const size = Number(call.query?.['page[size]'] ?? 10);
      const number = Number(call.query?.['page[number]'] ?? 1);
      return {
        status: 'ok',
        data: {
          status: 200,
          data: {
            data: recent.slice((number - 1) * size, number * size),
            included: [rows.services[0], rows.teams[0]],
            meta: { next_page: number * size < recent.length ? number + 1 : null },
          },
        },
      };
    };
  };

  const scan = (maxIncidents: number, ownership = createOwnership(), fake = createFakeStore()) =>
    importFromRootly({
      client: createRootlyClient({ execute: withIncidents() }),
      ownership,
      getWikiStore: () => fake.store,
      request,
      options: { connectorId: CONNECTOR, recentIncidents: true, maxIncidents },
      logger: loggingSystemMock.createLogger(),
    }).then((summary) => ({ summary, ...fake }));

  it('writes a wiki entry per recent incident, linked to its service and team, with a time and link', async () => {
    const { summary, pages } = await scan(100);

    // The retrospective one (i1) plus 10, 9 and 7; the private one and the old one are left out.
    expect(summary.incidents_found).toBe(4);
    expect(summary.truncated).toBe(false);
    const page = pages.get(toWikiPageId('postmortem', 'rootly-incident-10-outage-number-10'))!;
    expect(page.content).toContain('Services: checkout.');
    expect(page.content).toContain('Teams: Payments.');
    expect(page.evidence).toEqual([
      {
        source: CONNECTOR,
        label: 'Rootly incident: Outage number 10 (2099-03-05)',
        url: 'https://rootly.com/account/incidents/10',
      },
    ]);
    expect(pages.has(toWikiPageId('postmortem', 'rootly-incident-8-outage-number-8'))).toBe(false);
    expect(pages.has(toWikiPageId('postmortem', 'rootly-incident-1-outage-number-1'))).toBe(false);
  });

  it('caps the incidents read and says so', async () => {
    const { summary, pages } = await scan(2);

    expect(summary.incidents_found).toBe(2);
    expect(summary.truncated).toBe(true);
    expect(pages.has(toWikiPageId('postmortem', 'rootly-incident-7-outage-number-7'))).toBe(false);
  });

  it('writes the same entries only once when run again', async () => {
    const ownership = createOwnership();
    const fake = createFakeStore();
    await scan(100, ownership, fake);
    fake.raw.create.mockClear();
    fake.raw.upsert.mockClear();

    await scan(100, ownership, fake);

    expect(fake.raw.create).not.toHaveBeenCalled();
    expect(fake.raw.upsert).not.toHaveBeenCalled();
  });
});

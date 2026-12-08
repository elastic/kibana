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
import type { WikiEvidence, WikiPage } from '../../common/wiki';
import { createOwnershipClient } from '../ownership/ownership_client';
import { mergeEvidence } from '../wiki/evidence';
import { toWikiPageId, type WikiPageStore } from '../wiki/page_store';
import { importFromPagerDuty } from './import_pagerduty';
import {
  createPagerDutyClient,
  PagerDutyRequestError,
  type ExecutePagerDutyRequest,
} from './pagerduty_client';

const request = httpServerMock.createKibanaRequest();
const CONNECTOR = 'elastic-pagerduty';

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

interface StoredPage {
  slug: string;
  entity_type: string;
  title: string;
  description?: string;
  content: string;
  status: string;
  corroborations: number;
  sources?: string[];
  evidence?: WikiEvidence[];
}

const createFakeStore = (seed: Record<string, StoredPage> = {}) => {
  const pages = new Map<string, StoredPage>(Object.entries(seed));
  const write = (page: Record<string, unknown>, existing?: StoredPage): StoredPage => ({
    slug: page.slug as string,
    entity_type: page.entityType as string,
    title: page.title as string,
    description: page.description as string | undefined,
    content: page.content as string,
    status: page.status as string,
    corroborations: (page.corroborations as number | undefined) ?? 0,
    sources: [
      ...new Set([...(existing?.sources ?? []), ...((page.sources as string[] | undefined) ?? [])]),
    ],
    evidence: mergeEvidence(existing?.evidence, page.evidence),
  });
  const store = {
    get: jest.fn(async (id: string) => pages.get(id) as unknown as WikiPage | undefined),
    create: jest.fn(async (page: Record<string, unknown>) => {
      const id = toWikiPageId(page.entityType as never, page.slug as string);
      if (pages.has(id)) return undefined;
      pages.set(id, write(page));
      return pages.get(id) as unknown as WikiPage;
    }),
    upsert: jest.fn(async (page: Record<string, unknown>) => {
      const id = toWikiPageId(page.entityType as never, page.slug as string);
      pages.set(id, write(page, pages.get(id)));
      return pages.get(id) as unknown as WikiPage;
    }),
  };
  return { store: store as unknown as WikiPageStore, pages, raw: store };
};

const teamRows = [
  { id: 'T1', name: 'Checkout', html_url: 'https://acme.pagerduty.com/teams/T1' },
  { id: 'T2', name: 'Opex Team', html_url: 'https://acme.pagerduty.com/teams/T2' },
];
const serviceRows = [
  {
    id: 'S1',
    name: 'checkout-api',
    status: 'active',
    description: 'Takes orders.',
    html_url: 'https://acme.pagerduty.com/service-directory/S1',
    last_incident_timestamp: '2026-12-01T00:00:00Z',
    teams: [{ id: 'T1', summary: 'Checkout' }],
  },
  {
    id: 'S2',
    name: 'autoops',
    status: 'active',
    html_url: 'https://acme.pagerduty.com/service-directory/S2',
    teams: [{ id: 'T2', summary: 'Opex Team' }],
  },
  {
    id: 'S3',
    name: 'Elasticsearch Leadership Escalation',
    status: 'active',
    teams: [{ id: 'T1', summary: 'Checkout' }],
  },
  { id: 'S4', name: 'unowned', status: 'active', teams: [] },
];

/** Serves the rows above through the connector contract, 2 to a page like the real API. */
const createFakePagerDuty = () => {
  const calls: string[] = [];
  const execute: ExecutePagerDutyRequest = async ({ path, query = {} }) => {
    calls.push(path);
    const all = path === '/teams' ? teamRows : serviceRows;
    const key = path === '/teams' ? 'teams' : 'services';
    const limit = 2;
    const offset = Number(query.offset ?? 0);
    return {
      status: 'ok',
      data: {
        status: 200,
        data: { [key]: all.slice(offset, offset + limit), more: offset + limit < all.length },
      },
    };
  };
  return { execute, calls };
};

const run = async ({
  ownership,
  store,
  execute,
  dryRun,
}: {
  ownership: ReturnType<typeof createOwnership>;
  store: WikiPageStore;
  execute: ExecutePagerDutyRequest;
  dryRun?: boolean;
}) =>
  importFromPagerDuty({
    client: createPagerDutyClient({ execute }),
    ownership,
    getWikiStore: () => store,
    request,
    options: { connectorId: CONNECTOR, dryRun },
    logger: loggingSystemMock.createLogger(),
  });

describe('importFromPagerDuty', () => {
  it('records suggested owners and team and service pages, each with its PagerDuty link', async () => {
    const ownership = createOwnership();
    const { store, pages } = createFakeStore();

    const summary = await run({ ownership, store, execute: createFakePagerDuty().execute });

    expect(summary).toMatchObject({
      teams_read: 2,
      services_read: 4,
      services_skipped: { escalation: 1, no_team: 1 },
      teams_created: 2,
      services_linked: 2,
      team_pages_created: 2,
      service_pages_created: 2,
      errors: 0,
    });
    const checkout = (await ownership.listTeams(request)).find(({ slug }) => slug === 'checkout')!;
    expect(checkout).toMatchObject({ status: 'suggested', source: 'PagerDuty' });
    expect(checkout.services).toEqual([
      expect.objectContaining({ name: 'checkout-api', status: 'suggested', source: 'PagerDuty' }),
    ]);
    expect([...pages.keys()].sort()).toEqual([
      toWikiPageId('service', 'autoops'),
      toWikiPageId('service', 'checkout-api'),
      toWikiPageId('team', 'checkout'),
      toWikiPageId('team', 'opex-team'),
    ]);
    for (const page of pages.values()) {
      expect(page.status).toBe('tentative');
      expect(page.sources).toEqual([CONNECTOR]);
      expect(page.evidence?.[0]).toMatchObject({ source: CONNECTOR });
      expect(page.evidence?.[0].url).toMatch(/^https:\/\/acme\.pagerduty\.com\//);
    }
    expect(pages.has(toWikiPageId('service', 'elasticsearch-leadership-escalation'))).toBe(false);
  });

  it('writes nothing on a dry run, and says what it would do', async () => {
    const ownership = createOwnership();
    const { store, raw } = createFakeStore();

    const summary = await run({
      ownership,
      store,
      execute: createFakePagerDuty().execute,
      dryRun: true,
    });

    expect(summary).toMatchObject({ dry_run: true, teams_created: 2, service_pages_created: 2 });
    expect(raw.create).not.toHaveBeenCalled();
    expect(raw.upsert).not.toHaveBeenCalled();
    expect(await ownership.listTeams(request)).toEqual([]);
  });

  it('is safe to run again: nothing new is written the second time', async () => {
    const ownership = createOwnership();
    const { store, raw } = createFakeStore();
    const pagerduty = createFakePagerDuty();
    await run({ ownership, store, execute: pagerduty.execute });
    raw.create.mockClear();
    raw.upsert.mockClear();

    const second = await run({ ownership, store, execute: pagerduty.execute });

    expect(second).toMatchObject({
      teams_created: 0,
      services_linked: 0,
      team_pages_created: 0,
      team_pages_updated: 0,
      service_pages_created: 0,
      service_pages_updated: 0,
      errors: 0,
    });
    expect(raw.create).not.toHaveBeenCalled();
    expect(raw.upsert).not.toHaveBeenCalled();
  });

  it('never rewrites a page that is already there; it adds PagerDuty as a source with a link', async () => {
    const existing: StoredPage = {
      slug: 'checkout-api',
      entity_type: 'service',
      title: 'checkout-api',
      description: 'Checked by a person.',
      content: '## Overview\nWritten and confirmed by a person.',
      status: 'established',
      corroborations: 3,
      sources: ['pagerduty-import'],
    };
    const { store, pages } = createFakeStore({
      [toWikiPageId('service', 'checkout-api')]: existing,
    });

    const summary = await run({
      ownership: createOwnership(),
      store,
      execute: createFakePagerDuty().execute,
    });

    expect(summary.service_pages_updated).toBe(1);
    expect(pages.get(toWikiPageId('service', 'checkout-api'))).toMatchObject({
      status: 'established',
      corroborations: 3,
      content: '## Overview\nWritten and confirmed by a person.',
      sources: ['pagerduty-import', CONNECTOR],
      evidence: [
        {
          source: CONNECTOR,
          label: 'PagerDuty service: checkout-api',
          url: 'https://acme.pagerduty.com/service-directory/S1',
        },
      ],
    });
  });

  it('reports a PagerDuty error as an error, not a partial import', async () => {
    const { store } = createFakeStore();
    await expect(
      run({
        ownership: createOwnership(),
        store,
        execute: async () => ({ status: 'error', message: 'unauthorized' }),
      })
    ).rejects.toBeInstanceOf(PagerDutyRequestError);
  });
});

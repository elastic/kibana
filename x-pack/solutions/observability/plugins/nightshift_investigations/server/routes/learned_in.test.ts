/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { setupWikiStore } from '../wiki/wiki_store_test_utils';
import { listLearnedInRunsRoute } from './learned_in';
import { listWikiPagesRoute } from './list_wiki_pages';

const runsRoute = listLearnedInRunsRoute['GET /internal/nightshift/learned_in'];
const pagesRoute = listWikiPagesRoute['GET /internal/nightshift/wiki/pages'];
const request = httpServerMock.createKibanaRequest();

const scan = {
  kind: 'scan' as const,
  id: 'scan-1',
  label: 'GitHub scan · 9 Dec',
  at: '2026-12-09T10:00:00.000Z',
};
const chat = {
  kind: 'chat' as const,
  id: 'conv-1',
  label: 'Help me find owners',
  at: '2026-12-09T11:00:00.000Z',
};

const setup = async () => {
  const wiki = setupWikiStore();
  const ownership = setupOwnership();
  await wiki.store.create({
    entityType: 'service',
    slug: 'checkout',
    title: 'Checkout',
    content: 'c',
    status: 'tentative',
    learnedIn: scan,
  });
  await wiki.store.create({
    entityType: 'runbook',
    slug: 'restart',
    title: 'Restart',
    content: 'r',
    status: 'tentative',
  });
  await ownership.client.observe(
    request,
    { entity: 'team', name: 'Payments', source: 'agent' },
    { learnedIn: chat }
  );
  const deps = {
    request,
    isWikiEnabled: () => true,
    getWikiPageStore: () => wiki.store,
    ownershipClient: ownership.client,
  };
  return deps;
};

describe('learned in routes', () => {
  it('lists the runs that produced entries, newest first, with search and a limit', async () => {
    const deps = await setup();

    const all = await runsRoute.handler({ ...deps, params: { query: {} } } as never);
    expect(all).toEqual({
      runs: [
        expect.objectContaining({
          id: 'conv-1',
          kind: 'chat',
          count: 1,
          counts: { wiki: 0, teams: 1, services: 0 },
        }),
        expect.objectContaining({ id: 'scan-1', kind: 'scan', count: 1, created: 1 }),
      ],
      total: 2,
    });
    const searched = await runsRoute.handler({
      ...deps,
      params: { query: { query: 'github', limit: 5 } },
    } as never);
    expect(searched.runs.map(({ id }: { id: string }) => id)).toEqual(['scan-1']);
  });

  it('returns Learned in on wiki pages, and narrows the list to one run', async () => {
    const deps = await setup();

    const { pages } = await pagesRoute.handler({ ...deps, params: { query: {} } } as never);
    expect(pages).toHaveLength(2);
    const narrowed = await pagesRoute.handler({
      ...deps,
      params: { query: { learned_in: 'scan-1' } },
    } as never);
    expect(narrowed.pages).toEqual([
      expect.objectContaining({
        title: 'Checkout',
        learned_in: scan,
        learned_in_changes: [{ ...scan, change: 'created' }],
      }),
    ]);
  });
});

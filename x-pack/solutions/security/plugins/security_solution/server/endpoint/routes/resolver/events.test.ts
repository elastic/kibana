/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import type { RuleRegistryPluginStartContract } from '@kbn/rule-registry-plugin/server';

import type { ResolverPaginatedEvents } from '@kbn/security-solution-endpoint-common';
import type { SecuritySolutionRequestHandlerContext } from '../../../types';
import { handleEvents } from './events';
import { PaginationBuilder, urlDecodeCursor } from './utils/pagination';

const LIMIT = 2;

const flatHit = (id: string, timestamp: string) => ({
  _id: `doc-${id}`,
  _index: 'logs-endpoint.events.process-default',
  _source: {
    '@timestamp': timestamp,
    'event.id': id,
    'event.kind': 'event',
    'event.category': 'file',
    'process.entity_id': 'node-1',
  },
});

const pages = [
  [flatHit('e1', '2026-12-01T12:00:03.000Z'), flatHit('e2', '2026-12-01T12:00:02.000Z')],
  [flatHit('e3', '2026-12-01T12:00:01.000Z')],
];

const setup = () => {
  const search = jest.fn();
  pages.forEach((hits) => search.mockResolvedValueOnce({ hits: { hits } }));
  const client = { asCurrentUser: { search } } as unknown as IScopedClusterClient;
  const handler = handleEvents(
    async () =>
      ({
        getRacClientWithRequest: async () => ({ find: jest.fn() }),
      }) as unknown as RuleRegistryPluginStartContract,
    async () => ({ client, cpsRead: false })
  );
  const context = {
    core: Promise.resolve({ uiSettings: { client: { get: jest.fn().mockResolvedValue(false) } } }),
  } as unknown as SecuritySolutionRequestHandlerContext;
  const call = async (afterEvent?: string): Promise<ResolverPaginatedEvents> => {
    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({
      query: { limit: LIMIT, afterEvent },
      body: {
        indexPatterns: ['logs-endpoint.events.process-default'],
        timeRange: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' },
        filter: JSON.stringify({ term: { 'process.entity_id': 'node-1' } }),
      },
    });
    await handler(context, request, response);
    return response.ok.mock.calls[0][0]?.body as ResolverPaginatedEvents;
  };
  return { search, call };
};

describe('handleEvents with flat documents', () => {
  it('builds a cursor with a readable event id from the last event', async () => {
    const { call } = setup();

    const { events, nextEvent } = await call();

    expect(events).toHaveLength(LIMIT);
    expect(nextEvent).not.toBeNull();
    expect(urlDecodeCursor(nextEvent as string, PaginationBuilder.decode)).toEqual({
      timestamp: '2026-12-01T12:00:02.000Z',
      eventID: 'e2',
    });
  });

  it('sends search_after when the cursor is used for the next page', async () => {
    const { search, call } = setup();

    const first = await call();
    const second = await call(first.nextEvent as string);

    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[0][0].body.search_after).toBeUndefined();
    expect(search.mock.calls[1][0].body.search_after).toEqual(['2026-12-01T12:00:02.000Z', 'e2']);
    expect(second.events.map((event) => (event as { _id: string })._id)).toEqual(['doc-e3']);
  });
});

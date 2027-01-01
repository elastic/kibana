/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { NOTIFICATION_DATA_STREAM_NAME } from '../storage/notification_data_stream';
import { UNREAD_COUNT_CAP, UnreadStatusService } from './query_unread_status';
import type { NotificationVisibility } from './visibility';

const visibility: NotificationVisibility = {
  spaceId: 'default',
  profileUid: 'u_caller',
  includeSystem: true,
  deniedTypes: [],
  grantedTypes: [],
};

const setup = (documents: Array<{ notification_id: string; '@timestamp': string }>) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.search.mockResolvedValue({
    hits: { hits: documents.map((source, index) => ({ _id: `doc-${index}`, _source: source })) },
  } as never);

  const logger = loggingSystemMock.createLogger();
  return {
    service: new UnreadStatusService(esClient, logger),
    logger,
    search: esClient.search,
  };
};

describe('UnreadStatusService', () => {
  it('reports unread for a representative newer than the read horizon', async () => {
    const { service } = setup([
      { notification_id: 'new', '@timestamp': '2026-07-20T00:00:00.000Z' },
    ]);

    const result = await service.query(
      { overrides: {}, readAllBefore: '2026-07-15T00:00:00.000Z' },
      visibility
    );

    expect(result).toEqual({ hasUnread: true, unreadCount: 1, capped: false });
  });

  it('reports no unread when the horizon covers everything returned', async () => {
    const { service } = setup([]);

    const result = await service.query(
      { overrides: {}, readAllBefore: '2026-07-15T00:00:00.000Z' },
      visibility
    );

    expect(result).toEqual({ hasUnread: false, unreadCount: 0, capped: false });
  });

  it('prunes to the read horizon, excludes covered overrides and asks only for the count cap', async () => {
    const { service, search } = setup([]);

    await service.query(
      {
        overrides: {
          a: { read: true, markedAt: '2026-07-16T00:00:00.000Z' },
          b: { read: true, markedAt: '2026-07-17T00:00:00.000Z' },
          c: { read: false, markedAt: '2026-07-17T00:00:00.000Z' },
        },
        readAllBefore: '2026-07-15T00:00:00.000Z',
      },
      visibility
    );

    expect(search).toHaveBeenCalledWith({
      index: NOTIFICATION_DATA_STREAM_NAME,
      ignore_unavailable: true,
      query: {
        bool: {
          filter: [
            { range: { '@timestamp': { gt: '2026-07-15T00:00:00.000Z' } } },
            { terms: { space_ids: ['default', '*'] } },
            {
              bool: {
                should: [
                  { term: { profile_uid: 'u_caller' } },
                  { bool: { must_not: { exists: { field: 'profile_uid' } } } },
                ],
                minimum_should_match: 1,
              },
            },
          ],
          must_not: [
            {
              bool: {
                filter: [
                  { term: { notification_id: 'a' } },
                  { range: { '@timestamp': { lte: '2026-07-16T00:00:00.000Z' } } },
                ],
              },
            },
            {
              bool: {
                filter: [
                  { term: { notification_id: 'b' } },
                  { range: { '@timestamp': { lte: '2026-07-17T00:00:00.000Z' } } },
                ],
              },
            },
          ],
        },
      },
      _source: ['notification_id', '@timestamp'],
      collapse: { field: 'notification_id' },
      sort: [{ '@timestamp': 'desc' }, { notification_id: 'asc' }],
      size: UNREAD_COUNT_CAP + 1,
      track_total_hits: false,
    });
  });

  it('only counts notifications newer than the seen marker toward the dot', async () => {
    const { service, search } = setup([]);

    await service.query(
      {
        overrides: {},
        readAllBefore: '2026-07-15T00:00:00.000Z',
        seenBeforeBySpace: { default: '2026-07-17T00:00:00.000Z' },
      },
      visibility
    );

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            filter: expect.arrayContaining([
              { range: { '@timestamp': { gt: '2026-07-17T00:00:00.000Z' } } },
            ]),
          },
        },
      })
    );
  });

  it('ignores the seen marker of another space', async () => {
    const { service, search } = setup([]);

    // The bell was opened in `ops`, not in `default`, where this query runs.
    await service.query(
      {
        overrides: {},
        readAllBefore: '2026-07-15T00:00:00.000Z',
        seenBeforeBySpace: { ops: '2026-07-17T00:00:00.000Z' },
      },
      visibility
    );

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            filter: expect.arrayContaining([
              { range: { '@timestamp': { gt: '2026-07-15T00:00:00.000Z' } } },
            ]),
          },
        },
      })
    );
  });

  it('uses the marker of the space being queried when several are stored', async () => {
    const { service, search } = setup([]);
    const seenBeforeBySpace = {
      default: '2026-07-16T00:00:00.000Z',
      ops: '2026-07-18T00:00:00.000Z',
    };

    await service.query(
      { overrides: {}, readAllBefore: '2026-07-15T00:00:00.000Z', seenBeforeBySpace },
      { ...visibility, spaceId: 'ops' }
    );

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            filter: expect.arrayContaining([
              { range: { '@timestamp': { gt: '2026-07-18T00:00:00.000Z' } } },
            ]),
          },
        },
      })
    );
  });

  it('ignores a seen marker older than the read marker', async () => {
    const { service, search } = setup([]);

    await service.query(
      {
        overrides: {},
        readAllBefore: '2026-07-15T00:00:00.000Z',
        seenBeforeBySpace: { default: '2026-07-10T00:00:00.000Z' },
      },
      visibility
    );

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            filter: expect.arrayContaining([
              { range: { '@timestamp': { gt: '2026-07-15T00:00:00.000Z' } } },
            ]),
          },
        },
      })
    );
  });

  it('asks for the count cap plus one when the user has no overrides', async () => {
    const { service, search } = setup([]);

    await service.query({ overrides: {}, readAllBefore: '2026-07-15T00:00:00.000Z' }, visibility);

    expect(search).toHaveBeenCalledWith(expect.objectContaining({ size: UNREAD_COUNT_CAP + 1 }));
  });

  it('looks past the newest representatives when overrides suppress them', async () => {
    const { service } = setup([
      { notification_id: 'acknowledged', '@timestamp': '2026-07-18T00:00:00.000Z' },
      { notification_id: 'still-unread', '@timestamp': '2026-07-16T00:00:00.000Z' },
    ]);

    const result = await service.query(
      {
        overrides: { acknowledged: { read: true, markedAt: '2026-07-19T00:00:00.000Z' } },
        readAllBefore: '2026-07-15T00:00:00.000Z',
      },
      visibility
    );

    expect(result).toEqual({ hasUnread: true, unreadCount: 1, capped: false });
  });

  it('counts every unread group and stops at the cap', async () => {
    const documents = Array.from({ length: UNREAD_COUNT_CAP + 1 }, (_, index) => ({
      notification_id: `unread-${index}`,
      '@timestamp': '2026-07-20T00:00:00.000Z',
    }));
    const { service } = setup(documents);

    const result = await service.query(
      { overrides: {}, readAllBefore: '2026-07-15T00:00:00.000Z' },
      visibility
    );

    expect(result).toEqual({ hasUnread: true, unreadCount: UNREAD_COUNT_CAP, capped: true });
  });

  it('treats a re-push after its override as unread again', async () => {
    const { service } = setup([
      { notification_id: 're-pushed', '@timestamp': '2026-07-20T00:00:00.000Z' },
    ]);

    const result = await service.query(
      {
        overrides: { 're-pushed': { read: true, markedAt: '2026-07-17T00:00:00.000Z' } },
        readAllBefore: '2026-07-15T00:00:00.000Z',
      },
      visibility
    );

    expect(result).toEqual({ hasUnread: true, unreadCount: 1, capped: false });
  });

  it('reports no unread when every returned representative is overridden as read', async () => {
    const { service } = setup([
      { notification_id: 'acknowledged', '@timestamp': '2026-07-16T00:00:00.000Z' },
    ]);

    const result = await service.query(
      {
        overrides: { acknowledged: { read: true, markedAt: '2026-07-17T00:00:00.000Z' } },
        readAllBefore: '2026-07-15T00:00:00.000Z',
      },
      visibility
    );

    expect(result).toEqual({ hasUnread: false, unreadCount: 0, capped: false });
  });

  it('treats a malformed document as unread rather than hiding the badge', async () => {
    const { service } = setup([{ '@timestamp': '2026-07-20T00:00:00.000Z' } as never]);

    const result = await service.query(
      { overrides: {}, readAllBefore: '2026-07-15T00:00:00.000Z' },
      visibility
    );

    expect(result).toEqual({ hasUnread: true, unreadCount: 1, capped: false });
  });

  it('excludes namespaces the user turned off', async () => {
    const { service, search } = setup([]);

    await service.query({ overrides: {}, readAllBefore: '2026-07-15T00:00:00.000Z' }, visibility, [
      'alerts',
    ]);

    const [request] = search.mock.calls[0];
    expect(request?.query?.bool?.filter).toEqual(
      expect.arrayContaining([{ bool: { must_not: { terms: { namespace: ['alerts'] } } } }])
    );
  });
});

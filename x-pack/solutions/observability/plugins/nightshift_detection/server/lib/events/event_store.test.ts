/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { EventStore, type EngineEvent } from './event_store';

const event: EngineEvent = {
  event_id: 'incident',
  space_id: 'production',
  status: 'active',
  created_at: 60000,
  members: [],
  episode: { id: 'episode', started_at: 60000 },
  title: 'Errors',
  summary: 'The service returns errors.',
  severity: 'medium',
};

describe(EventStore, () => {
  const client = elasticsearchServiceMock.createElasticsearchClient();
  let store: EventStore;

  beforeEach(() => {
    jest.resetAllMocks();
    store = new EventStore(client);
  });

  it('updates the event conditionally and preserves conflicts for the caller', async () => {
    client.create.mockResolvedValue({
      _id: 'incident',
      _index: 'events',
      _primary_term: 1,
      _seq_no: 5,
      _shards: { total: 1, successful: 1, failed: 0 },
      _version: 1,
      result: 'created',
    });
    const version = await store.write(event);
    client.index.mockRejectedValue(
      new errors.ResponseError({
        statusCode: 409,
        body: { error: { type: 'version_conflict_engine_exception' } },
        headers: {},
        warnings: [],
        meta: {} as never,
      })
    );

    await expect(store.write({ ...event, severity: 'high' }, version)).rejects.toMatchObject({
      name: 'StateConflictError',
    });
    expect(client.index).toHaveBeenCalledWith(
      expect.objectContaining({ if_seq_no: 5, if_primary_term: 1 })
    );
    expect(client.indices.create).toHaveBeenCalledTimes(1);
  });

  it('loads episode history and inactive series owners scoped to the requested space', async () => {
    const inactiveEvent = {
      ...event,
      status: 'inactive' as const,
      episode: { ...event.episode, ended_at: 120000 },
      previous_episodes: [
        {
          id: 'closed',
          started_at: 0,
          ended_at: 30000,
          members: [{ group_hash: 'series', first_seen: 10000 }],
        },
      ],
    };
    client.search.mockResolvedValue({
      took: 0,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [{ _index: 'events', _source: inactiveEvent, _seq_no: 3, _primary_term: 2 }],
      },
    });

    await expect(store.read({ spaceId: 'production', series: ['series'] })).resolves.toEqual([
      { event: inactiveEvent, version: { seqNo: 3, primaryTerm: 2 } },
    ]);
    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            filter: [{ term: { space_id: 'production' } }],
            should: [
              { terms: { status: ['active', 'recovering'] } },
              { terms: { 'members.group_hash': ['series'] } },
              { terms: { 'previous_episodes.members.group_hash': ['series'] } },
            ],
            minimum_should_match: 1,
          },
        },
      })
    );
  });
});

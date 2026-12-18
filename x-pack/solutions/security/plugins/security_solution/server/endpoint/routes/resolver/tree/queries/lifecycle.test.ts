/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { LifecycleQuery } from './lifecycle';

describe('LifecycleQuery', () => {
  const schema = {
    id: 'process.entity_id',
    parent: 'process.parent.entity_id',
    ancestry: 'process.Ext.ancestry',
  };

  const createQuery = () =>
    new LifecycleQuery({
      schema,
      indexPatterns: ['logs-endpoint.events.process-*'],
      timeRange: undefined,
      isInternalRequest: false,
    });

  it('does not request _source and asks for the id, parent and ancestry fields', async () => {
    const client = elasticsearchServiceMock.createScopedClusterClient();
    client.asCurrentUser.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { hits: [] },
    });

    await createQuery().search(client, ['node-1']);

    expect(client.asCurrentUser.search).toHaveBeenCalledTimes(1);
    const [request] = client.asCurrentUser.search.mock.calls[0];
    expect(request?.body).toEqual(
      expect.objectContaining({
        _source: false,
        fields: expect.arrayContaining([
          { field: schema.id },
          { field: schema.parent },
          { field: schema.ancestry },
        ]),
      })
    );
  });

  it('skips concrete indices the user cannot read, so an unreadable alerts index does not fail the whole search', async () => {
    const client = elasticsearchServiceMock.createScopedClusterClient();
    client.asCurrentUser.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { hits: [] },
    });

    await createQuery().search(client, ['node-1']);

    const [request] = client.asCurrentUser.search.mock.calls[0];
    expect(request?.ignore_unavailable).toBe(true);
  });

  it('builds its result from the returned fields and ignores a flat _source', async () => {
    const client = elasticsearchServiceMock.createScopedClusterClient();
    client.asCurrentUser.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: {
        hits: [
          {
            _index: 'logs-endpoint.events.process-default',
            _source: { [schema.ancestry]: 'grandparent-1', [schema.id]: 'node-1' },
            fields: {
              [schema.id]: ['node-1'],
              [schema.parent]: ['parent-1'],
              [schema.ancestry]: ['parent-1', 'grandparent-1'],
            },
          },
        ],
      },
    });

    const result = await createQuery().search(client, ['node-1']);

    expect(result).toEqual([
      {
        [schema.id]: ['node-1'],
        [schema.parent]: ['parent-1'],
        [schema.ancestry]: ['parent-1', 'grandparent-1'],
        _index: 'logs-endpoint.events.process-default',
      },
    ]);
  });
});

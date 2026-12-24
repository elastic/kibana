/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { DescendantsQuery } from './descendants';

describe('DescendantsQuery', () => {
  const baseSchema = {
    id: 'process.entity_id',
    parent: 'process.parent.entity_id',
  };
  const ancestryField = 'process.Ext.ancestry';

  const createQuery = (schema: { id: string; parent: string; ancestry?: string }) =>
    new DescendantsQuery({
      schema,
      indexPatterns: ['logs-endpoint.events.process-*'],
      timeRange: undefined,
      isInternalRequest: false,
    });

  const searchAndGetBody = async (schema: { id: string; parent: string; ancestry?: string }) => {
    const client = elasticsearchServiceMock.createScopedClusterClient();
    client.asCurrentUser.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { hits: [] },
    });

    await createQuery(schema).search(client, ['parent-1'], 10);

    expect(client.asCurrentUser.search).toHaveBeenCalledTimes(1);
    const [request] = client.asCurrentUser.search.mock.calls[0];
    return request?.body;
  };

  describe('with an ancestry field', () => {
    it('does not request _source', async () => {
      const body = await searchAndGetBody({ ...baseSchema, ancestry: ancestryField });

      expect(body).toEqual(expect.objectContaining({ _source: false }));
    });

    it('requests the id, parent and ancestry fields through the fields API', async () => {
      const body = await searchAndGetBody({ ...baseSchema, ancestry: ancestryField });

      expect(body).toEqual(
        expect.objectContaining({
          fields: expect.arrayContaining([
            { field: baseSchema.id },
            { field: baseSchema.parent },
            { field: ancestryField },
            ancestryField,
          ]),
        })
      );
    });
  });

  describe('without an ancestry field', () => {
    it('does not request _source', async () => {
      const body = await searchAndGetBody(baseSchema);

      expect(body).toEqual(expect.objectContaining({ _source: false }));
    });

    it('requests only the timestamp, id and parent fields, and no ancestry', async () => {
      const body = await searchAndGetBody(baseSchema);

      expect(body).toEqual(
        expect.objectContaining({
          fields: [{ field: '@timestamp' }, { field: baseSchema.id }, { field: baseSchema.parent }],
        })
      );
    });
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
            _source: { [ancestryField]: 'parent-1', [baseSchema.id]: 'child-1' },
            fields: {
              [baseSchema.id]: ['child-1'],
              [baseSchema.parent]: ['parent-1'],
              [ancestryField]: ['parent-1'],
            },
          },
        ],
      },
    });

    const result = await createQuery({ ...baseSchema, ancestry: ancestryField }).search(
      client,
      ['parent-1'],
      10
    );

    expect(result).toEqual([
      {
        [baseSchema.id]: ['child-1'],
        [baseSchema.parent]: ['parent-1'],
        [ancestryField]: ['parent-1'],
        _index: 'logs-endpoint.events.process-default',
      },
    ]);
  });

  it.each([
    ['with an ancestry field', { ...baseSchema, ancestry: ancestryField }],
    ['without an ancestry field', baseSchema],
  ])(
    'skips concrete indices the user cannot read, so an unreadable alerts index does not fail the whole search (%s)',
    async (_label, schema) => {
      const client = elasticsearchServiceMock.createScopedClusterClient();
      client.asCurrentUser.search.mockResolvedValue({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: { hits: [] },
      });

      await createQuery(schema).search(client, ['parent-1'], 10);

      const [request] = client.asCurrentUser.search.mock.calls[0];
      expect(request?.ignore_unavailable).toBe(true);
    }
  );
});

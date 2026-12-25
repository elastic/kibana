/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClient } from '@kbn/core/server';
import { EsQueryResourceClient } from './es_query_resource_client';

class TestResourceClient extends EsQueryResourceClient<{ id: string }, { items: [] }, object> {
  constructor(esClient: ElasticsearchClient) {
    super(esClient, '/_query/thing', '/_query/thing/{id}');
  }
}

describe('EsQueryResourceClient', () => {
  const setup = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.transport.request.mockResolvedValue({});
    return { esClient, client: new TestResourceClient(esClient) };
  };

  it('lists resources at the list path', async () => {
    const { esClient, client } = setup();
    await client.getAll();
    expect(esClient.transport.request).toHaveBeenCalledWith({
      method: 'GET',
      path: '/_query/thing',
    });
  });

  it('gets, puts and deletes a resource at its encoded id path', async () => {
    const { esClient, client } = setup();
    const body = { description: 'd' };

    await client.get('a/b');
    await client.put('a/b', body);
    await client.delete('a/b');

    expect(esClient.transport.request.mock.calls).toEqual([
      [{ method: 'GET', path: '/_query/thing/a%2Fb' }],
      [{ method: 'PUT', path: '/_query/thing/a%2Fb', body }],
      [{ method: 'DELETE', path: '/_query/thing/a%2Fb' }],
    ]);
  });
});

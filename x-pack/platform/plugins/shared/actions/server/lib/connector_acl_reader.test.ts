/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { createConnectorAclReader } from './connector_acl_reader';

const doc = (id: string, source: Record<string, unknown>) => ({
  _index: '.kibana_alerting_cases',
  _id: `action:${id}`,
  found: true,
  _source: { type: 'action', namespaces: ['default'], ...source },
});

describe('createConnectorAclReader', () => {
  const setup = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    return { esClient, read: createConnectorAclReader({ esClient }) };
  };

  it('reads raw IDs and limits the source', async () => {
    const { esClient, read } = setup();
    esClient.mget.mockResponse({ docs: [] });

    await read({ spaceId: 'default', ids: ['a', 'b'] });

    expect(esClient.mget).toHaveBeenCalledWith({
      index: '.kibana_alerting_cases',
      ids: ['action:a', 'action:b'],
      _source: ['type', 'namespaces', 'acl', 'acl.*'],
    });
  });

  it('skips a document of another space', async () => {
    const { esClient, read } = setup();
    esClient.mget.mockResponse({ docs: [doc('a', { namespaces: ['other'] })] });

    const acls = await read({ spaceId: 'default', ids: ['a'] });

    expect(acls.has('a')).toBe(false);
  });

  it('skips a document of another type', async () => {
    const { esClient, read } = setup();
    esClient.mget.mockResponse({ docs: [doc('a', { type: 'rule' })] });

    const acls = await read({ spaceId: 'default', ids: ['a'] });

    expect(acls.has('a')).toBe(false);
  });

  it('gives undefined for a connector without an ACL', async () => {
    const { esClient, read } = setup();
    esClient.mget.mockResponse({ docs: [doc('a', {})] });

    const acls = await read({ spaceId: 'default', ids: ['a'] });

    expect(acls.has('a')).toBe(true);
    expect(acls.get('a')).toBeUndefined();
  });

  it('reads an ACL and dotted root keys', async () => {
    const { esClient, read } = setup();
    esClient.mget.mockResponse({
      docs: [
        doc('a', { acl: { general: { access: 'use' } } }),
        doc('b', { 'acl.general.access': 'none' }),
      ],
    });

    const acls = await read({ spaceId: 'default', ids: ['a', 'b'] });

    expect(acls.get('a')?.general.access).toEqual(['use']);
    expect(acls.get('b')?.general.access).toEqual(['none']);
  });

  it('has no entry for a missing document', async () => {
    const { esClient, read } = setup();
    esClient.mget.mockResponse({
      docs: [{ _index: '.kibana_alerting_cases', _id: 'action:a', found: false }],
    });

    const acls = await read({ spaceId: 'default', ids: ['a'] });

    expect(acls.size).toBe(0);
  });

  it('throws on an item error', async () => {
    const { esClient, read } = setup();
    esClient.mget.mockResponse({
      docs: [
        {
          _index: '.kibana_alerting_cases',
          _id: 'action:a',
          error: { type: 'shard_failure', reason: 'boom' },
        },
      ],
    });

    await expect(read({ spaceId: 'default', ids: ['a'] })).rejects.toThrow('shard_failure');
  });

  it('throws on a request error', async () => {
    const { esClient, read } = setup();
    esClient.mget.mockRejectedValue(new Error('down'));

    await expect(read({ spaceId: 'default', ids: ['a'] })).rejects.toThrow('down');
  });

  it('makes no request for an empty list', async () => {
    const { esClient, read } = setup();

    await expect(read({ spaceId: 'default', ids: [] })).resolves.toEqual(new Map());
    expect(esClient.mget).not.toHaveBeenCalled();
  });
});

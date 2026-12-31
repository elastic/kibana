/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { createConnectorAclReader } from './connector_acl_reader';

const doc = (
  id: string,
  overrides: { type?: string; namespaces?: string[]; source?: Record<string, unknown> } = {}
) => ({
  _index: '.kibana_alerting_cases',
  _id: `action:${id}`,
  found: true as const,
  _source: {
    type: overrides.type ?? 'action',
    namespaces: overrides.namespaces ?? ['default'],
    ...overrides.source,
  },
});

describe('createConnectorAclReader', () => {
  const setup = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    return { esClient, readConnectorAcls: createConnectorAclReader({ esClient }) };
  };

  it('reads raw IDs and selects only the type, the spaces, and the ACL fields', async () => {
    const { esClient, readConnectorAcls } = setup();
    esClient.mget.mockResponse({ docs: [doc('a'), doc('b')] });

    await readConnectorAcls({ spaceId: 'default', ids: ['a', 'b'] });

    expect(esClient.mget).toHaveBeenCalledWith({
      index: '.kibana_alerting_cases',
      ids: ['action:a', 'action:b'],
      _source: ['type', 'namespaces', 'acl', 'acl.*'],
    });
  });

  it('makes no request for an empty list', async () => {
    const { esClient, readConnectorAcls } = setup();

    await expect(readConnectorAcls({ spaceId: 'default', ids: [] })).resolves.toEqual(new Map());
    expect(esClient.mget).not.toHaveBeenCalled();
  });

  it('returns the ACL of a connector, and undefined for a connector without one', async () => {
    const { esClient, readConnectorAcls } = setup();
    esClient.mget.mockResponse({
      docs: [
        doc('with-acl', {
          source: {
            acl: {
              version: 1,
              owner: { type: 'user', id: 'u1' },
              general: { access: 'none' },
            },
          },
        }),
        doc('without-acl'),
      ],
    });

    const acls = await readConnectorAcls({ spaceId: 'default', ids: ['with-acl', 'without-acl'] });

    expect(acls.get('with-acl')).toMatchObject({
      owner: { type: ['user'], id: ['u1'] },
      general: { access: ['none'] },
    });
    expect(acls.has('without-acl')).toBe(true);
    expect(acls.get('without-acl')).toBeUndefined();
  });

  it('reads dotted root keys', async () => {
    const { esClient, readConnectorAcls } = setup();
    esClient.mget.mockResponse({
      docs: [doc('dotted', { source: { 'acl.general.access': 'use', 'acl.owner.id': 'u1' } })],
    });

    const acls = await readConnectorAcls({ spaceId: 'default', ids: ['dotted'] });

    expect(acls.get('dotted')).toMatchObject({
      general: { access: ['use'] },
      owner: { id: ['u1'] },
    });
  });

  it('leaves out a missing document, a document of another space, and a document of another type', async () => {
    const { esClient, readConnectorAcls } = setup();
    esClient.mget.mockResponse({
      docs: [
        { _index: '.kibana_alerting_cases', _id: 'action:missing', found: false },
        doc('other-space', { namespaces: ['other'] }),
        doc('other-type', { type: 'alert' }),
        doc('ok'),
      ],
    });

    const acls = await readConnectorAcls({
      spaceId: 'default',
      ids: ['missing', 'other-space', 'other-type', 'ok'],
    });

    expect([...acls.keys()]).toEqual(['ok']);
  });

  it('throws when an item fails', async () => {
    const { esClient, readConnectorAcls } = setup();
    esClient.mget.mockResponse({
      docs: [
        {
          _index: '.kibana_alerting_cases',
          _id: 'action:a',
          error: { type: 'es_rejected_execution_exception', reason: 'rejected' },
        },
      ],
    });

    await expect(readConnectorAcls({ spaceId: 'default', ids: ['a'] })).rejects.toThrow(
      /Failed to read the access control list/
    );
  });

  it('throws when the request fails', async () => {
    const { esClient, readConnectorAcls } = setup();
    esClient.mget.mockRejectedValue(new Error('boom'));

    await expect(readConnectorAcls({ spaceId: 'default', ids: ['a'] })).rejects.toThrow('boom');
  });
});

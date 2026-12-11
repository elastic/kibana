/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { relationshipArraysIndex } from './relationship_arrays';

const INDEX = '.entities.v2.latest.security_default';

const withMappedKinds = (kinds: string[]) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.indices.getFieldMapping.mockResolvedValue({
    [INDEX]: {
      mappings: Object.fromEntries(
        kinds.map((kind) => [`entity.relationships.${kind}.ids`, { full_name: '', mapping: {} }])
      ),
    },
  });
  return esClient;
};

describe('relationshipArraysIndex', () => {
  it('searches only the kinds the index maps, and picks the asked-for targets out of each array', async () => {
    const esClient = withMappedKinds(['member_of', 'local_admin']);
    const { chunkSize, query, docvalueFields, relationshipsIn } = await relationshipArraysIndex(
      esClient,
      INDEX,
      ['member_of', 'local_admin', 'can_assume']
    );

    // Each kind's terms query repeats the targets, so two kinds halve the targets a search carries.
    expect(chunkSize).toBe(32_768);
    expect(docvalueFields).toEqual([
      'entity.id',
      'entity.relationships.member_of.ids',
      'entity.relationships.local_admin.ids',
    ]);
    expect(query(['group:a'])).toEqual({
      bool: {
        filter: [
          {
            bool: {
              should: [
                { terms: { 'entity.relationships.member_of.ids': ['group:a'] } },
                { terms: { 'entity.relationships.local_admin.ids': ['group:a'] } },
              ],
              minimum_should_match: 1,
            },
          },
        ],
      },
    });
    expect(
      relationshipsIn(
        {
          'entity.id': ['user:alice'],
          'entity.relationships.member_of.ids': ['group:a', 'group:b'],
          'entity.relationships.local_admin.ids': ['host:x'],
        },
        new Set(['group:a', 'host:x'])
      )
    ).toEqual([
      { entityId: 'user:alice', kind: 'member_of', targetEntityId: 'group:a' },
      { entityId: 'user:alice', kind: 'local_admin', targetEntityId: 'host:x' },
    ]);
  });

  it('matches nothing when the index maps none of the kinds', async () => {
    const { query, queryAll } = await relationshipArraysIndex(withMappedKinds([]), INDEX, [
      'member_of',
    ]);

    expect(query(['group:a'])).toEqual({ match_none: {} });
    expect(queryAll).toEqual({ match_none: {} });
  });

  it('reads the whole graph from every entity, since one without relationships gives none', async () => {
    const { queryAll, relationshipsIn } = await relationshipArraysIndex(
      withMappedKinds(['member_of', 'local_admin']),
      INDEX,
      ['member_of', 'local_admin']
    );

    // Not a filter on the entities holding an array: that made each page ten times slower.
    expect(queryAll).toEqual({ match_all: {} });
    expect(relationshipsIn({ 'entity.id': ['bucket:lonely'] })).toEqual([]);
    expect(
      relationshipsIn({
        'entity.id': ['user:alice'],
        'entity.relationships.member_of.ids': ['group:a', 'group:b'],
      })
    ).toEqual([
      { entityId: 'user:alice', kind: 'member_of', targetEntityId: 'group:a' },
      { entityId: 'user:alice', kind: 'member_of', targetEntityId: 'group:b' },
    ]);
  });
});

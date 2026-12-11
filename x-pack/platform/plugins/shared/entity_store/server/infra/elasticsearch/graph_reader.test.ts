/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchRequest } from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { GraphSearch } from '../../domain/relationships/types';
import { edgesIndex } from './edges';
import { graphReader, openEntityRowsReader } from './graph_reader';
import { relationshipArraysIndex } from './relationship_arrays';
import { RelationshipsIndexNotFoundError } from './relationships_reader';

const ENTITIES = '.entities.v2.latest.security_default';

type Fields = Record<string, unknown[]>;

/**
 * An Elasticsearch that holds `documents` per slice and returns them `pageSize` at a time. The
 * reader asks for pages of 10,000, so a full page here is one of exactly `pageSize` documents
 * padded to look full: the test passes its own page size through the number of hits it returns.
 */
const elasticsearchWith = (bySlice: Fields[][]) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.openPointInTime.mockResolvedValue({
    id: 'pit-1',
    _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
  });
  esClient.closePointInTime.mockResolvedValue({ succeeded: true, num_freed: 1 });
  const requests: SearchRequest[] = [];
  esClient.search.mockImplementation(async (request) => {
    const search = request as SearchRequest;
    requests.push(search);
    const slice = Number(search.slice?.id ?? 0);
    const from = search.search_after ? Number(search.search_after[0]) : 0;
    const documents = bySlice[slice] ?? [];
    const size = search.size ?? 0;
    const hits = documents.slice(from, from + size).map((fields, at) => ({
      _index: 'i',
      _id: `${slice}-${from + at}`,
      fields,
      sort: [from + at + 1],
    }));
    return {
      took: 3,
      timed_out: false,
      pit_id: 'pit-2',
      _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
      hits: { hits },
    };
  });
  return { esClient, requests };
};

const options = (requestsInFlight: number, onSearch?: (search: GraphSearch) => void) => ({
  format: 'edges' as const,
  kinds: ['member_of'],
  requestsInFlight,
  signal: new AbortController().signal,
  onSearch,
});

const all = async <T>(pages: AsyncIterable<readonly T[]>): Promise<T[]> => {
  const out: T[] = [];
  for await (const page of pages) out.push(...page);
  return out;
};

describe('graphReader', () => {
  it('reads every entity with its sub type and criticality, from doc values of one point in time', async () => {
    const { esClient, requests } = elasticsearchWith([
      [
        {
          'entity.id': ['user:alice'],
          'entity.sub_type': ['okta_user'],
        },
        {
          'entity.id': ['arn:aws:s3:::crown'],
          'entity.sub_type': ['bucket'],
          'asset.criticality': ['extreme_impact'],
        },
        // No entity id: not a node of the graph.
        { 'entity.sub_type': ['host'] },
      ],
    ]);
    const reader = graphReader(
      esClient,
      ENTITIES,
      edgesIndex('default', ['member_of']),
      options(1)
    );

    expect(await all(reader.entities())).toEqual([
      { entityId: 'user:alice', subType: 'okta_user' },
      { entityId: 'arn:aws:s3:::crown', subType: 'bucket', criticality: 'extreme_impact' },
    ]);
    expect(esClient.openPointInTime).toHaveBeenCalledWith(
      { index: ENTITIES, keep_alive: '5m' },
      expect.anything()
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({
      size: 10_000,
      track_total_hits: false,
      _source: false,
      docvalue_fields: ['entity.id', 'entity.sub_type', 'asset.criticality'],
      query: { match_all: {} },
      pit: { id: 'pit-1', keep_alive: '5m' },
      sort: ['_shard_doc'],
    });
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit-2' });
  });

  it('reads every relationship of the kinds, one slice per request in flight', async () => {
    const edge = (src: string, dst: string): Fields => ({
      src: [src],
      kind: ['member_of'],
      dst: [dst],
    });
    const { esClient, requests } = elasticsearchWith([
      [edge('user:alice', 'group:a')],
      [edge('user:bob', 'group:a'), edge('group:a', 'group:b')],
    ]);
    const searches: GraphSearch[] = [];
    const reader = graphReader(
      esClient,
      ENTITIES,
      edgesIndex('default', ['member_of']),
      options(2, (search) => searches.push(search))
    );

    const relationships = await all(reader.relationships());
    expect(relationships).toHaveLength(3);
    expect(relationships).toEqual(
      expect.arrayContaining([
        { entityId: 'user:alice', kind: 'member_of', targetEntityId: 'group:a' },
        { entityId: 'user:bob', kind: 'member_of', targetEntityId: 'group:a' },
        { entityId: 'group:a', kind: 'member_of', targetEntityId: 'group:b' },
      ])
    );
    expect(esClient.openPointInTime).toHaveBeenCalledWith(
      { index: 'entities-edges-default', keep_alive: '5m' },
      expect.anything()
    );
    expect(requests.map(({ slice }) => slice)).toEqual([
      { id: '0', max: 2 },
      { id: '1', max: 2 },
    ]);
    expect(requests[0].query).toEqual({ bool: { filter: [{ terms: { kind: ['member_of'] } }] } });
    expect(searches).toEqual([
      expect.objectContaining({ read: 'relationships', tookMs: 3, documents: 1 }),
      expect.objectContaining({ read: 'relationships', tookMs: 3, documents: 2 }),
    ]);
  });

  it('pages a slice to its end with search_after', async () => {
    const entities = Array.from({ length: 10_001 }, (_, i): Fields => ({
      'entity.id': [`host:${i}`],
    }));
    const { esClient, requests } = elasticsearchWith([entities]);
    const reader = graphReader(esClient, ENTITIES, edgesIndex('default', []), options(1));

    expect(await all(reader.entities())).toHaveLength(10_001);
    expect(requests.map((request) => request.search_after)).toEqual([undefined, [10_000]]);
    // The second page carries the point in time id the first answer gave.
    expect(requests[1].pit).toEqual({ id: 'pit-2', keep_alive: '5m' });
  });

  it('closes its point in time when the caller stops early', async () => {
    const entities = Array.from({ length: 10_001 }, (_, i): Fields => ({
      'entity.id': [`host:${i}`],
    }));
    const { esClient } = elasticsearchWith([entities]);
    const reader = graphReader(esClient, ENTITIES, edgesIndex('default', []), options(1));

    for await (const page of reader.entities()) {
      expect(page).toHaveLength(10_000);
      break;
    }
    expect(esClient.closePointInTime).toHaveBeenCalledTimes(1);
  });

  it('counts the entities, and says so when an index is missing', async () => {
    const { esClient } = elasticsearchWith([]);
    esClient.count.mockResolvedValue({
      count: 42,
      _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
    });
    esClient.openPointInTime.mockRejectedValue({ meta: { statusCode: 404 } });
    const reader = graphReader(
      esClient,
      ENTITIES,
      edgesIndex('default', ['member_of']),
      options(1)
    );

    expect(await reader.countEntities()).toBe(42);
    await expect(all(reader.relationships())).rejects.toThrow(RelationshipsIndexNotFoundError);
  });
});

describe('openEntityRowsReader', () => {
  const entity = (id: string, memberOf: string[] = [], canRead: string[] = []): Fields => ({
    'entity.id': [id],
    ...(memberOf.length > 0 && { 'entity.relationships.member_of.ids': memberOf }),
    ...(canRead.length > 0 && { 'entity.relationships.can_read.ids': canRead }),
  });

  const open = async (documents: Fields[]) => {
    const { esClient, requests } = elasticsearchWith([documents]);
    esClient.indices.getFieldMapping.mockResolvedValue({
      [ENTITIES]: {
        mappings: {
          'entity.relationships.member_of.ids': { full_name: '', mapping: {} },
          'entity.relationships.can_read.ids': { full_name: '', mapping: {} },
        },
      },
    });
    const arrays = await relationshipArraysIndex(esClient, ENTITIES, [
      'member_of',
      'can_read',
      'local_admin',
    ]);
    const opened = await openEntityRowsReader(esClient, ENTITIES, arrays, {
      kinds: ['member_of', 'can_read', 'local_admin'],
      signal: new AbortController().signal,
    });
    return { esClient, requests, ...opened };
  };

  it('gives each entity with every relationship its arrays hold, kind by kind', async () => {
    const { reader, requests } = await open([
      entity('user:alice', ['group:a', 'group:b'], ['bucket:x']),
      entity('group:a'),
    ]);

    expect(await all(reader.rows(false))).toEqual([
      {
        entityId: 'user:alice',
        targetEntityIds: ['group:a', 'group:b', 'bucket:x'],
        kinds: ['member_of', 'member_of', 'can_read'],
      },
      { entityId: 'group:a', targetEntityIds: [], kinds: [] },
    ]);
    // Every entity is read, with or without relationships, one request at a time and unsliced.
    expect(requests[0]).toMatchObject({
      query: { match_all: {} },
      docvalue_fields: [
        'entity.id',
        'entity.relationships.member_of.ids',
        'entity.relationships.can_read.ids',
      ],
      sort: ['_shard_doc'],
    });
    expect(requests[0].slice).toBeUndefined();
  });

  it('reads the ids alone when asked, in the same order, from one point in time until closed', async () => {
    const { reader, close, esClient, requests } = await open([
      entity('user:alice', ['group:a']),
      entity('group:a'),
    ]);

    const ids = (await all(reader.rows(true))).map(({ entityId }) => entityId);
    const again = (await all(reader.rows(false))).map(({ entityId }) => entityId);
    expect(ids).toEqual(['user:alice', 'group:a']);
    expect(again).toEqual(ids);
    expect(requests[0].docvalue_fields).toEqual(['entity.id']);
    expect(esClient.openPointInTime).toHaveBeenCalledTimes(1);
    expect(esClient.closePointInTime).not.toHaveBeenCalled();
    await close();
    expect(esClient.closePointInTime).toHaveBeenCalledTimes(1);
  });
});

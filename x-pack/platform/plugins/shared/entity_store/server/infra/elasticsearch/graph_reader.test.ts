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
 * `answer` runs before a search is answered, so a test can make a slice slow or make it fail.
 */
const elasticsearchWith = (
  bySlice: Fields[][],
  answer: (search: SearchRequest) => Promise<void> = async () => {}
) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.openPointInTime.mockResolvedValue({
    id: 'pit-1',
    _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
  });
  esClient.closePointInTime.mockResolvedValue({ succeeded: true, num_freed: 1 });
  const requests: SearchRequest[] = [];
  const inFlight = { now: 0, most: 0 };
  esClient.search.mockImplementation(async (request) => {
    const search = request as SearchRequest;
    requests.push(search);
    inFlight.now++;
    inFlight.most = Math.max(inFlight.most, inFlight.now);
    try {
      await answer(search);
    } finally {
      inFlight.now--;
    }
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
  return { esClient, requests, inFlight };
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

  const open = async (bySlice: Fields[][], answer?: (search: SearchRequest) => Promise<void>) => {
    const { esClient, requests, inFlight } = elasticsearchWith(bySlice, answer);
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
      requestsInFlight: bySlice.length,
      signal: new AbortController().signal,
    });
    return { esClient, requests, inFlight, ...opened };
  };

  /** `count` entities named `<name>:<i>`, each a member of one group. */
  const entities = (name: string, count: number): Fields[] =>
    Array.from({ length: count }, (_, i) => entity(`${name}:${i}`, [`group:${name}`]));

  const idsOf = async (pages: AsyncIterable<ReadonlyArray<{ entityId: string }>>) =>
    (await all(pages)).map(({ entityId }) => entityId);

  const sliceOf = (search: SearchRequest): number => Number(search.slice?.id ?? 0);

  it('gives each entity with every relationship its arrays hold, kind by kind', async () => {
    const { reader, requests } = await open([
      [entity('user:alice', ['group:a', 'group:b'], ['bucket:x']), entity('group:a')],
    ]);

    expect(await all(reader.rows(false))).toEqual([
      {
        entityId: 'user:alice',
        targetEntityIds: ['group:a', 'group:b', 'bucket:x'],
        kinds: ['member_of', 'member_of', 'can_read'],
      },
      { entityId: 'group:a', targetEntityIds: [], kinds: [] },
    ]);
    // Every entity is read, with or without relationships. One request in flight: no slices.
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
      [entity('user:alice', ['group:a']), entity('group:a')],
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

  it('reads one slice per request in flight and hands their pages on in turn', async () => {
    const { reader, requests, inFlight } = await open([
      entities('a', 10_001),
      entities('b', 2),
      entities('c', 10_000),
    ]);

    const ids = await idsOf(reader.rows(false));
    // A turn takes each slice's next page; a slice that ended is passed over. Slice c's first
    // page is full, so it has a second, empty one.
    expect(ids).toEqual([
      ...entities('a', 10_000).map((fields) => fields['entity.id'][0]),
      'b:0',
      'b:1',
      ...entities('c', 10_000).map((fields) => fields['entity.id'][0]),
      'a:10000',
    ]);
    expect(requests.map(({ slice, search_after: searchAfter }) => [slice, searchAfter])).toEqual([
      [{ id: '0', max: 3 }, undefined],
      [{ id: '1', max: 3 }, undefined],
      [{ id: '2', max: 3 }, undefined],
      [{ id: '0', max: 3 }, [10_000]],
      [{ id: '2', max: 3 }, [10_000]],
    ]);
    expect(inFlight.most).toBe(3);
  });

  it('gives the same order on every read, however the answers arrive', async () => {
    let slowSlice = 0;
    const { reader, inFlight } = await open(
      [entities('a', 10_001), entities('b', 10_001), entities('c', 3)],
      async (search) => {
        if (sliceOf(search) === slowSlice) await new Promise((resolve) => setTimeout(resolve, 20));
      }
    );

    const ids = await idsOf(reader.rows(true));
    slowSlice = 2;
    const again = await idsOf(reader.rows(false));
    slowSlice = 1;
    const andAgain = await idsOf(reader.rows(false));

    expect(ids).toHaveLength(20_005);
    expect(ids.slice(0, 2)).toEqual(['a:0', 'a:1']);
    expect(again).toEqual(ids);
    expect(andAgain).toEqual(ids);
    // Never more than one request for each slice.
    expect(inFlight.most).toBe(3);
  });

  it('keeps one request in flight for each slice, and a page at most waiting for its turn', async () => {
    const perSlice = new Map<number, { now: number; most: number }>();
    const { reader, requests } = await open(
      [entities('a', 20_001), entities('b', 20_001)],
      async (search) => {
        const slice = sliceOf(search);
        const count = perSlice.get(slice) ?? { now: 0, most: 0 };
        perSlice.set(slice, count);
        count.now++;
        count.most = Math.max(count.most, count.now);
        await new Promise((resolve) => setTimeout(resolve, 1));
        count.now--;
      }
    );

    let pages = 0;
    for await (const page of reader.rows(false)) {
      pages++;
      // A slice's next page is asked for when its last one is taken, not before: with this page
      // taken, at most one more page of each slice has been asked for.
      expect(requests.length).toBeLessThanOrEqual(pages + 2);
      expect(page.length).toBeGreaterThan(0);
    }
    expect(pages).toBe(6);
    expect([...perSlice.values()].map(({ most }) => most)).toEqual([1, 1]);
  });

  it('throws when a slice fails, and lets the other requests settle', async () => {
    let settled = 0;
    const { reader, close, esClient } = await open(
      [entities('a', 3), entities('b', 3), entities('c', 3)],
      async (search) => {
        if (sliceOf(search) === 0) throw new Error('slice 0 failed');
        await new Promise((resolve) => setTimeout(resolve, 20));
        settled++;
      }
    );

    await expect(all(reader.rows(false))).rejects.toThrow('slice 0 failed');
    // The other two slices' requests were in flight when the first slice's turn came.
    expect(settled).toBe(2);
    // The point in time is the reader's, closed by close alone.
    expect(esClient.closePointInTime).not.toHaveBeenCalled();
    await close();
    expect(esClient.closePointInTime).toHaveBeenCalledTimes(1);
  });

  it("throws a slice's failure when its turn comes, never as a rejection nobody handles", async () => {
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const { reader } = await open([entities('a', 3), entities('b', 3)], async (search) => {
        // Slice 1 fails at once, while slice 0's turn is still waiting for its answer.
        if (sliceOf(search) === 1) throw new Error('slice 1 failed');
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      const read: string[] = [];
      await expect(
        (async () => {
          for await (const page of reader.rows(false))
            read.push(...page.map((row) => row.entityId));
        })()
      ).rejects.toThrow('slice 1 failed');
      expect(read).toEqual(['a:0', 'a:1', 'a:2']);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('lets requests in flight settle when the caller stops early', async () => {
    let settled = 0;
    const { reader } = await open([entities('a', 10_001), entities('b', 10_001)], async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      settled++;
    });

    for await (const page of reader.rows(false)) {
      expect(page).toHaveLength(10_000);
      break;
    }
    // Slice b's first page, and slice a's second, asked for when its first was taken.
    expect(settled).toBe(3);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { MAX_KI_CONNECTIONS } from '../../common/constants';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import type { KiDocument } from '../../common/http_api/knowledge_indicators';
import type { FindKiConnectionsOptions } from './ki_connections';
import { findKiConnections } from './ki_connections';

const DEST: AiIndexDest = { type: 'data_stream', value: 'ai-index-ds-sample' };
const BACKING_INDEX = '.ds-ai-index-ds-sample-000002';
const OLDER_BACKING_INDEX = '.ds-ai-index-ds-sample-000001';

const DELETED: Pick<KiDocument, 'governance'> = {
  governance: { lifecycle: { status: 'deleted' } },
};
const HIDDEN: Pick<KiDocument, 'permissions'> = {
  permissions: { kibana: { privileges: [{ space: 'other-space' }] } },
};

const searchResponse = (hits: estypes.SearchHit[]): estypes.SearchResponse => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: { hits },
});

const relationship = ({
  id,
  from,
  relation,
  to,
  ...rest
}: {
  id: string;
  from: string;
  relation: string;
  to: string;
} & Pick<KiDocument, 'type' | 'governance' | 'permissions'>): KiDocument => ({
  id,
  type: 'memory.relationship',
  title: `${from} ${relation} ${to}`,
  attributes: { 'relationship.relation': relation },
  references: [
    { uri: `ki://${from}`, relation: 'relates_to' },
    { uri: `ki://${to}`, relation: 'relates_to' },
  ],
  ...rest,
});

const revision = (
  document: KiDocument,
  { _id = `${document.id}-rev`, _index = BACKING_INDEX, sort = [100] } = {}
): estypes.SearchHit<KiDocument> => ({ _id, _index, sort, _source: document });

const collapsed = (revisions: estypes.SearchHit<KiDocument>[]): estypes.SearchHit => ({
  _id: `collapsed-${revisions[0]?._source?.id}`,
  _index: revisions[0]?._index ?? BACKING_INDEX,
  inner_hits: { revisions: { hits: { hits: revisions } } },
});

const single = (document: KiDocument) => collapsed([revision(document)]);

const end = (
  id: string,
  { title, type }: { title?: string; type?: string } = {}
): estypes.SearchHit => collapsed([revision({ id, title, type }, { _id: id, sort: [1] })]);

const supplies = (i: number, overrides: Partial<Parameters<typeof relationship>[0]> = {}) =>
  relationship({
    id: `rel-${i}`,
    from: 'entity-a',
    relation: 'supplies',
    to: `entity-${i}`,
    ...overrides,
  });

describe('findKiConnections', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggingSystemMock.createLogger();
  });

  const find = (options: Partial<FindKiConnectionsOptions> = {}) =>
    findKiConnections(esClient, {
      dest: DEST,
      spaceId: 'default',
      kiId: 'entity-a',
      logger,
      ...options,
    });

  const queue = (relationships: estypes.SearchHit[], ends?: estypes.SearchHit[]) => {
    esClient.search.mockResolvedValueOnce(searchResponse(relationships));
    if (ends !== undefined) {
      esClient.search.mockResolvedValueOnce(searchResponse(ends));
    }
  };

  it('returns no connections without an end lookup when nothing links the KI', async () => {
    queue([]);

    expect(await find()).toEqual({ connections: [], truncated: false });
    expect(esClient.search).toHaveBeenCalledTimes(1);
  });

  it('finds the current revision of each linking relationship and resolves the other ends', async () => {
    const current = supplies(1, { to: 'entity-b' });
    queue(
      [
        collapsed([
          revision(current, { _id: 'rel-1-new', sort: [200] }),
          revision(
            { ...current, title: 'stale' },
            { _id: 'rel-1-old', _index: OLDER_BACKING_INDEX, sort: [100] }
          ),
        ]),
        single(relationship({ id: 'rel-2', from: 'entity-c', relation: 'hosts', to: 'entity-a' })),
      ],
      [end('entity-b', { title: 'B', type: 'entity.service' }), end('entity-c', { title: 'C' })]
    );

    const result = await find();

    const [search] = esClient.search.mock.calls[0];
    expect(search).toEqual(
      expect.objectContaining({
        index: DEST.value,
        size: MAX_KI_CONNECTIONS + 1,
        query: {
          bool: {
            filter: [
              { term: { type: 'memory.relationship' } },
              { term: { 'references.uri': 'ki://entity-a' } },
            ],
          },
        },
        collapse: expect.objectContaining({ field: 'id' }),
      })
    );
    expect(result).toEqual({
      truncated: false,
      connections: [
        {
          relationship: { id: 'rel-1', index: BACKING_INDEX, title: 'entity-a supplies entity-b' },
          relation: 'supplies',
          ki: {
            id: 'entity-b',
            index: BACKING_INDEX,
            status: 'active',
            title: 'B',
            type: 'entity.service',
          },
        },
        {
          relationship: { id: 'rel-2', index: BACKING_INDEX, title: 'entity-c hosts entity-a' },
          relation: 'hosts',
          ki: { id: 'entity-c', index: BACKING_INDEX, status: 'active', title: 'C' },
        },
      ],
    });
  });

  it('drops a relationship whose current revision is deleted or hidden in the space', async () => {
    queue(
      [
        collapsed([
          revision(supplies(1, DELETED), { _id: 'rel-1-tombstone', sort: [200] }),
          revision(supplies(1), { _id: 'rel-1-live', sort: [100] }),
        ]),
        single(supplies(2, HIDDEN)),
        single(supplies(3)),
      ],
      [end('entity-3')]
    );

    const { connections } = await find();

    expect(connections.map(({ relationship: { id } }) => id)).toEqual(['rel-3']);
  });

  it('skips documents that are not relationships or do not link the KI at a relates_to end', async () => {
    queue([
      single(supplies(1, { type: 'memory.fact' })),
      single({ ...supplies(2), attributes: {} }),
      single({ ...supplies(3), references: [{ uri: 'ki://entity-a', relation: 'relates_to' }] }),
      single({ ...supplies(4), references: [{ uri: 'ki://entity-4', relation: 'derived_from' }] }),
      single({
        ...relationship({ id: 'rel-5', from: 'entity-b', relation: 'supplies', to: 'entity-c' }),
        references: [
          { uri: 'ki://entity-b', relation: 'relates_to' },
          { uri: 'ki://entity-c', relation: 'relates_to' },
          { uri: 'ki://entity-a', relation: 'derived_from' },
        ],
      }),
    ]);

    expect(await find()).toEqual({ connections: [], truncated: false });
    expect(esClient.search).toHaveBeenCalledTimes(1);
  });

  it('returns only the id of an end that is missing or hidden in the space', async () => {
    queue([single(supplies(1))]);
    esClient.search.mockResolvedValue(searchResponse([]));

    const { connections } = await find();

    expect(connections[0].ki).toEqual({ id: 'entity-1' });
  });

  it('warns and returns bare ends when looking the ends up fails', async () => {
    queue([single(supplies(1))]);
    esClient.search.mockRejectedValueOnce(new Error('ends unavailable'));

    const { connections } = await find();

    expect(connections[0].ki).toEqual({ id: 'entity-1' });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Could not look up the connected KIs of KI 'entity-a'")
    );
  });

  it('fails when the relationship search fails', async () => {
    esClient.search.mockRejectedValueOnce(new Error('search failed'));

    await expect(find()).rejects.toThrow('search failed');
  });

  it('truncates to the most connections one KI returns', async () => {
    const count = MAX_KI_CONNECTIONS + 1;
    queue(
      Array.from({ length: count }, (_, i) => single(supplies(i))),
      Array.from({ length: count }, (_, i) => end(`entity-${i}`))
    );

    const { connections, truncated } = await find();

    expect(connections).toHaveLength(MAX_KI_CONNECTIONS);
    expect(truncated).toBe(true);
  });
});

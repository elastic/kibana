/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { estypes } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { buildAiIndexSpaceFilter } from '../../common/space_filter';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import type { KiDocumentReference } from '../../common/http_api/knowledge_indicators';
import { kiIdQuery } from './ki_get';
import { findReferenceTargets } from './ki_reference_targets';

const INDEX_DEST: AiIndexDest = { type: 'index', value: 'ai-index-idx-*' };
const DATA_STREAM_DEST: AiIndexDest = { type: 'data_stream', value: 'ai-index-ds-sample' };

const shards = { total: 1, successful: 1, skipped: 0, failed: 0 };
const searchResponse = (hits: estypes.SearchHit[]): estypes.SearchResponse => ({
  took: 1,
  timed_out: false,
  _shards: shards,
  hits: { hits },
});
const msearchResponse = (...hitsPerKi: estypes.SearchHit[][]) => ({
  took: 1,
  responses: hitsPerKi.map((hits) => ({ ...searchResponse(hits), status: 200 })),
});
const responseError = (statusCode: number) =>
  new errors.ResponseError(
    elasticsearchClientMock.createApiResponse({
      statusCode,
      body: { error: { type: 'search_phase_execution_exception', reason: `status ${statusCode}` } },
    })
  );

describe('findReferenceTargets', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
  });

  it('does not search when no reference points at a KI', async () => {
    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [
        { uri: 'session-memory://m-1', relation: 'derived_from', description: 'A note' },
        { uri: 'session://c-1/t-1', relation: 'derived_from' },
        null,
      ],
    });

    expect(targets).toEqual({});
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('resolves KIs of an index one search each, including ones without an id field', async () => {
    esClient.msearch.mockResolvedValue(
      msearchResponse(
        [{ _id: 'legacy-1', _index: 'ai-index-idx-a', _source: { title: 'Legacy one' } }],
        [{ _id: 'legacy-2', _index: 'ai-index-idx-a', _source: { title: 'Legacy two' } }],
        [
          {
            _id: 'es-id',
            _index: 'ai-index-idx-a',
            _source: {
              id: 'fact-1',
              title: 'A fact',
              governance: { lifecycle: { status: 'deleted' } },
            },
          },
        ]
      )
    );

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'space-a',
      references: [
        { uri: 'ki://legacy-1', relation: 'relates_to' },
        { uri: 'ki://legacy-2', relation: 'relates_to' },
        { uri: 'ki://fact-1', relation: 'supersedes' },
        { uri: 'ki://fact-1', relation: 'derived_from' },
      ],
    });

    expect(esClient.search).not.toHaveBeenCalled();
    const [{ searches = [] }] = esClient.msearch.mock.calls[0];
    expect(searches).toHaveLength(6);
    expect(searches[1]).not.toHaveProperty('collapse');
    expect(searches[1]).toEqual(
      expect.objectContaining({
        size: 1,
        query: {
          bool: { filter: [kiIdQuery('legacy-1'), buildAiIndexSpaceFilter('space-a')] },
        },
      })
    );
    expect(targets).toEqual({
      'ki://legacy-1': { index: 'ai-index-idx-a', status: 'active', title: 'Legacy one' },
      'ki://legacy-2': { index: 'ai-index-idx-a', status: 'active', title: 'Legacy two' },
      'ki://fact-1': { index: 'ai-index-idx-a', status: 'deleted', title: 'A fact' },
    });
  });

  it('ranks the copy in the given backing index first when indices share an id', async () => {
    esClient.msearch.mockResolvedValue(
      msearchResponse([
        { _id: 'fact-1', _index: 'ai-index-idx-b', _source: { id: 'fact-1', title: 'In b' } },
      ])
    );

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [{ uri: 'ki://fact-1', relation: 'relates_to' }],
      preferredIndex: 'ai-index-idx-b',
    });

    const [{ searches = [] }] = esClient.msearch.mock.calls[0];
    expect(searches[1]).toEqual(
      expect.objectContaining({
        size: 1,
        query: {
          bool: expect.objectContaining({
            should: [{ term: { _index: 'ai-index-idx-b' } }],
          }),
        },
      })
    );
    expect(targets).toEqual({
      'ki://fact-1': { index: 'ai-index-idx-b', status: 'active', title: 'In b' },
    });
  });

  it('finds every referenced KI even when one has copies in many backing indices', async () => {
    esClient.msearch.mockResolvedValue(
      msearchResponse(
        [{ _id: 'fact-a', _index: 'ai-index-idx-1', _source: { id: 'fact-a', title: 'A' } }],
        [{ _id: 'fact-b', _index: 'ai-index-idx-5', _source: { id: 'fact-b', title: 'B' } }]
      )
    );

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [
        { uri: 'ki://fact-a', relation: 'relates_to' },
        { uri: 'ki://fact-b', relation: 'relates_to' },
      ],
    });

    const [{ searches = [] }] = esClient.msearch.mock.calls[0];
    expect(searches).toHaveLength(4);
    expect(searches[1]).toEqual(expect.objectContaining({ size: 1 }));
    expect(searches[3]).toEqual(expect.objectContaining({ size: 1 }));
    expect(targets).toEqual({
      'ki://fact-a': { index: 'ai-index-idx-1', status: 'active', title: 'A' },
      'ki://fact-b': { index: 'ai-index-idx-5', status: 'active', title: 'B' },
    });
  });

  it('labels a target with its type when it has one', async () => {
    esClient.msearch.mockResolvedValue(
      msearchResponse(
        [
          {
            _id: 'entity-1',
            _index: 'ai-index-idx-a',
            _source: { id: 'entity-1', title: 'Acme', type: 'entity.organization' },
          },
        ],
        [{ _id: 'fact-1', _index: 'ai-index-idx-a', _source: { id: 'fact-1', type: 42 } }]
      )
    );

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [
        { uri: 'ki://entity-1', relation: 'relates_to' },
        { uri: 'ki://fact-1', relation: 'relates_to' },
      ],
    });

    const [{ searches = [] }] = esClient.msearch.mock.calls[0];
    expect(searches[1]).toEqual(
      expect.objectContaining({ _source: expect.arrayContaining(['type']) })
    );
    expect(targets).toEqual({
      'ki://entity-1': {
        index: 'ai-index-idx-a',
        status: 'active',
        title: 'Acme',
        type: 'entity.organization',
      },
      'ki://fact-1': { index: 'ai-index-idx-a', status: 'active' },
    });
  });

  it('marks an active KI past its expiry as expired', async () => {
    esClient.msearch.mockResolvedValue(
      msearchResponse([
        {
          _id: 'fact-1',
          _index: 'ai-index-idx-a',
          _source: { id: 'fact-1', title: 'Old fact', expires_at: '2000-01-01T00:00:00.000Z' },
        },
      ])
    );

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [{ uri: 'ki://fact-1', relation: 'relates_to' }],
    });

    const [{ searches = [] }] = esClient.msearch.mock.calls[0];
    expect(searches[1]).toEqual(
      expect.objectContaining({ _source: expect.arrayContaining(['expires_at']) })
    );
    expect(targets).toEqual({
      'ki://fact-1': { index: 'ai-index-idx-a', status: 'expired', title: 'Old fact' },
    });
  });

  it('ignores an expiry that is not a string', async () => {
    esClient.msearch.mockResolvedValue(
      msearchResponse([
        {
          _id: 'fact-1',
          _index: 'ai-index-idx-a',
          _source: { id: 'fact-1', title: 'Fact', expires_at: ['2000-01-01T00:00:00.000Z'] },
        },
      ])
    );

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [{ uri: 'ki://fact-1', relation: 'relates_to' }],
    });

    expect(targets).toEqual({
      'ki://fact-1': { index: 'ai-index-idx-a', status: 'active', title: 'Fact' },
    });
  });

  it('collapses data stream revisions by id and picks the current one of each', async () => {
    esClient.search.mockResolvedValue(
      searchResponse([
        {
          _id: 'collapsed-a',
          _index: '.ds-ai-index-ds-sample-000002',
          inner_hits: {
            revisions: {
              hits: {
                hits: [
                  {
                    _id: 'rev-a',
                    _index: '.ds-ai-index-ds-sample-000002',
                    sort: [200],
                    _source: { id: 'entity-a', title: 'Old name' },
                  },
                  {
                    _id: 'rev-z',
                    _index: '.ds-ai-index-ds-sample-000002',
                    sort: [200],
                    _source: { id: 'entity-a', title: 'New name' },
                  },
                  {
                    _id: 'rev-m',
                    _index: '.ds-ai-index-ds-sample-000001',
                    sort: [100],
                    _source: { id: 'entity-a', title: 'Oldest name' },
                  },
                ],
              },
            },
          },
        },
        {
          _id: 'collapsed-b',
          _index: '.ds-ai-index-ds-sample-000001',
          inner_hits: {
            revisions: {
              hits: {
                hits: [
                  {
                    _id: 'rev-b',
                    _index: '.ds-ai-index-ds-sample-000001',
                    sort: [50],
                    _source: { id: 'entity-b', title: 'Entity B' },
                  },
                ],
              },
            },
          },
        },
      ])
    );

    const targets = await findReferenceTargets(esClient, {
      dest: DATA_STREAM_DEST,
      spaceId: 'default',
      references: [
        { uri: 'ki://entity-a', relation: 'relates_to' },
        { uri: 'ki://entity-b', relation: 'relates_to' },
      ],
    });

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { terms: { id: ['entity-a', 'entity-b'] } },
        collapse: expect.objectContaining({
          field: 'id',
          inner_hits: expect.objectContaining({ name: 'revisions', size: 10 }),
        }),
      }),
      expect.anything()
    );
    expect(esClient.search).toHaveBeenCalledTimes(1);
    expect(esClient.msearch).not.toHaveBeenCalled();
    expect(targets).toEqual({
      'ki://entity-a': {
        index: '.ds-ai-index-ds-sample-000002',
        status: 'active',
        title: 'New name',
      },
      'ki://entity-b': {
        index: '.ds-ai-index-ds-sample-000001',
        status: 'active',
        title: 'Entity B',
      },
    });
  });

  it('searches each KI on its own when the data stream cannot collapse on id', async () => {
    esClient.search.mockRejectedValue(responseError(400));
    esClient.msearch.mockResolvedValue({
      took: 1,
      responses: [
        {
          ...searchResponse([
            {
              _id: 'rev-z',
              _index: '.ds-ai-index-ds-sample-000002',
              sort: [200],
              _source: { id: 'entity-a', title: 'New name' },
            },
            {
              _id: 'rev-a',
              _index: '.ds-ai-index-ds-sample-000001',
              sort: [100],
              _source: { id: 'entity-a', title: 'Old name' },
            },
          ]),
          status: 200,
        },
        {
          ...searchResponse([
            {
              _id: 'legacy-b',
              _index: '.ds-ai-index-ds-sample-000001',
              sort: [50],
              _source: { title: 'Entity B' },
            },
          ]),
          status: 200,
        },
        { status: 404, error: { type: 'index_not_found_exception' } },
      ],
    });

    const targets = await findReferenceTargets(esClient, {
      dest: DATA_STREAM_DEST,
      spaceId: 'default',
      references: [
        { uri: 'ki://entity-a', relation: 'relates_to' },
        { uri: 'ki://legacy-b', relation: 'relates_to' },
        { uri: 'ki://entity-c', relation: 'relates_to' },
      ],
    });

    const [{ searches = [] }] = esClient.msearch.mock.calls[0];
    expect(searches).toHaveLength(6);
    expect(searches[1]).toEqual(
      expect.objectContaining({
        size: 10,
        query: kiIdQuery('entity-a'),
      })
    );
    expect(targets).toEqual({
      'ki://entity-a': {
        index: '.ds-ai-index-ds-sample-000002',
        status: 'active',
        title: 'New name',
      },
      'ki://legacy-b': {
        index: '.ds-ai-index-ds-sample-000001',
        status: 'active',
        title: 'Entity B',
      },
    });
  });

  it('fails when a search of its own fails for a reason other than a missing index', async () => {
    esClient.search.mockRejectedValue(responseError(400));
    esClient.msearch.mockResolvedValue({
      took: 1,
      responses: [
        {
          status: 429,
          error: { type: 'es_rejected_execution_exception', reason: 'rejected execution' },
        },
      ],
    });

    await expect(
      findReferenceTargets(esClient, {
        dest: DATA_STREAM_DEST,
        spaceId: 'default',
        references: [{ uri: 'ki://entity-a', relation: 'relates_to' }],
      })
    ).rejects.toThrow('Could not look up referenced KIs (429): rejected execution');
  });

  it('leaves out a data stream KI whose current revision is hidden in the space', async () => {
    esClient.search.mockResolvedValue(
      searchResponse([
        {
          _id: 'collapsed-a',
          _index: '.ds-ai-index-ds-sample-000002',
          inner_hits: {
            revisions: {
              hits: {
                hits: [
                  {
                    _id: 'rev-new',
                    _index: '.ds-ai-index-ds-sample-000002',
                    sort: [200],
                    _source: {
                      id: 'entity-a',
                      title: 'Moved away',
                      permissions: { kibana: { privileges: [{ space: 'other-space' }] } },
                    },
                  },
                  {
                    _id: 'rev-old',
                    _index: '.ds-ai-index-ds-sample-000001',
                    sort: [100],
                    _source: { id: 'entity-a', title: 'Old title' },
                  },
                ],
              },
            },
          },
        },
      ])
    );

    const targets = await findReferenceTargets(esClient, {
      dest: DATA_STREAM_DEST,
      spaceId: 'default',
      references: [{ uri: 'ki://entity-a', relation: 'relates_to' }],
    });

    expect(targets).toEqual({});
    expect(esClient.search).toHaveBeenCalledTimes(1);
  });

  it('looks up data stream KIs the collapsed search did not find by _id', async () => {
    esClient.search
      .mockResolvedValueOnce(
        searchResponse([
          {
            _id: 'collapsed-a',
            _index: '.ds-ai-index-ds-sample-000001',
            inner_hits: {
              revisions: {
                hits: {
                  hits: [
                    {
                      _id: 'rev-a',
                      _index: '.ds-ai-index-ds-sample-000001',
                      sort: [100],
                      _source: { id: 'entity-a', title: 'Entity A' },
                    },
                  ],
                },
              },
            },
          },
        ])
      )
      .mockResolvedValueOnce(
        searchResponse([
          {
            _id: 'legacy-b',
            _index: '.ds-ai-index-ds-sample-000001',
            _source: { title: 'Legacy B' },
          },
        ])
      );

    const targets = await findReferenceTargets(esClient, {
      dest: DATA_STREAM_DEST,
      spaceId: 'default',
      references: [
        { uri: 'ki://entity-a', relation: 'relates_to' },
        { uri: 'ki://legacy-b', relation: 'relates_to' },
      ],
    });

    expect(esClient.search).toHaveBeenCalledTimes(2);
    expect(esClient.search).toHaveBeenLastCalledWith(
      expect.objectContaining({
        size: 1,
        query: {
          bool: {
            filter: [{ ids: { values: ['legacy-b'] } }],
            must_not: [{ exists: { field: 'id' } }],
          },
        },
      }),
      expect.anything()
    );
    expect(targets).toEqual({
      'ki://entity-a': {
        index: '.ds-ai-index-ds-sample-000001',
        status: 'active',
        title: 'Entity A',
      },
      'ki://legacy-b': {
        index: '.ds-ai-index-ds-sample-000001',
        status: 'active',
        title: 'Legacy B',
      },
    });
  });

  it('reads privileges stored as a single object', async () => {
    esClient.msearch.mockResolvedValue(
      msearchResponse(
        [
          {
            _id: 'fact-1',
            _index: 'ai-index-idx-a',
            _source: {
              id: 'fact-1',
              title: 'Here',
              permissions: { kibana: { privileges: { space: 'default' } } },
            },
          },
        ],
        [
          {
            _id: 'fact-2',
            _index: 'ai-index-idx-a',
            _source: {
              id: 'fact-2',
              title: 'Elsewhere',
              permissions: { kibana: { privileges: { space: 'other-space' } } },
            },
          },
        ]
      )
    );

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [
        { uri: 'ki://fact-1', relation: 'relates_to' },
        { uri: 'ki://fact-2', relation: 'relates_to' },
      ],
    });

    expect(targets).toEqual({
      'ki://fact-1': { index: 'ai-index-idx-a', status: 'active', title: 'Here' },
    });
  });

  it('treats null privileges and null privilege entries as no privilege group', async () => {
    esClient.msearch.mockResolvedValue(
      msearchResponse(
        [
          {
            _id: 'fact-1',
            _index: 'ai-index-idx-a',
            _source: { id: 'fact-1', title: 'Null', permissions: { kibana: { privileges: null } } },
          },
        ],
        [
          {
            _id: 'fact-2',
            _index: 'ai-index-idx-a',
            _source: {
              id: 'fact-2',
              title: 'Nulls',
              permissions: { kibana: { privileges: [null] } },
            },
          },
        ],
        [
          {
            _id: 'fact-3',
            _index: 'ai-index-idx-a',
            _source: {
              id: 'fact-3',
              title: 'Elsewhere',
              permissions: { kibana: { privileges: [null, { space: 'other-space' }] } },
            },
          },
        ]
      )
    );

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [
        { uri: 'ki://fact-1', relation: 'relates_to' },
        { uri: 'ki://fact-2', relation: 'relates_to' },
        { uri: 'ki://fact-3', relation: 'relates_to' },
      ],
    });

    expect(targets).toEqual({
      'ki://fact-1': { index: 'ai-index-idx-a', status: 'active', title: 'Null' },
      'ki://fact-2': { index: 'ai-index-idx-a', status: 'active', title: 'Nulls' },
    });
  });

  it('does not search when references are stored as a single object', async () => {
    const references = {
      uri: 'ki://fact-1',
      relation: 'relates_to',
    } as unknown as Array<KiDocumentReference | null>;

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references,
    });

    expect(targets).toEqual({});
    expect(esClient.search).not.toHaveBeenCalled();
    expect(esClient.msearch).not.toHaveBeenCalled();
  });

  it('fails on other errors', async () => {
    esClient.search.mockRejectedValue(responseError(500));

    await expect(
      findReferenceTargets(esClient, {
        dest: DATA_STREAM_DEST,
        spaceId: 'default',
        references: [{ uri: 'ki://entity-a', relation: 'relates_to' }],
      })
    ).rejects.toThrow(errors.ResponseError);
    expect(esClient.msearch).not.toHaveBeenCalled();
  });

  it('leaves out targets the search does not return', async () => {
    esClient.msearch.mockResolvedValue(msearchResponse([]));

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [{ uri: 'ki://hidden-in-space', relation: 'relates_to' }],
    });

    expect(targets).toEqual({});
  });
});

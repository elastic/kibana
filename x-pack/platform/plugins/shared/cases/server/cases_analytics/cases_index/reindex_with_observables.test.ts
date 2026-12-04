/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors as esErrors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { isRetryableEsClientError } from '@kbn/core-elasticsearch-server-utils';
import { MAX_OBSERVABLES_PER_CASE } from '../../../common/constants';
import { OLDEST_FIRST } from '../../services/observables/utils';
import { reindexCasesWithObservables, type CaseReindexCursor } from './reindex_with_observables';

const sourceIndex = '.source';
const destIndex = '.dest';
const scriptId = 'case-script';
const sourceQuery = { range: { updated_at: { gte: '2026-01-01' } } };
const _shards = { failed: 0, successful: 1, total: 1 };
const parent = (id: string, space = 'a', owner = 'securitySolution') => ({
  _id: `cases:${id}`,
  _index: sourceIndex,
  fields: { namespaces: [space], 'cases.owner': [owner] },
  sort: [1],
});
const page = (hits: ReturnType<typeof parent>[] = [], pitId = 'page-pit') => ({
  _shards,
  took: 1,
  timed_out: false,
  pit_id: pitId,
  hits: { hits },
});
const bucket = (key: string, values: string[]) => ({
  key,
  doc_count: values.length,
  reverse: {
    doc_count: values.length,
    oldest: {
      hits: {
        hits: values.map((value) => ({
          _source: { 'cases-observables': { type_key: 'domain', value } },
        })),
      },
    },
  },
});
const previews = (buckets: Array<ReturnType<typeof bucket>> = []) => ({
  _shards,
  took: 1,
  timed_out: false,
  hits: { hits: [] },
  aggregations: { refs: { cases: { caseIds: { buckets } } } },
});

const setup = () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const controller = new AbortController();
  const { signal } = controller;
  const options = { esClient, sourceIndex, destIndex, sourceQuery, scriptId, signal };
  esClient.openPointInTime.mockResponse({ id: 'initial-pit', _shards });
  esClient.closePointInTime.mockResponse({ succeeded: true, num_freed: 1 });
  esClient.reindex.mockResponse({ total: 1, created: 1, failures: [] });
  esClient.indices.refresh.mockResponse({ _shards });
  return {
    esClient,
    controller,
    signal,
    run: (cursor?: CaseReindexCursor) => reindexCasesWithObservables({ ...options, cursor }),
    runToCompletion: (): Promise<void> => reindexCasesWithObservables(options),
  };
};

describe('reindexCasesWithObservables', () => {
  it('joins live children to raw IDs, without mixing cases, spaces or owners', async () => {
    const { esClient, run, signal } = setup();
    const scopes = [
      { space: 'a', owner: 'securitySolution', ids: ['case:1', 'case-2', 'empty'] },
      { space: 'b', owner: 'securitySolution', ids: ['case-3'] },
      { space: 'a', owner: 'observability', ids: ['case-4'] },
    ];
    esClient.search.mockResponseOnce(
      page(scopes.flatMap(({ ids, space, owner }) => ids.map((id) => parent(id, space, owner))))
    );
    esClient.search.mockResponseOnce(
      previews([bucket('case-2', ['two']), bucket('case:1', ['old', 'next'])])
    );
    esClient.search.mockResponseOnce(previews([bucket('case-3', ['three'])]));
    esClient.search.mockResponseOnce(previews([bucket('case-4', ['four'])]));

    await run();

    expect(esClient.openPointInTime).toHaveBeenCalledWith(
      { index: sourceIndex, keep_alive: expect.any(String), allow_partial_search_results: false },
      { signal }
    );
    expect(esClient.search.mock.calls[0][0]).toMatchObject({
      query: { bool: { filter: [sourceQuery, { term: { type: 'cases' } }] } },
      pit: { id: 'initial-pit' },
      _source: false,
      docvalue_fields: ['namespaces', 'cases.owner'],
      sort: ['_shard_doc'],
      allow_partial_search_results: false,
    });
    const params = [
      {
        'cases:case:1': [
          { typeKey: 'domain', value: 'old' },
          { typeKey: 'domain', value: 'next' },
        ],
        'cases:case-2': [{ typeKey: 'domain', value: 'two' }],
        'cases:empty': [],
      },
      { 'cases:case-3': [{ typeKey: 'domain', value: 'three' }] },
      { 'cases:case-4': [{ typeKey: 'domain', value: 'four' }] },
    ];
    for (const [i, { space, owner, ids }] of scopes.entries()) {
      const [request, options] = esClient.search.mock.calls[i + 1];
      expect(options).toEqual({ signal });
      expect(request).not.toHaveProperty('pit');
      expect(request).toMatchObject({
        index: sourceIndex,
        size: 0,
        allow_partial_search_results: false,
        query: {
          bool: {
            filter: [
              {
                nested: {
                  path: 'references',
                  query: {
                    bool: {
                      filter: [
                        { term: { 'references.type': 'cases' } },
                        { terms: { 'references.id': ids } },
                      ],
                    },
                  },
                },
              },
              { term: { type: 'cases-observables' } },
              { term: { namespaces: space } },
              { terms: { 'cases-observables.owner': [owner] } },
            ],
          },
        },
      });
      expect(request).toHaveProperty('aggs.refs.aggs.cases.aggs.caseIds.terms', {
        field: 'references.id',
        include: ids,
        size: ids.length,
      });
      expect(request).toHaveProperty(
        'aggs.refs.aggs.cases.aggs.caseIds.aggs.reverse.aggs.oldest.top_hits',
        {
          _source: ['cases-observables.type_key', 'cases-observables.value'],
          size: MAX_OBSERVABLES_PER_CASE,
          sort: OLDEST_FIRST,
        }
      );
      expect(esClient.reindex).toHaveBeenNthCalledWith(
        i + 1,
        {
          source: {
            index: sourceIndex,
            query: {
              bool: {
                filter: [
                  sourceQuery,
                  { term: { type: 'cases' } },
                  { ids: { values: ids.map((id) => `cases:${id}`) } },
                  { term: { namespaces: space } },
                  { term: { 'cases.owner': owner } },
                ],
              },
            },
          },
          dest: { index: destIndex },
          script: { id: scriptId, params: { standaloneById: params[i] } },
          wait_for_completion: true,
        },
        { signal, meta: true }
      );
    }
    expect(esClient.reindex).toHaveBeenCalledTimes(scopes.length);
    expect(esClient.indices.refresh).toHaveBeenCalledTimes(1);
    expect(esClient.indices.refresh).toHaveBeenCalledWith({ index: destIndex }, { signal });
  });

  it('continues a full PIT page from its sort cursor and closes the last returned PIT', async () => {
    const { esClient, run } = setup();
    esClient.search.mockImplementationOnce(async (request) =>
      page(
        Array.from({ length: request?.size ?? 0 }, (_, i) => ({
          ...parent(`id-${i}`),
          sort: [i],
        })),
        'rotated-pit'
      )
    );
    esClient.search.mockResponseOnce(previews());
    esClient.search.mockResponseOnce(page([parent('tail')], 'last-pit'));
    esClient.search.mockResponseOnce(previews());
    await run();
    const size = esClient.search.mock.calls[0][0]?.size ?? 0;
    expect(size).toBeGreaterThan(1);
    expect(size).toBeLessThanOrEqual(100);
    expect(esClient.search.mock.calls[2][0]).toMatchObject({
      pit: { id: 'rotated-pit' },
      search_after: [size - 1],
    });
    expect(esClient.reindex).toHaveBeenCalledTimes(2);
    expect(esClient.reindex.mock.calls[1][0].script).toEqual({
      id: scriptId,
      params: { standaloneById: { 'cases:tail': [] } },
    });
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'last-pit' });
  });

  it.each([false, true])('drains a large window (checkpointed: %s)', async (checkpointed) => {
    const { esClient, run, runToCompletion } = setup();
    const count = 501;
    esClient.search.mockImplementation(async (request) => {
      if (!request?.pit) return previews();
      const start = Number(request.search_after?.[0] ?? -1) + 1;
      const size = Math.min(request.size ?? 0, count - start);
      return page(
        Array.from({ length: size }, (_, i) => ({
          ...parent(`id-${start + i}`),
          sort: [start + i],
        })),
        `pit-${start + size}`
      );
    });
    if (checkpointed) {
      const cursor = await run();
      expect(cursor).toEqual({ pitId: 'pit-500', searchAfter: [499] });
      expect(esClient.closePointInTime).not.toHaveBeenCalled();
      await expect(run(cursor)).resolves.toBeUndefined();
    } else {
      await expect(runToCompletion()).resolves.toBeUndefined();
    }
    expect(esClient.openPointInTime).toHaveBeenCalledTimes(1);
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit-501' });
    expect(esClient.reindex).toHaveBeenCalledTimes(11);
  });

  it('restarts an expired checkpoint without applying its cursor to the new PIT', async () => {
    const { esClient, run } = setup();
    esClient.search
      .mockRejectedValueOnce(
        new esErrors.ResponseError(elasticsearchServiceMock.createApiResponse({ statusCode: 404 }))
      )
      .mockResponseOnce(page());
    await expect(run({ pitId: 'expired', searchAfter: [499] })).resolves.toBeUndefined();
    expect(esClient.search.mock.calls[0][0]).toMatchObject({
      pit: { id: 'expired' },
      search_after: [499],
    });
    expect(esClient.search.mock.calls[1][0]).toMatchObject({
      pit: { id: 'initial-pit' },
      search_after: undefined,
    });
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'page-pit' });
  });

  it('does not refresh or reindex an empty result', async () => {
    const { esClient, run } = setup();
    esClient.search.mockResponseOnce(page());
    await run();
    expect(esClient.search).toHaveBeenCalledTimes(1);
    expect(esClient.reindex).not.toHaveBeenCalled();
    expect(esClient.indices.refresh).not.toHaveBeenCalled();
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'page-pit' });
  });

  it('rejects a full page without a cursor before writing it', async () => {
    const { esClient, run } = setup();
    esClient.search.mockImplementationOnce(async (request) =>
      page(
        Array.from({ length: request?.size ?? 0 }, (_, i) => ({ ...parent(`id-${i}`), sort: [] }))
      )
    );
    await expect(run()).rejects.toThrow('Missing or repeated cursor');
    expect(esClient.reindex).not.toHaveBeenCalled();
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'page-pit' });
  });

  it('accepts zero live matches if a parent moved or was deleted after discovery', async () => {
    const { esClient, run } = setup();
    esClient.search.mockResponseOnce(page([parent('moved')])).mockResponseOnce(previews());
    esClient.reindex.mockResponseOnce({ total: 0, created: 0, updated: 0, failures: [] });
    await expect(run()).resolves.toBeUndefined();
  });

  it('splits large imported values across requests without truncating them', async () => {
    const { esClient, run } = setup();
    const value = 'é'.repeat(1_500_000);
    esClient.search
      .mockResponseOnce(page([parent('one'), parent('two')]))
      .mockResponseOnce(previews([bucket('one', [value]), bucket('two', [value])]));
    await run();
    expect(esClient.reindex.mock.calls.map(([request]) => request.script)).toEqual([
      { id: scriptId, params: { standaloneById: { 'cases:one': [{ typeKey: 'domain', value }] } } },
      { id: scriptId, params: { standaloneById: { 'cases:two': [{ typeKey: 'domain', value }] } } },
    ]);
  });

  it.each([
    ['PIT', { _shards: { total: 2, successful: 1, failed: 1 } }, 'Incomplete case analytics PIT'],
    ['parent', { timed_out: true }, 'Timed out during case analytics search'],
    [
      'parent',
      { _shards: { total: 0, failed: 0, successful: 0 } },
      'Incomplete case analytics search',
    ],
    ['child', { terminated_early: true }, 'Incomplete case observable search'],
    [
      'child',
      { _shards: { total: 2, failed: 1, successful: 1 } },
      'Incomplete case observable search',
    ],
    ['child', { aggregations: undefined }, 'Incomplete case observable aggregation'],
  ] as const)('rejects a partial %s response: %j', async (step, partial, message) => {
    const { esClient, run } = setup();
    if (step === 'PIT') {
      esClient.openPointInTime.mockResponseOnce({ id: 'initial-pit', ...partial });
    } else {
      esClient.search.mockResponseOnce({
        ...page([parent('one')]),
        ...(step === 'parent' && partial),
      });
      if (step === 'child') esClient.search.mockResponseOnce({ ...previews(), ...partial });
    }
    await expect(run()).rejects.toThrow(message);
    expect(esClient.reindex).not.toHaveBeenCalled();
    expect(esClient.closePointInTime).toHaveBeenCalledWith({
      id: step === 'PIT' ? 'initial-pit' : 'page-pit',
    });
  });

  it('does not publish an incomplete top hits response', async () => {
    const { esClient, run } = setup();
    const incomplete = bucket('one', ['first']);
    incomplete.reverse.doc_count = 2;
    esClient.search
      .mockResponseOnce(page([parent('one')]))
      .mockResponseOnce(previews([incomplete]));
    await expect(run()).rejects.toThrow('Incomplete case observable top hits');
    expect(esClient.reindex).not.toHaveBeenCalled();
  });

  it.each([
    { _id: 'cases:' },
    { _id: 'cases-comments:one' },
    { fields: { namespaces: [], 'cases.owner': ['cases'] } },
    { fields: { namespaces: ['a', 'b'], 'cases.owner': ['cases'] } },
    { fields: { namespaces: ['a'], 'cases.owner': [] } },
  ])('does not guess the scope or ID of a malformed case: %j', async (malformed) => {
    const { esClient, run } = setup();
    esClient.search.mockResponseOnce(page([{ ...parent('one'), ...malformed }]));
    await expect(run()).rejects.toThrow('Missing case ID or unambiguous scope');
    expect(esClient.search).toHaveBeenCalledTimes(1);
  });

  it.each([
    { total: 2, updated: 1 },
    { task: 'running:123' },
    { total: 0, version_conflicts: 1 },
    { total: 0, canceled: 'task cancelled' },
    { timed_out: true },
  ])('rejects an incomplete reindex response: %j', async (partial) => {
    const { esClient, run } = setup();
    esClient.search.mockResponseOnce(page([parent('one')])).mockResponseOnce(previews());
    esClient.reindex.mockResponseOnce(partial);
    await expect(run()).rejects.toThrow(/case analytics reindex/);
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'page-pit' });
    expect(esClient.indices.refresh).not.toHaveBeenCalled();
  });

  it('keeps the ES status on a transient item failure even when closing the PIT also fails', async () => {
    const { esClient, run } = setup();
    esClient.search.mockResponseOnce(page([parent('one')])).mockResponseOnce(previews());
    esClient.reindex.mockResponseOnce({
      failures: [
        {
          id: 'one',
          index: destIndex,
          status: 429,
          cause: { type: 'es_rejected_execution_exception' },
        },
      ],
    });
    esClient.closePointInTime.mockRejectedValueOnce(new Error('close failed'));
    const result = run();
    await expect(result).rejects.toMatchObject({ statusCode: 429 });
    await expect(result.catch(isRetryableEsClientError)).resolves.toBe(true);
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'page-pit' });
  });

  it('propagates a search transport error so a retry can re-open the PIT', async () => {
    const { esClient, run } = setup();
    const error = new esErrors.ConnectionError('unavailable');
    esClient.search.mockRejectedValueOnce(error).mockResponseOnce(page());
    await expect(run()).rejects.toBe(error);
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'initial-pit' });
    await expect(run()).resolves.toBeUndefined();
    expect(esClient.openPointInTime).toHaveBeenCalledTimes(2);
  });

  it('does not open a PIT after cancellation', async () => {
    const { esClient, controller, run } = setup();
    controller.abort();
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
    expect(esClient.openPointInTime).not.toHaveBeenCalled();
  });

  it('does not write or abort PIT cleanup when cancelled during the child lookup', async () => {
    const { esClient, controller, run } = setup();
    esClient.search.mockResponseOnce(page([parent('one')])).mockImplementationOnce(async () => {
      controller.abort();
      return previews();
    });
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
    expect(esClient.reindex).not.toHaveBeenCalled();
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'page-pit' });
  });
});

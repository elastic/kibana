/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  SECURITY_SOLUTION_OWNER as owner,
} from '../../../common/constants';
import { buildPreviewAggregations, OBSERVABLE_KEY_FIELDS } from '../../services/observables/utils';
import { repairObservablePreviews } from './repair_observable_previews';

const spaceId = 'space-a';
const sourceIndex = '.kibana_alerting_cases';
const destIndex = '.internal.cases.securitysolution-space-a';
const signal = new AbortController().signal;
const response = {
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
  hits: { hits: [] },
};
const rawId = (id: string) => `cases:${id}`;
const missing = (id: string) => ({ _id: rawId(id), _index: destIndex, found: false });
const mirror = (id: string, fields: object = {}) => ({
  ...missing(id),
  found: true,
  _seq_no: 0,
  _primary_term: 3,
  _source: { owner, space_ids: [spaceId], observables: [], ...fields },
});
const parent = (id: string, observables: object[] = [], fields: object = {}) => ({
  _id: rawId(id),
  _index: sourceIndex,
  found: true,
  _source: { namespaces: [spaceId], cases: { owner, observables }, ...fields },
});
const refBuckets = <T>(buckets: T[]) => ({
  refs: { doc_count: buckets.length, cases: { doc_count: buckets.length, caseIds: { buckets } } },
});
const child = (value: string) => ({ type: 'domain', label: null, value });
const embedded = { typeKey: 'ip', value: '192.0.2.1', label: 'legacy label' };
const legacy = { type: 'ip', value: embedded.value, label: embedded.label };

const setup = () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const discover = (marked: string[], children: string[]) =>
    esClient.search
      .mockResponseOnce({
        ...response,
        hits: { hits: marked.map((id) => ({ _index: destIndex, sort: [id] })) },
      })
      .mockResponseOnce({
        ...response,
        aggregations: refBuckets(children.map((key) => ({ key, doc_count: 1 }))),
      });
  const previews = (cases: Record<string, string[]>, timedOut = false) =>
    esClient.search.mockResponseOnce({
      ...response,
      timed_out: timedOut,
      aggregations: refBuckets(
        Object.entries(cases).map(([key, values]) => ({
          key,
          doc_count: values.length,
          reverse: {
            doc_count: values.length,
            oldest: {
              hits: {
                hits: values.map((value) => ({
                  _source: { [CASE_OBSERVABLE_SAVED_OBJECT]: { type_key: 'domain', value } },
                })),
              },
            },
          },
        }))
      ),
    });
  const update = (status: number) =>
    esClient.bulk.mockResponse({
      took: 1,
      errors: status >= 300,
      items: [
        {
          update: {
            status,
            _index: destIndex,
            _id: rawId('case-1'),
            ...(status >= 300 && { error: { type: 'write_failure' } }),
          },
        },
      ],
    });
  update(200);
  const run = (after?: string) =>
    repairObservablePreviews({ esClient, sourceIndex, destIndex, owner, spaceId, signal, after });
  return { esClient, discover, previews, update, run };
};

describe('repairObservablePreviews', () => {
  it.each([false, true])('repairs new or edited children (already marked: %s)', async (marked) => {
    const { esClient, discover, previews, run } = setup();
    const id = 'imported:case-1';
    discover(marked ? [id] : [], [id]);
    esClient.mget
      .mockResponseOnce({
        docs: [
          mirror(id, marked ? { observable_case_id: id, observables: [legacy, child('old')] } : {}),
        ],
      })
      .mockResponseOnce({ docs: [parent(id, [embedded, { typeKey: 'n', value: 'unlabeled' }])] });
    previews({ [id]: ['oldest', 'next'] });
    await expect(run()).resolves.toBeUndefined();
    expect(esClient.bulk).toHaveBeenCalledWith(
      {
        index: destIndex,
        operations: [
          { update: { _id: rawId(id), if_seq_no: 0, if_primary_term: 3 } },
          {
            doc: {
              observable_case_id: id,
              observables: [
                legacy,
                { type: 'n', label: null, value: 'unlabeled' },
                child('oldest'),
                child('next'),
              ],
            },
          },
        ],
      },
      { signal, meta: true }
    );
    const scopedChildren = [
      { term: { type: CASE_OBSERVABLE_SAVED_OBJECT } },
      { term: { namespaces: spaceId } },
      { terms: { [`${CASE_OBSERVABLE_SAVED_OBJECT}.owner`]: [owner] } },
    ];
    expect(esClient.search.mock.calls[1][0]).toMatchObject({
      index: sourceIndex,
      query: { bool: { filter: scopedChildren } },
    });
    expect(esClient.search.mock.calls[2][0]).toMatchObject({
      index: sourceIndex,
      query: { bool: { filter: expect.arrayContaining(scopedChildren) } },
      aggs: buildPreviewAggregations([id], 48, Object.values(OBSERVABLE_KEY_FIELDS)),
    });
    expect(esClient.mget.mock.calls.map(([request]) => request?.index)).toEqual([
      destIndex,
      sourceIndex,
    ]);
    expect(esClient.mget.mock.invocationCallOrder[1]).toBeLessThan(
      esClient.search.mock.invocationCallOrder[2]
    );
  });

  it('removes the marker and stale value when even the last standalone child has disappeared', async () => {
    const { esClient, discover, previews, run } = setup();
    const id = 'case-1';
    discover([id], []);
    esClient.mget
      .mockResponseOnce({
        docs: [mirror(id, { observable_case_id: id, observables: [legacy, child('gone')] })],
      })
      .mockResponseOnce({ docs: [parent(id, [embedded])] });
    previews({});
    await run();
    expect(esClient.bulk.mock.calls[0][0]?.operations).toEqual([
      { update: { _id: rawId(id), if_seq_no: 0, if_primary_term: 3 } },
      {
        script: {
          source: expect.stringContaining("remove('observable_case_id')"),
          params: { observables: [legacy] },
        },
      },
    ]);
  });

  it('preserves oversized embedded imports and skips unchanged capped previews', async () => {
    const { esClient, discover, previews, run } = setup();
    const repeated = <T>(value: T, count: number) => Array.from({ length: count }, () => value);
    discover(['almost-full'], ['almost-full', 'oversized', 'empty']);
    esClient.mget
      .mockResponseOnce({
        docs: [
          mirror('almost-full', {
            observable_case_id: 'almost-full',
            observables: [...repeated(legacy, 49), child('first')],
          }),
          mirror('oversized', { observables: repeated(legacy, 51) }),
          mirror('empty'),
        ],
      })
      .mockResponseOnce({
        docs: [
          parent('almost-full', repeated(embedded, 49)),
          parent('oversized', repeated(embedded, 51)),
          parent('empty'),
        ],
      });
    previews({ 'almost-full': ['first', 'second'] });
    await run();
    expect(esClient.bulk).not.toHaveBeenCalled();
    expect(esClient.search.mock.calls[2][0]?.aggs).toEqual(
      buildPreviewAggregations(['almost-full', 'empty'], 50, Object.values(OBSERVABLE_KEY_FIELDS))
    );
  });

  it('skips missing parents, missing projections and parents or projections outside the scope', async () => {
    const { esClient, discover, run } = setup();
    const ids = ['no-parent', 'no-mirror', 'moved', 'reowned', 'foreign-mirror', 'ambiguous'];
    discover([], ids);
    esClient.mget
      .mockResponseOnce({
        docs: [
          mirror(ids[0]),
          missing(ids[1]),
          mirror(ids[2]),
          mirror(ids[3]),
          mirror(ids[4], { space_ids: ['other'] }),
          mirror(ids[5]),
        ],
      })
      .mockResponseOnce({
        docs: [
          missing(ids[0]),
          parent(ids[2], [], { namespaces: ['other'] }),
          parent(ids[3], [], { cases: { owner: 'other' } }),
          parent(ids[5], [], { namespaces: [spaceId, 'other'] }),
        ],
      });
    await run();
    expect(esClient.mget.mock.calls[1][0]?.ids).toEqual(
      ['no-parent', 'moved', 'reowned', 'ambiguous'].map(rawId)
    );
    expect(esClient.search).toHaveBeenCalledTimes(2);
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('advances only through the merged keyword-ordered page, including overlapping IDs', async () => {
    const { esClient, discover, run } = setup();
    const shared = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
    // UTF-16 sort would put the supplementary character before the private-use character.
    const bmp = '\uE000';
    const astral = '\u{1F600}';
    discover([...shared, bmp], [...shared, astral]);
    esClient.mget.mockResponseImplementation((request) => ({
      body: {
        docs: (Array.isArray(request?.ids) ? request.ids : []).map((_id) => ({
          _id,
          _index: destIndex,
          found: false,
        })),
      },
    }));
    await expect(run()).resolves.toBe(bmp);
    expect(esClient.mget.mock.calls[0][0]?.ids).toEqual([...shared, bmp].map(rawId));
    discover([], [astral]);
    await expect(run(bmp)).resolves.toBeUndefined();
    expect(esClient.mget.mock.calls[1][0]?.ids).toEqual([rawId(astral)]);
    expect(esClient.search.mock.calls[2][0]).toMatchObject({
      search_after: [bmp],
      sort: [{ observable_case_id: { order: 'asc' } }],
    });
    expect(esClient.search.mock.calls[3][0]?.aggs).toMatchObject({
      refs: {
        nested: { path: 'references' },
        aggs: {
          cases: {
            filter: {
              bool: {
                filter: [
                  { term: { 'references.type': 'cases' } },
                  { range: { 'references.id': { gt: bmp } } },
                ],
              },
            },
            aggs: { caseIds: { terms: { size: 26, order: { _key: 'asc' } } } },
          },
        },
      },
    });
  });

  it('does not publish an empty preview from a partial child search', async () => {
    const { esClient, discover, previews, run } = setup();
    discover(['case-1'], []);
    esClient.mget
      .mockResponseOnce({ docs: [mirror('case-1', { observable_case_id: 'case-1' })] })
      .mockResponseOnce({ docs: [parent('case-1')] });
    previews({}, true);
    await expect(run()).rejects.toThrow('Timed out');
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it.each([404, 409, 429])(
    'handles bulk item status %i without an unconditional retry',
    async (status) => {
      const { esClient, discover, previews, run, update } = setup();
      discover([], ['case-1']);
      esClient.mget
        .mockResponseOnce({ docs: [mirror('case-1')] })
        .mockResponseOnce({ docs: [parent('case-1')] });
      previews({ 'case-1': ['fresh'] });
      update(status);
      if (status === 429) await expect(run()).rejects.toMatchObject({ statusCode: 429 });
      else await expect(run()).resolves.toBeUndefined();
      expect(esClient.bulk).toHaveBeenCalledTimes(1);
    }
  );
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { SecuritySolutionRequestHandlerContextMock } from '../../__mocks__/request_context';
import { requestContextMock } from '../../__mocks__';
import { MAX_ALERTS_PER_TRIGGER } from '../../../../../../common/workflows/triggers';
import {
  prefetchChangedListFieldIds,
  prefetchChangedListFieldIdsByQuery,
} from './prefetch_changed_list_fields';

// `esClient.search` is typed to resolve a complete SearchResponse, but these tests only
// exercise the `hits` handling. Wrap the partial body in the mandatory response envelope
// so the mocks stay focused on what is under test.
const searchResponse = (body: { hits: unknown }): estypes.SearchResponse =>
  ({
    took: 1,
    timed_out: false,
    _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
    ...body,
  }) as estypes.SearchResponse;

describe('prefetchChangedListFieldIds', () => {
  const FIELD = 'kibana.alert.workflow_tags';
  let context: SecuritySolutionRequestHandlerContextMock;
  let esClient: SecuritySolutionRequestHandlerContextMock['core']['elasticsearch']['client']['asCurrentUser'];

  const sourceHits = (hits: Array<{ _id: string; _index?: string; tags?: string[] }>) =>
    searchResponse({
      hits: {
        total: { value: hits.length, relation: 'eq' },
        hits: hits.map(({ _id, _index = '.alerts-security.alerts-default', tags }) => ({
          _id,
          _index,
          _source: tags === undefined ? {} : { [FIELD]: tags },
        })),
      },
    });

  beforeEach(() => {
    jest.clearAllMocks();
    ({ context } = requestContextMock.createTools());
    esClient = context.core.elasticsearch.client.asCurrentUser;
  });

  it('returns only the ids of documents the update would actually change', async () => {
    // Encoding WHY: the emitted id list is a claim about which alerts changed. A document
    // that already carries every requested tag is untouched by the update script, so a
    // workflow acting on its id would act on a change that never happened.
    esClient.search.mockResolvedValue(
      sourceHits([
        { _id: 'unchanged', tags: ['existing'] },
        { _id: 'changed', tags: ['other'] },
      ])
    );
    const { changedIds } = await prefetchChangedListFieldIds(
      esClient,
      'my-index',
      ['unchanged', 'changed'],
      FIELD,
      ['existing'],
      [],
      ['existing'],
      []
    );
    expect(changedIds).toEqual(['changed']);
  });

  it('returns an empty id list when no requested id exists in the index', async () => {
    // Encoding WHY: an empty result is how the callers suppress the event entirely —
    // nothing was observed, so nothing may be claimed.
    esClient.search.mockResolvedValue(sourceHits([]));
    const { changedIds, actualAdded, actualRemoved } = await prefetchChangedListFieldIds(
      esClient,
      'my-index',
      ['missing'],
      FIELD,
      ['tag'],
      [],
      ['tag'],
      []
    );
    expect(changedIds).toEqual([]);
    expect(actualAdded).toEqual([]);
    expect(actualRemoved).toEqual([]);
  });

  it('flags a document as changed from the raw arrays while the delta stays within the capped arrays', async () => {
    // Encoding WHY: the two arrays serve different masters. The predicate must see the whole
    // request so an over-cap value that genuinely mutates the document still fires the trigger;
    // the payload must stay inside the Zod bounds, so its delta is computed from the capped
    // arrays and may legitimately come back empty (callers then set truncated).
    esClient.search.mockResolvedValue(sourceHits([{ _id: 'alert-1', tags: ['capped'] }]));
    const { changedIds, actualAdded } = await prefetchChangedListFieldIds(
      esClient,
      'my-index',
      ['alert-1'],
      FIELD,
      ['capped', 'beyond-the-cap'],
      [],
      ['capped'],
      []
    );
    expect(changedIds).toEqual(['alert-1']);
    expect(actualAdded).toEqual([]);
  });

  it('deduplicates an id returned by more than one index family', async () => {
    // Encoding WHY: an _id can exist in both the scheduled and adhoc attack families, and
    // emitting it twice makes a workflow process the same document repeatedly.
    esClient.search.mockResolvedValue(
      sourceHits([
        { _id: 'attack-1', _index: '.alerts-security.attack.discovery.alerts-default', tags: [] },
        {
          _id: 'attack-1',
          _index: '.adhoc.alerts-security.attack.discovery.alerts-default',
          tags: [],
        },
      ])
    );
    const { changedIds } = await prefetchChangedListFieldIds(
      esClient,
      ['.alerts-security.attack.discovery.alerts-default'],
      ['attack-1'],
      FIELD,
      ['tag'],
      [],
      ['tag'],
      []
    );
    expect(changedIds).toEqual(['attack-1']);
  });

  it('reports a removal only when at least one document carries the value', async () => {
    esClient.search.mockResolvedValue(sourceHits([{ _id: 'alert-1', tags: ['present'] }]));
    const { actualRemoved } = await prefetchChangedListFieldIds(
      esClient,
      'my-index',
      ['alert-1'],
      FIELD,
      [],
      ['present', 'absent'],
      [],
      ['present', 'absent']
    );
    expect(actualRemoved).toEqual(['present']);
  });

  it('propagates a shard failure as a thrown error so callers suppress the event', async () => {
    // Encoding WHY: a partial hit set would let changedIds / actualDelta be computed over
    // incomplete sources, producing truncated: false on a payload that may be wrong.
    esClient.search.mockResolvedValue({
      ...sourceHits([{ _id: 'alert-1', tags: [] }]),
      _shards: { total: 2, successful: 1, skipped: 0, failed: 1 },
    } as estypes.SearchResponse);

    await expect(
      prefetchChangedListFieldIds(
        esClient,
        'my-index',
        ['alert-1'],
        FIELD,
        ['tag'],
        [],
        ['tag'],
        []
      )
    ).rejects.toThrow('Incomplete prefetch response');
  });
});

describe('prefetchChangedListFieldIdsByQuery', () => {
  const FIELD = 'kibana.alert.workflow_assignee_ids';
  const query = { term: { 'kibana.alert.workflow_status': 'open' } };
  let context: SecuritySolutionRequestHandlerContextMock;
  let esClient: SecuritySolutionRequestHandlerContextMock['core']['elasticsearch']['client']['asCurrentUser'];

  const sourceHits = (
    hits: Array<{ _id: string; assignees?: string[] }>,
    total: number = hits.length
  ) =>
    searchResponse({
      hits: {
        total: { value: total, relation: 'eq' },
        hits: hits.map(({ _id, assignees }) => ({
          _id,
          _index: '.alerts-security.alerts-default',
          _source: assignees === undefined ? {} : { [FIELD]: assignees },
        })),
      },
    });

  const prefetch = () =>
    prefetchChangedListFieldIdsByQuery(
      esClient,
      'my-index',
      { query },
      FIELD,
      ['user'],
      [],
      ['user'],
      []
    );

  beforeEach(() => {
    jest.clearAllMocks();
    ({ context } = requestContextMock.createTools());
    esClient = context.core.elasticsearch.client.asCurrentUser;
  });

  it('reads the same runtime fields as the update', async () => {
    // The update also uses the mappings. If only one request uses them, the search and the
    // update match different alerts. The event then reports an alert that did not change.
    const runtimeMappings = { 'threat.score': { type: 'long' as const } };
    esClient.search.mockResolvedValue(sourceHits([]));

    await prefetchChangedListFieldIdsByQuery(
      esClient,
      'my-index',
      { query, runtimeMappings },
      FIELD,
      ['user'],
      [],
      ['user'],
      []
    );

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({ runtime_mappings: runtimeMappings })
    );
  });

  it('narrows the search to the alerts the update would change', async () => {
    // Encoding WHY: the search reads only the first MAX_ALERTS_PER_TRIGGER hits. Alerts that
    // already carry the assignee can fill that window, which hides a change the update made past
    // the cap, so the no-op exclusion must happen in Elasticsearch and not in Node.
    esClient.search.mockResolvedValue(sourceHits([]));

    await prefetch();

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'my-index',
        query: {
          bool: {
            filter: query,
            should: [{ bool: { must_not: [{ term: { [FIELD]: 'user' } }] } }],
            minimum_should_match: 1,
          },
        },
        _source_includes: [FIELD],
        size: MAX_ALERTS_PER_TRIGGER,
        track_total_hits: MAX_ALERTS_PER_TRIGGER + 1,
      })
    );
  });

  it('reads every removal with one terms clause', async () => {
    // Encoding WHY: one clause for each removal grows the query with the request. The clause
    // count must not depend on how many users the request removes.
    esClient.search.mockResolvedValue(sourceHits([]));

    await prefetchChangedListFieldIdsByQuery(
      esClient,
      'my-index',
      { query },
      FIELD,
      [],
      ['user-1', 'user-2'],
      [],
      ['user-1', 'user-2']
    );

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            filter: query,
            should: [{ terms: { [FIELD]: ['user-1', 'user-2'] } }],
            minimum_should_match: 1,
          },
        },
      })
    );
  });

  it('reads a repeated entry once', async () => {
    // Encoding WHY: the update script deduplicates the lists, so a repeated assignee adds a
    // clause and changes nothing.
    esClient.search.mockResolvedValue(sourceHits([]));

    await prefetchChangedListFieldIdsByQuery(
      esClient,
      'my-index',
      { query },
      FIELD,
      ['user', 'user'],
      ['gone', 'gone'],
      ['user'],
      ['gone']
    );

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            filter: query,
            should: [
              { bool: { must_not: [{ term: { [FIELD]: 'user' } }] } },
              { terms: { [FIELD]: ['gone'] } },
            ],
            minimum_should_match: 1,
          },
        },
      })
    );
  });

  it('runs no search when the request adds and removes nothing', async () => {
    // Encoding WHY: an empty should list with minimum_should_match 1 matches no document, so the
    // search is a wasted round trip for a request that changes nothing.
    const result = await prefetchChangedListFieldIdsByQuery(
      esClient,
      'my-index',
      { query },
      FIELD,
      [],
      [],
      [],
      []
    );

    expect(esClient.search).not.toHaveBeenCalled();
    expect(result).toEqual({
      changedIds: [],
      actualAdded: [],
      actualRemoved: [],
      truncated: false,
    });
  });

  it('returns only the ids of alerts the update would actually change', async () => {
    // Encoding WHY: an alert that already has the assignee is untouched by the update, so the
    // event must not claim it changed.
    esClient.search.mockResolvedValue(
      sourceHits([
        { _id: 'unchanged', assignees: ['user'] },
        { _id: 'changed', assignees: [] },
        { _id: 'no-field' },
      ])
    );

    const { changedIds, actualAdded, truncated } = await prefetch();

    expect(changedIds).toEqual(['changed', 'no-field']);
    expect(actualAdded).toEqual(['user']);
    expect(truncated).toBe(false);
  });

  it('reports truncation when more alerts change than the cap', async () => {
    // Encoding WHY: only the first MAX_ALERTS_PER_TRIGGER changing alerts are read. The caller
    // must know the id list is partial.
    esClient.search.mockResolvedValue(
      sourceHits([{ _id: 'alert-1', assignees: [] }], MAX_ALERTS_PER_TRIGGER + 1)
    );

    const { truncated } = await prefetch();

    expect(truncated).toBe(true);
  });

  it('does not report truncation at exactly the cap', async () => {
    esClient.search.mockResolvedValue(
      sourceHits([{ _id: 'alert-1', assignees: [] }], MAX_ALERTS_PER_TRIGGER)
    );

    const { truncated } = await prefetch();

    expect(truncated).toBe(false);
  });

  it('throws on a shard failure so callers suppress the event', async () => {
    esClient.search.mockResolvedValue({
      ...sourceHits([{ _id: 'alert-1', assignees: [] }]),
      _shards: { total: 2, successful: 1, skipped: 0, failed: 1 },
    } as estypes.SearchResponse);

    await expect(prefetch()).rejects.toThrow('Incomplete prefetch response');
  });

  it('throws when the search times out', async () => {
    esClient.search.mockResolvedValue({
      ...sourceHits([{ _id: 'alert-1', assignees: [] }]),
      timed_out: true,
    } as estypes.SearchResponse);

    await expect(prefetch()).rejects.toThrow('Incomplete prefetch response');
  });
});

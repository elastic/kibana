/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as delay } from 'node:timers/promises';
import type { estypes } from '@elastic/elasticsearch';
import type { SavedObject, SavedObjectsRawDoc, SavedObjectsRawDocSource } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { serializerMock } from '@kbn/core-saved-objects-base-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  MAX_DOCS_PER_PAGE,
  MAX_OBSERVABLE_VALUE_LENGTH,
  MAX_OBSERVABLES_PER_CASE,
} from '../../../../common/constants';
import type { ObservablePersistedAttributes } from '../../../common/types/observable';
import type { CaseWithFieldObservables } from '../types';
import {
  attributes,
  bulkResponse,
  CASE_ID,
  errorResult,
  NAMESPACE,
  savedObject,
} from '../test_utils';
import { ObservableGetter } from './get';

jest.mock('node:timers/promises', () => ({ setTimeout: jest.fn().mockResolvedValue(undefined) }));

const caseReferenceQuery = (caseIds: string[]) => ({
  nested: {
    path: 'references',
    query: {
      bool: {
        filter: [
          { term: { 'references.type': CASE_SAVED_OBJECT } },
          { terms: { 'references.id': caseIds } },
        ],
      },
    },
  },
});

const OLDEST_FIRST = [
  { 'cases-observables.created_at': { order: 'asc', missing: '_last' } },
  { 'cases-observables.type_key': { order: 'asc', missing: '_last' } },
  { 'cases-observables.value': { order: 'asc', missing: '_last' } },
];

const rawHit = (
  id: string,
  overrides: Partial<ObservablePersistedAttributes> = {},
  sort: estypes.SortResults = []
): estypes.SearchHit<SavedObjectsRawDocSource> => ({
  _index: '.kibana_alerting_cases',
  _id: `${CASE_OBSERVABLE_SAVED_OBJECT}:${id}`,
  _source: {
    type: CASE_OBSERVABLE_SAVED_OBJECT,
    [CASE_OBSERVABLE_SAVED_OBJECT]: attributes(overrides),
  },
  sort,
});

const searchResponse = <A = unknown>({
  hits = [],
  total = hits.length,
  aggregations,
}: {
  hits?: Array<estypes.SearchHit<SavedObjectsRawDocSource>>;
  total?: number;
  aggregations?: A;
}): estypes.SearchResponse<SavedObjectsRawDocSource, A> => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: { total: { value: total, relation: 'eq' }, hits },
  ...(aggregations != null && { aggregations }),
});

const tiedIdsResponse = (...ids: string[]): estypes.EsqlQueryResponse => ({
  columns: [{ name: '_id', type: 'keyword' }],
  values: ids.map((id) => [`${CASE_OBSERVABLE_SAVED_OBJECT}:${id}`]),
});

const withFieldObservables = (id: string, count: number): CaseWithFieldObservables => ({
  id,
  observables: Array.from({ length: count }, (_, index) => ({
    id: `${id}-field-${index}`,
    typeKey: 'observable-type-ipv4',
    value: `10.0.0.${index}`,
    description: null,
    createdAt: '2026-11-06T09:30:00.000Z',
    updatedAt: null,
  })),
});

const IPV4_KEY = { typeKey: 'observable-type-ipv4', value: '10.0.0.8' };
const HOST_KEY = { typeKey: 'observable-type-hostname', value: 'host-1' };

const keyClause = (typeKey: string, values: string[]) => ({
  bool: {
    filter: [
      { term: { 'cases-observables.type_key': typeKey } },
      { terms: { 'cases-observables.value': values } },
    ],
  },
});

describe('ObservableGetter', () => {
  const unsecuredSavedObjectsClient = savedObjectsClientMock.create();
  const savedObjectsSerializer = serializerMock.create();
  const log = loggerMock.create();
  let getter: ObservableGetter;

  beforeEach(() => {
    jest.clearAllMocks();

    savedObjectsSerializer.rawToSavedObject.mockImplementation(
      (raw: SavedObjectsRawDoc) =>
        ({
          id: raw._id.replace(`${CASE_OBSERVABLE_SAVED_OBJECT}:`, ''),
          type: CASE_OBSERVABLE_SAVED_OBJECT,
          attributes: raw._source[CASE_OBSERVABLE_SAVED_OBJECT],
          references: [],
        }) as SavedObject
    );

    getter = new ObservableGetter({
      log,
      unsecuredSavedObjectsClient,
      savedObjectsSerializer,
      namespace: NAMESPACE,
    });
  });

  it.each<[string, () => Promise<object>, object]>([
    ['getForCase', () => getter.getForCase(CASE_ID, []), { found: [], missingIds: [] }],
    ['findExisting', () => getter.findExisting(CASE_ID, []), []],
    ['getPreviews', () => getter.getPreviews([]), new Map()],
    ['findIdsForCases', () => getter.findIdsForCases([], 1_000), []],
    [
      'findCaseIdsByValue without a search',
      () => getter.findCaseIdsByValue({ search: '', size: 1_000 }),
      [],
    ],
    [
      'findCaseIdsByValue without an owner',
      () => getter.findCaseIdsByValue({ search: '10.0', owners: [], size: 1_000 }),
      [],
    ],
    [
      'findCaseIdsByValue with a search longer than any value',
      () =>
        getter.findCaseIdsByValue({
          search: 'a'.repeat(MAX_OBSERVABLE_VALUE_LENGTH + 1),
          size: 1_000,
        }),
      [],
    ],
    [
      'findCasesByKeys without keys',
      () => getter.findCasesByKeys({ keys: [], size: 10 }),
      { caseIds: [], capped: false },
    ],
    [
      'findCasesByKeys without an owner',
      () => getter.findCasesByKeys({ keys: [IPV4_KEY], owners: [], size: 10 }),
      { caseIds: [], capped: false },
    ],
    [
      'getMatchesForCases without cases',
      () => getter.getMatchesForCases({ caseIds: [], keys: [IPV4_KEY], size: 50 }),
      new Map(),
    ],
    [
      'getMatchesForCases without keys',
      () => getter.getMatchesForCases({ caseIds: [CASE_ID], keys: [], size: 50 }),
      new Map(),
    ],
  ])('%s does not call Elasticsearch with nothing to look up', async (_method, run, expected) => {
    await expect(run()).resolves.toEqual(expected);
    expect(unsecuredSavedObjectsClient.bulkGet).not.toHaveBeenCalled();
    expect(unsecuredSavedObjectsClient.search).not.toHaveBeenCalled();
    expect(unsecuredSavedObjectsClient.find).not.toHaveBeenCalled();
  });

  describe('getForCase', () => {
    it('keeps the objects of the case and reports the rest as missing', async () => {
      unsecuredSavedObjectsClient.bulkGet.mockResolvedValueOnce(
        bulkResponse([
          savedObject('observable-1'),
          savedObject('observable-2', 'other-case'),
          errorResult('observable-3', 404, 'Not found'),
        ])
      );

      const result = await getter.getForCase(CASE_ID, [
        'observable-1',
        'observable-2',
        'observable-3',
      ]);

      expect(unsecuredSavedObjectsClient.bulkGet).toHaveBeenCalledWith([
        { id: 'observable-1', type: CASE_OBSERVABLE_SAVED_OBJECT },
        { id: 'observable-2', type: CASE_OBSERVABLE_SAVED_OBJECT },
        { id: 'observable-3', type: CASE_OBSERVABLE_SAVED_OBJECT },
      ]);
      expect(result).toEqual({
        found: [savedObject('observable-1')],
        missingIds: ['observable-2', 'observable-3'],
      });
    });

    /**
     * FAILURE SCENARIO: Observable read fails for a reason other than not found
     * Symptom: An edit or delete by id fails with a 500 instead of reporting the observable missing
     * Log signature: `Failed to get 1 observables of case case-1: Error: Failed to get 1 observables`
     * Trigger: The bulk get returns a per-object error other than 404
     * Recovery: Retrying the request; nothing was written
     */
    it('throws on an error other than not found', async () => {
      unsecuredSavedObjectsClient.bulkGet.mockResolvedValueOnce(
        bulkResponse([errorResult('observable-1', 500, 'shard failure')])
      );

      await expect(getter.getForCase(CASE_ID, ['observable-1'])).rejects.toThrow(
        'Failed to get 1 observables: observable-1: shard failure'
      );
    });
  });

  describe('countForCase', () => {
    it("counts the case's objects in the request's space", async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({ total: 42 }));

      await expect(getter.countForCase(CASE_ID)).resolves.toBe(42);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        namespaces: [NAMESPACE],
        size: 0,
        track_total_hits: true,
        query: { bool: { filter: [caseReferenceQuery([CASE_ID])] } },
      });
    });
  });

  describe('waitUntilSearchable', () => {
    beforeEach(() => {
      savedObjectsSerializer.generateRawId.mockImplementation(
        (_namespace, type, id) => `${type}:${id}`
      );
    });

    afterEach(() => {
      unsecuredSavedObjectsClient.search.mockReset();
    });

    it('does not search for no ids', async () => {
      await expect(getter.waitUntilSearchable([])).resolves.toBe(true);
      expect(unsecuredSavedObjectsClient.search).not.toHaveBeenCalled();
    });

    it("searches the request's space by raw id, 200 ms apart, until it returns every object", async () => {
      unsecuredSavedObjectsClient.search
        .mockResolvedValueOnce(searchResponse({ total: 1 }))
        .mockResolvedValueOnce(searchResponse({ total: 2 }));

      await expect(getter.waitUntilSearchable(['observable-1', 'observable-2'])).resolves.toBe(
        true
      );
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledTimes(2);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        namespaces: [NAMESPACE],
        size: 0,
        track_total_hits: true,
        query: {
          ids: {
            values: [
              `${CASE_OBSERVABLE_SAVED_OBJECT}:observable-1`,
              `${CASE_OBSERVABLE_SAVED_OBJECT}:observable-2`,
            ],
          },
        },
      });
      expect(delay).toHaveBeenCalledTimes(1);
      expect(delay).toHaveBeenCalledWith(200);
    });

    it('gives up after 15 searches that miss an object', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValue(searchResponse({ total: 0 }));

      await expect(getter.waitUntilSearchable(['observable-1'])).resolves.toBe(false);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledTimes(15);
      expect(delay).toHaveBeenCalledTimes(14);
    });
  });

  describe('findIdsForCases', () => {
    it("returns the ids of up to `size` objects of the cases in the request's space", async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        saved_objects: [
          { ...savedObject('observable-1'), score: 1 },
          { ...savedObject('observable-2', 'case-2'), score: 1 },
        ],
        total: 2,
        per_page: 1_000,
        page: 1,
      });

      await expect(getter.findIdsForCases(['case-1', 'case-2'], 1_000)).resolves.toEqual([
        'observable-1',
        'observable-2',
      ]);
      expect(unsecuredSavedObjectsClient.find).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        hasReference: [
          { type: CASE_SAVED_OBJECT, id: 'case-1' },
          { type: CASE_SAVED_OBJECT, id: 'case-2' },
        ],
        hasReferenceOperator: 'OR',
        perPage: 1_000,
        fields: ['type_key'],
      });
      expect(unsecuredSavedObjectsClient.search).not.toHaveBeenCalled();
      expect(log.debug).toHaveBeenCalledWith(
        'Attempting to find the ids of up to 1000 observables of 2 cases'
      );
    });

    it('rejects and logs when the find fails', async () => {
      const error = new Error('find failed');
      unsecuredSavedObjectsClient.find.mockRejectedValueOnce(error);

      await expect(getter.findIdsForCases([CASE_ID], 1_000)).rejects.toBe(error);
      expect(log.error).toHaveBeenCalledWith(
        'Failed to find the ids of up to 1000 observables of 1 cases: Error: find failed',
        { error }
      );
    });
  });

  describe('findExisting', () => {
    it('searches one clause per type key with its values as a set', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({ hits: [rawHit('observable-1')] })
      );

      const result = await getter.findExisting(CASE_ID, [
        { typeKey: 'observable-type-ipv4', value: '10.0.0.8' },
        { typeKey: 'observable-type-ipv4', value: '10.0.0.9' },
        { typeKey: 'observable-type-ipv4', value: '10.0.0.8' },
        { typeKey: 'observable-type-hostname', value: 'host-1' },
      ]);

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        namespaces: [NAMESPACE],
        size: 5_000,
        sort: OLDEST_FIRST,
        query: {
          bool: {
            filter: [
              caseReferenceQuery([CASE_ID]),
              {
                bool: {
                  should: [
                    keyClause('observable-type-ipv4', ['10.0.0.8', '10.0.0.9']),
                    keyClause('observable-type-hostname', ['host-1']),
                  ],
                  minimum_should_match: 1,
                },
              },
            ],
          },
        },
      });
      expect(result).toEqual([
        {
          id: 'observable-1',
          typeKey: 'observable-type-ipv4',
          value: '10.0.0.8',
          description: null,
          createdAt: '2026-11-06T09:30:00.000Z',
          updatedAt: null,
        },
      ]);
    });

    it('pages until a page comes back short, so repeats cannot crowd out other matches', async () => {
      const fullPage = Array.from({ length: 5_000 }, (_, index) =>
        rawHit(`repeat-${index}`, {}, ['2026-11-06T09:30:00.000Z', 'ipv4', `${index}`])
      );
      unsecuredSavedObjectsClient.search
        .mockResolvedValueOnce(searchResponse({ hits: fullPage }))
        .mockResolvedValueOnce(
          searchResponse({ hits: [rawHit('observable-9', { value: '10.0.0.9' })] })
        );

      const result = await getter.findExisting(CASE_ID, [
        { typeKey: 'observable-type-ipv4', value: '10.0.0.8' },
        { typeKey: 'observable-type-ipv4', value: '10.0.0.9' },
      ]);

      const { calls } = unsecuredSavedObjectsClient.search.mock;
      expect(calls).toHaveLength(2);
      expect(calls[0][0]).not.toHaveProperty('search_after');
      expect(calls[1][0]).toHaveProperty('search_after', [
        '2026-11-06T09:30:00.000Z',
        'ipv4',
        '4999',
      ]);
      expect(result).toHaveLength(5_001);
      expect(result[5_000].value).toBe('10.0.0.9');
    });
  });

  describe('findPage', () => {
    it('sorts by the requested field and breaks ties by type key and value', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({
          hits: [rawHit('observable-1', {}, [1_794_216_600_000, 'ipv4', '10.0.0.8'])],
          total: 7,
        })
      );

      const result = await getter.findPage({
        caseId: CASE_ID,
        perPage: 20,
        sortField: 'createdAt',
        sortOrder: 'desc',
      });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        namespaces: [NAMESPACE],
        size: 21,
        track_total_hits: true,
        sort: [
          { 'cases-observables.created_at': { order: 'desc', missing: '_last' } },
          { 'cases-observables.type_key': { order: 'asc', missing: '_last' } },
          { 'cases-observables.value': { order: 'asc', missing: '_last' } },
        ],
        query: { bool: { filter: [caseReferenceQuery([CASE_ID])] } },
      });
      expect(result).toEqual({
        items: [
          {
            observable: expect.objectContaining({ id: 'observable-1', value: '10.0.0.8' }),
            sort: [1_794_216_600_000, 'ipv4', '10.0.0.8'],
          },
        ],
        total: 7,
      });
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledTimes(1);
      expect(unsecuredSavedObjectsClient.esql).not.toHaveBeenCalled();
    });

    it('fails when Elasticsearch returns sort values it cannot page with', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({ hits: [rawHit('a', {}, ['not a time', 'ipv4', '10.0.0.8'])] })
      );
      await expect(
        getter.findPage({ caseId: CASE_ID, perPage: 1, sortField: 'createdAt', sortOrder: 'desc' })
      ).rejects.toMatchObject({ output: { statusCode: 500 } });
    });

    it('uses the smallest IDs in the entire boundary tie, not just the hits ES returned', async () => {
      const sort = [null, 'ipv4', 42];
      unsecuredSavedObjectsClient.esql.mockResolvedValueOnce(tiedIdsResponse('a', 'b'));
      unsecuredSavedObjectsClient.search
        .mockResolvedValueOnce(
          searchResponse({ hits: ['e', 'b', 'd'].map((id) => rawHit(id, {}, sort)), total: 5 })
        )
        .mockResolvedValueOnce(searchResponse({ hits: [rawHit('b'), rawHit('a')] }));

      const page = await getter.findPage({
        caseId: CASE_ID,
        perPage: 2,
        sortField: 'value',
        sortOrder: 'asc',
      });

      expect(page.items.map(({ observable: { id } }) => id)).toEqual(['a', 'b']);
      expect(page.total).toBe(5);
      const [idQuery] = unsecuredSavedObjectsClient.esql.mock.calls[0];
      expect(idQuery.pipeline.toRequest()).toEqual({
        query: 'WHERE _id > ?after | SORT _id ASC | LIMIT ?size | KEEP _id',
        params: [{ after: '' }, { size: 2 }],
      });
      expect(idQuery).toMatchObject({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        metadata: ['_id'],
        namespaces: [NAMESPACE],
        filter: {
          bool: {
            filter: [
              { bool: { filter: [caseReferenceQuery([CASE_ID])] } },
              { bool: { must_not: { exists: { field: 'cases-observables.value' } } } },
              { term: { 'cases-observables.type_key': 'ipv4' } },
              { term: { 'cases-observables.created_at': 42 } },
            ],
          },
        },
      });
    });

    it('resumes inside a tie and fills the rest of the page from later sort values', async () => {
      const sort = [42, 'ipv4', '10.0.0.8'];
      savedObjectsSerializer.generateRawId.mockReturnValue(`${CASE_OBSERVABLE_SAVED_OBJECT}:b`);
      unsecuredSavedObjectsClient.esql.mockResolvedValueOnce(tiedIdsResponse('c'));
      unsecuredSavedObjectsClient.search
        .mockResolvedValueOnce(
          searchResponse({ hits: [rawHit('z', {}, [43, 'ipv4', '10.0.0.9'])], total: 4 })
        )
        .mockResolvedValueOnce(searchResponse({ hits: [rawHit('c')] }));

      const page = await getter.findPage({
        caseId: CASE_ID,
        perPage: 2,
        sortField: 'createdAt',
        sortOrder: 'asc',
        searchAfter: sort,
        afterTieId: 'b',
      });

      expect(page.items.map(({ observable: { id } }) => id)).toEqual(['c', 'z']);
      expect(page.total).toBe(4);
      expect(unsecuredSavedObjectsClient.esql.mock.calls[0][0].pipeline.toRequest().params).toEqual(
        [{ after: `${CASE_OBSERVABLE_SAVED_OBJECT}:b` }, { size: 2 }]
      );
    });

    it('does not report the end of the list if a tied row disappears between reads', async () => {
      savedObjectsSerializer.generateRawId.mockReturnValue(`${CASE_OBSERVABLE_SAVED_OBJECT}:a`);
      unsecuredSavedObjectsClient.esql.mockResolvedValueOnce(tiedIdsResponse('b'));
      unsecuredSavedObjectsClient.search
        .mockResolvedValueOnce(searchResponse({ total: 3 }))
        .mockResolvedValueOnce(searchResponse({}));

      await expect(
        getter.findPage({
          caseId: CASE_ID,
          perPage: 1,
          sortField: 'value',
          sortOrder: 'asc',
          searchAfter: [null, 'ipv4', 42],
          afterTieId: 'a',
        })
      ).rejects.toMatchObject({ output: { statusCode: 409 } });
    });

    it.each([
      ['value', ['value', 'type_key', 'created_at']],
      ['typeKey', ['type_key', 'value', 'created_at']],
    ] as const)('sorts by %s with its tie-breakers', async (sortField, fields) => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await getter.findPage({ caseId: CASE_ID, perPage: 20, sortField, sortOrder: 'asc' });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          sort: fields.map((field) => ({
            [`cases-observables.${field}`]: { order: 'asc', missing: '_last' },
          })),
        })
      );
    });

    it('filters by type key and by the start of the value, ignoring case, after a cursor', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await getter.findPage({
        caseId: CASE_ID,
        perPage: 20,
        searchAfter: ['10.0.0.8', 'observable-type-ipv4', 1_794_216_600_000],
        sortField: 'value',
        sortOrder: 'asc',
        typeKeys: ['observable-type-ipv4'],
        search: '10.0',
      });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          search_after: ['10.0.0.8', 'observable-type-ipv4', 1_794_216_600_000],
          query: {
            bool: {
              filter: [
                caseReferenceQuery([CASE_ID]),
                { terms: { 'cases-observables.type_key': ['observable-type-ipv4'] } },
                {
                  wildcard: {
                    'cases-observables.value.wildcard': { value: '*10.0*', case_insensitive: true },
                  },
                },
              ],
            },
          },
        })
      );
    });

    it('leaves out empty type and value filters', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await getter.findPage({
        caseId: CASE_ID,
        perPage: 20,
        sortField: 'createdAt',
        sortOrder: 'asc',
        typeKeys: [],
        search: '',
      });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: { bool: { filter: [caseReferenceQuery([CASE_ID])] } },
        })
      );
    });

    it('keeps only the objects holding one of the keys exactly, with one clause per type key', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await getter.findPage({
        caseId: CASE_ID,
        perPage: 20,
        sortField: 'createdAt',
        sortOrder: 'desc',
        keys: [
          { typeKey: 'observable-type-ipv4', value: '10.0.0.1' },
          { typeKey: 'observable-type-hostname', value: 'host-a' },
          { typeKey: 'observable-type-ipv4', value: '10.0.0.2' },
        ],
      });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                caseReferenceQuery([CASE_ID]),
                {
                  bool: {
                    should: [
                      {
                        bool: {
                          filter: [
                            { term: { 'cases-observables.type_key': 'observable-type-ipv4' } },
                            { terms: { 'cases-observables.value': ['10.0.0.1', '10.0.0.2'] } },
                          ],
                        },
                      },
                      {
                        bool: {
                          filter: [
                            { term: { 'cases-observables.type_key': 'observable-type-hostname' } },
                            { terms: { 'cases-observables.value': ['host-a'] } },
                          ],
                        },
                      },
                    ],
                    minimum_should_match: 1,
                  },
                },
              ],
            },
          },
        })
      );
    });

    it('finds nothing without searching when the keys are empty', async () => {
      const page = await getter.findPage({
        caseId: CASE_ID,
        perPage: 20,
        sortField: 'createdAt',
        sortOrder: 'desc',
        keys: [],
      });

      expect(page).toEqual({ items: [], total: 0 });
      expect(unsecuredSavedObjectsClient.search).not.toHaveBeenCalled();
    });

    it(`searches with a perPage of up to ${MAX_DOCS_PER_PAGE}`, async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await getter.findPage({
        caseId: CASE_ID,
        perPage: MAX_DOCS_PER_PAGE,
        sortField: 'createdAt',
        sortOrder: 'asc',
      });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({ size: MAX_DOCS_PER_PAGE })
      );
    });

    it.each([0, MAX_DOCS_PER_PAGE + 1])(
      'rejects a perPage of %s with a 400 without searching',
      async (perPage) => {
        await expect(
          getter.findPage({ caseId: CASE_ID, perPage, sortField: 'createdAt', sortOrder: 'asc' })
        ).rejects.toMatchObject({
          message: `perPage must be from 1 to ${MAX_DOCS_PER_PAGE}, got ${perPage}`,
          output: { statusCode: 400 },
        });
        expect(unsecuredSavedObjectsClient.search).not.toHaveBeenCalled();
      }
    );
  });

  describe('findOldestForCase', () => {
    it('reads the oldest objects of the case in one search, with how many it holds', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({
          hits: [rawHit('observable-1', { value: '10.0.0.1' }), rawHit('observable-2')],
          total: 12_000,
        })
      );

      const result = await getter.findOldestForCase({ caseId: CASE_ID, size: MAX_DOCS_PER_PAGE });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledTimes(1);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        namespaces: [NAMESPACE],
        size: MAX_DOCS_PER_PAGE,
        track_total_hits: true,
        sort: OLDEST_FIRST,
        query: { bool: { filter: [caseReferenceQuery([CASE_ID])] } },
      });
      expect(result).toEqual({
        observables: [
          expect.objectContaining({ id: 'observable-1', value: '10.0.0.1' }),
          expect.objectContaining({ id: 'observable-2' }),
        ],
        total: 12_000,
      });
    });

    it('matches only the objects of the type keys', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await getter.findOldestForCase({
        caseId: CASE_ID,
        size: 10,
        typeKeys: ['observable-type-ipv4'],
      });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                caseReferenceQuery([CASE_ID]),
                { terms: { 'cases-observables.type_key': ['observable-type-ipv4'] } },
              ],
            },
          },
        })
      );
    });

    it('matches every type when the type keys are empty', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await getter.findOldestForCase({ caseId: CASE_ID, size: 10, typeKeys: [] });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: { bool: { filter: [caseReferenceQuery([CASE_ID])] } },
        })
      );
    });

    it('matches only the objects of the type keys holding one of the keys exactly', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await getter.findOldestForCase({
        caseId: CASE_ID,
        size: 10,
        typeKeys: ['observable-type-ipv4'],
        keys: [
          { typeKey: 'observable-type-ipv4', value: '10.0.0.1' },
          { typeKey: 'observable-type-hostname', value: 'host-a' },
        ],
      });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                caseReferenceQuery([CASE_ID]),
                { terms: { 'cases-observables.type_key': ['observable-type-ipv4'] } },
                {
                  bool: {
                    should: [
                      {
                        bool: {
                          filter: [
                            { term: { 'cases-observables.type_key': 'observable-type-ipv4' } },
                            { terms: { 'cases-observables.value': ['10.0.0.1'] } },
                          ],
                        },
                      },
                      {
                        bool: {
                          filter: [
                            { term: { 'cases-observables.type_key': 'observable-type-hostname' } },
                            { terms: { 'cases-observables.value': ['host-a'] } },
                          ],
                        },
                      },
                    ],
                    minimum_should_match: 1,
                  },
                },
              ],
            },
          },
        })
      );
    });

    it('finds nothing without searching when the keys are empty', async () => {
      const result = await getter.findOldestForCase({ caseId: CASE_ID, size: 10, keys: [] });

      expect(result).toEqual({ observables: [], total: 0 });
      expect(unsecuredSavedObjectsClient.search).not.toHaveBeenCalled();
    });

    it.each([0, MAX_DOCS_PER_PAGE + 1])(
      'rejects a size of %s with a 400 without searching',
      async (size) => {
        await expect(getter.findOldestForCase({ caseId: CASE_ID, size })).rejects.toMatchObject({
          message: `size must be from 1 to ${MAX_DOCS_PER_PAGE}, got ${size}`,
          output: { statusCode: 400 },
        });
        expect(unsecuredSavedObjectsClient.search).not.toHaveBeenCalled();
      }
    );
  });

  describe('findCaseIdsByValue', () => {
    const caseIdsAggregations = {
      refs: {
        nested: { path: 'references' },
        aggs: {
          cases: {
            filter: { term: { 'references.type': CASE_SAVED_OBJECT } },
            aggs: { caseIds: { terms: { field: 'references.id', size: 1_000 } } },
          },
        },
      },
    };
    const valueContains = {
      wildcard: { 'cases-observables.value.wildcard': { value: '*10.0*', case_insensitive: true } },
    };

    it("groups the owners' objects whose value contains the search by case, in the request's space", async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({
          aggregations: {
            refs: { cases: { caseIds: { buckets: [{ key: 'case-1' }, { key: 'case-2' }] } } },
          },
        })
      );

      await expect(
        getter.findCaseIdsByValue({
          search: '10.0',
          owners: ['securitySolution', 'cases'],
          size: 1_000,
        })
      ).resolves.toEqual(['case-1', 'case-2']);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        namespaces: [NAMESPACE],
        size: 0,
        query: {
          bool: {
            filter: [
              valueContains,
              { terms: { 'cases-observables.owner': ['securitySolution', 'cases'] } },
            ],
          },
        },
        aggs: caseIdsAggregations,
      });
    });

    it('reads every owner when none is given', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await expect(getter.findCaseIdsByValue({ search: '10.0', size: 1_000 })).resolves.toEqual([]);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({ query: { bool: { filter: [valueContains] } } })
      );
    });

    it('matches the wildcard characters of the search literally', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await getter.findCaseIdsByValue({ search: 'C:\\a*b?.exe', size: 1_000 });

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                {
                  wildcard: {
                    'cases-observables.value.wildcard': {
                      value: '*C:\\\\a\\*b\\?.exe*',
                      case_insensitive: true,
                    },
                  },
                },
              ],
            },
          },
        })
      );
    });

    it('rejects and logs when the search fails', async () => {
      const error = new Error('search failed');
      unsecuredSavedObjectsClient.search.mockRejectedValueOnce(error);

      await expect(getter.findCaseIdsByValue({ search: '10.0', size: 1_000 })).rejects.toBe(error);
      expect(log.error).toHaveBeenCalledWith(
        'Failed to find up to 1000 cases by part of an observable value: Error: search failed',
        { error }
      );
    });
  });

  describe('getKeysForCase', () => {
    const keyHit = (
      typeKey: string,
      value: string,
      sort: estypes.SortResults
    ): estypes.SearchHit<SavedObjectsRawDocSource> => ({
      _index: '.kibana_alerting_cases',
      _id: `${CASE_OBSERVABLE_SAVED_OBJECT}:${value}`,
      _source: {
        [CASE_OBSERVABLE_SAVED_OBJECT]: { type_key: typeKey, value },
      } as unknown as SavedObjectsRawDocSource,
      sort,
    });

    it("reads only the type key and value of the case's objects, oldest first", async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({
          hits: [
            keyHit(IPV4_KEY.typeKey, IPV4_KEY.value, [1]),
            keyHit(HOST_KEY.typeKey, HOST_KEY.value, [2]),
          ],
        })
      );

      await expect(getter.getKeysForCase(CASE_ID)).resolves.toEqual([IPV4_KEY, HOST_KEY]);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        namespaces: [NAMESPACE],
        size: 5_000,
        sort: OLDEST_FIRST,
        _source: ['cases-observables.type_key', 'cases-observables.value'],
        query: { bool: { filter: [caseReferenceQuery([CASE_ID])] } },
      });
      expect(savedObjectsSerializer.rawToSavedObject).not.toHaveBeenCalled();
    });

    it('pages with search_after while a page is full', async () => {
      const fullPage = Array.from({ length: 5_000 }, (_, index) =>
        keyHit(IPV4_KEY.typeKey, `10.0.${Math.floor(index / 256)}.${index % 256}`, [index])
      );
      unsecuredSavedObjectsClient.search
        .mockResolvedValueOnce(searchResponse({ hits: fullPage }))
        .mockResolvedValueOnce(
          searchResponse({ hits: [keyHit(HOST_KEY.typeKey, HOST_KEY.value, [5_000])] })
        );

      const keys = await getter.getKeysForCase(CASE_ID);

      expect(keys).toHaveLength(5_001);
      expect(keys[5_000]).toEqual(HOST_KEY);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledTimes(2);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenLastCalledWith(
        expect.objectContaining({ search_after: [4_999] })
      );
    });

    it('skips a hit without a type key or value', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({
          hits: [
            {
              _index: '.kibana_alerting_cases',
              _id: `${CASE_OBSERVABLE_SAVED_OBJECT}:partial`,
              _source: {
                [CASE_OBSERVABLE_SAVED_OBJECT]: { value: '10.0.0.8' },
              } as unknown as SavedObjectsRawDocSource,
            },
          ],
        })
      );

      await expect(getter.getKeysForCase(CASE_ID)).resolves.toEqual([]);
    });
  });

  describe('findCasesByKeys', () => {
    it('keeps the cases holding the most keys, then the newest match, and says when it cut cases', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({
          aggregations: {
            refs: {
              cases: {
                caseIds: {
                  buckets: [
                    { key: 'case-2', doc_count: 2 },
                    { key: 'case-3', doc_count: 1 },
                  ],
                  sum_other_doc_count: 4,
                },
              },
            },
          },
        })
      );

      await expect(
        getter.findCasesByKeys({
          keys: [IPV4_KEY, HOST_KEY],
          owners: ['securitySolution'],
          excludeCaseId: CASE_ID,
          size: 2,
        })
      ).resolves.toEqual({ caseIds: ['case-2', 'case-3'], capped: true });
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        namespaces: [NAMESPACE],
        size: 0,
        query: {
          bool: {
            filter: [
              {
                bool: {
                  should: [
                    keyClause(IPV4_KEY.typeKey, [IPV4_KEY.value]),
                    keyClause(HOST_KEY.typeKey, [HOST_KEY.value]),
                  ],
                  minimum_should_match: 1,
                },
              },
              { terms: { 'cases-observables.owner': ['securitySolution'] } },
            ],
            must_not: [caseReferenceQuery([CASE_ID])],
          },
        },
        aggs: {
          refs: {
            nested: { path: 'references' },
            aggs: {
              cases: {
                filter: { term: { 'references.type': CASE_SAVED_OBJECT } },
                aggs: {
                  caseIds: {
                    terms: {
                      field: 'references.id',
                      size: 2,
                      order: [{ _count: 'desc' }, { 'reverse>newest': 'desc' }],
                    },
                    aggs: {
                      reverse: {
                        reverse_nested: {},
                        aggs: { newest: { max: { field: 'cases-observables.created_at' } } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
    });

    it('is not capped when every holding case was kept', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({
          aggregations: {
            refs: {
              cases: {
                caseIds: { buckets: [{ key: 'case-2', doc_count: 1 }], sum_other_doc_count: 0 },
              },
            },
          },
        })
      );

      await expect(getter.findCasesByKeys({ keys: [IPV4_KEY], size: 10 })).resolves.toEqual({
        caseIds: ['case-2'],
        capped: false,
      });
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                {
                  bool: {
                    should: [keyClause(IPV4_KEY.typeKey, [IPV4_KEY.value])],
                    minimum_should_match: 1,
                  },
                },
              ],
            },
          },
        })
      );
    });
  });

  describe('getMatchesForCases', () => {
    it("returns each case's matching object count and oldest matches from one search", async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({
          aggregations: {
            refs: {
              cases: {
                caseIds: {
                  buckets: [
                    {
                      key: 'case-2',
                      doc_count: 3,
                      reverse: {
                        doc_count: 3,
                        oldest: { hits: { hits: [rawHit('obs-1'), rawHit('obs-2')] } },
                      },
                    },
                  ],
                },
              },
            },
          },
        })
      );

      const matches = await getter.getMatchesForCases({
        caseIds: ['case-2', 'case-3', 'case-2'],
        keys: [IPV4_KEY],
        size: 2,
      });

      expect(matches.get('case-2')).toEqual({
        count: 3,
        oldest: [
          expect.objectContaining({ id: 'obs-1', value: '10.0.0.8' }),
          expect.objectContaining({ id: 'obs-2', value: '10.0.0.8' }),
        ],
      });
      expect(matches.has('case-3')).toBe(false);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        namespaces: [NAMESPACE],
        size: 0,
        query: {
          bool: {
            filter: [
              caseReferenceQuery(['case-2', 'case-3']),
              {
                bool: {
                  should: [keyClause(IPV4_KEY.typeKey, [IPV4_KEY.value])],
                  minimum_should_match: 1,
                },
              },
            ],
          },
        },
        aggs: {
          refs: {
            nested: { path: 'references' },
            aggs: {
              cases: {
                filter: { term: { 'references.type': CASE_SAVED_OBJECT } },
                aggs: {
                  caseIds: {
                    terms: { field: 'references.id', size: 2, include: ['case-2', 'case-3'] },
                    aggs: {
                      reverse: {
                        reverse_nested: {},
                        aggs: { oldest: { top_hits: { size: 2, sort: OLDEST_FIRST } } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
    });
  });

  describe('getPreviews', () => {
    it("returns each case's count and oldest objects from one search", async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({
          aggregations: {
            refs: {
              cases: {
                caseIds: {
                  buckets: [
                    {
                      key: 'case-1',
                      reverse: {
                        doc_count: 120,
                        oldest: {
                          hits: { hits: [rawHit('observable-1'), rawHit('observable-2')] },
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        })
      );

      const previews = await getter.getPreviews([
        withFieldObservables('case-1', MAX_OBSERVABLES_PER_CASE - 2),
        withFieldObservables('case-2', MAX_OBSERVABLES_PER_CASE - 1),
        withFieldObservables('case-1', MAX_OBSERVABLES_PER_CASE - 2),
      ]);

      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledTimes(1);
      expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        namespaces: [NAMESPACE],
        size: 0,
        query: { bool: { filter: [caseReferenceQuery(['case-1', 'case-2'])] } },
        aggs: {
          refs: {
            nested: { path: 'references' },
            aggs: {
              cases: {
                filter: { term: { 'references.type': CASE_SAVED_OBJECT } },
                aggs: {
                  caseIds: {
                    terms: {
                      field: 'references.id',
                      size: 2,
                      include: ['case-1', 'case-2'],
                    },
                    aggs: {
                      reverse: {
                        reverse_nested: {},
                        aggs: { oldest: { top_hits: { size: 2, sort: OLDEST_FIRST } } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
      expect([...previews]).toEqual([
        [
          'case-1',
          {
            count: 120,
            oldest: [
              expect.objectContaining({ id: 'observable-1' }),
              expect.objectContaining({ id: 'observable-2' }),
            ],
          },
        ],
      ]);
    });

    it.each([
      ['the case with the most room left in its field', [45, 10], 40],
      ['50 for a case whose field is empty', [0, 30], MAX_OBSERVABLES_PER_CASE],
    ])('reads as many objects as %s needs', async (_case, fieldCounts, size) => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(searchResponse({}));

      await getter.getPreviews(
        fieldCounts.map((count, index) => withFieldObservables(`case-${index}`, count))
      );

      expect(unsecuredSavedObjectsClient.search.mock.calls[0][0]).toHaveProperty(
        'aggs.refs.aggs.cases.aggs.caseIds.aggs.reverse.aggs.oldest.top_hits.size',
        size
      );
    });

    it('returns counts only when every field holds 50 or more', async () => {
      unsecuredSavedObjectsClient.search.mockResolvedValueOnce(
        searchResponse({
          aggregations: {
            refs: {
              cases: { caseIds: { buckets: [{ key: 'case-1', reverse: { doc_count: 3 } }] } },
            },
          },
        })
      );

      const previews = await getter.getPreviews([
        withFieldObservables('case-1', MAX_OBSERVABLES_PER_CASE),
        withFieldObservables('case-2', MAX_OBSERVABLES_PER_CASE + 1),
      ]);

      expect(unsecuredSavedObjectsClient.search.mock.calls[0][0]).not.toHaveProperty(
        'aggs.refs.aggs.cases.aggs.caseIds.aggs.reverse.aggs'
      );
      expect(previews.get('case-1')).toEqual({ count: 3, oldest: [] });
    });

    it('rejects and logs when the search fails', async () => {
      const error = new Error('search failed');
      unsecuredSavedObjectsClient.search.mockRejectedValueOnce(error);

      await expect(getter.getPreviews([withFieldObservables('case-1', 0)])).rejects.toBe(error);
      expect(log.error).toHaveBeenCalledWith(
        'Failed to get the observables previews of 1 cases: Error: search failed',
        { error }
      );
    });

    /**
     * FAILURE SCENARIO: the preview search fails after a write is saved
     * Symptom: the write response lists and counts the case field's observables only, until the next read
     * Log signature: `Failed to get the observables previews of 1 cases: Error: search failed`
     * Trigger: Elasticsearch rejects or times out the search on `.kibana_alerting_cases`
     * Recovery: none needed; the write and everything after it ran, and the next read lists both stores
     */
    it('logs a failed search and returns no previews with ignoreErrors', async () => {
      const error = new Error('search failed');
      unsecuredSavedObjectsClient.search.mockRejectedValueOnce(error);

      await expect(
        getter.getPreviews([withFieldObservables('case-1', 0)], { ignoreErrors: true })
      ).resolves.toEqual(new Map());
      expect(log.error).toHaveBeenCalledWith(
        'Failed to get the observables previews of 1 cases: Error: search failed',
        { error }
      );
    });
  });
});

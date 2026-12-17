/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { CASE_OBSERVABLE_SAVED_OBJECT, MAX_OBSERVABLES_PER_CASE } from '../../../common/constants';
import {
  buildPreviewAggregations,
  caseObservablesQuery,
  OBSERVABLE_KEY_FIELDS,
} from '../../services/observables/utils';
import { CASE_INDEX_NAME } from '../constants';
import { makeCase, makeObservablePreviewResponse } from '../__test_helpers__';
import { CasesAnalyticsV2Writer } from '.';

/**
 * Builds the writer under test wired to fresh ES + logger mocks. The
 * retry budget is intentionally tight (1 retry, 1 ms delay) so the
 * failure-path tests don't bake real wall-clock backoff into the suite.
 */
const buildWriterUnderTest = () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const savedObjectsClient = savedObjectsClientMock.create();
  savedObjectsClient.search.mockResolvedValue(makeObservablePreviewResponse());
  const logger = loggerMock.create();
  const writer = new CasesAnalyticsV2Writer({
    esClient,
    savedObjectsClient,
    logger,
    maxRetries: 1,
    retryInitialDelayMs: 1,
  });
  return { writer, esClient, savedObjectsClient, logger };
};

const makeFieldObservables = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `field-${i}`,
    typeKey: 'domain',
    value: `value-${i}`,
    description: null,
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: null,
  }));

describe('CasesAnalyticsV2Writer', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('fills only the remaining preview slots on single upserts, without deriving the stored total', async () => {
    const { writer, esClient, savedObjectsClient } = buildWriterUnderTest();
    const so = makeCase('case-1');
    so.attributes.observables = makeFieldObservables(MAX_OBSERVABLES_PER_CASE - 1);
    const values = so.attributes.observables.map(({ value }) => value);
    so.attributes.total_observables = 120;
    savedObjectsClient.search.mockResolvedValue(
      makeObservablePreviewResponse([{ 'case-1': ['oldest', 'next'] }])
    );

    writer.upsertCase(so);
    await new Promise((resolve) => setImmediate(resolve));

    expect(savedObjectsClient.search.mock.calls[0][0].aggs?.scope0.aggs).toEqual(
      buildPreviewAggregations([so.id], 1, Object.values(OBSERVABLE_KEY_FIELDS))
    );
    expect(esClient.index.mock.calls[0][0]?.document).toMatchObject({
      case: { observables: { domain: [...values, 'oldest'] }, total_observables: 120 },
    });
  });

  it.each(['bulkUpsertCases', 'bulkUpsertCasesAwait'] as const)(
    '%s fetches one preview batch scoped by case reference, space and owner',
    async (method) => {
      const { writer, esClient, savedObjectsClient } = buildWriterUnderTest();
      const cases = [
        makeCase('A'),
        makeCase('B'),
        { ...makeCase('A'), namespaces: ['other'] },
        makeCase('C', { owner: 'observability' }),
      ];
      // Imported totals need not match live counts. In particular zero is not proof of no objects.
      cases[0].attributes.total_observables = 0;
      savedObjectsClient.search.mockResolvedValue(
        makeObservablePreviewResponse([{ A: ['1'], B: ['2'] }, { A: ['3'] }, { C: ['4'] }])
      );
      esClient.bulk.mockResponse({ errors: false, items: [], took: 1 });
      await writer[method](cases);
      await new Promise((resolve) => setImmediate(resolve));

      expect(savedObjectsClient.search).toHaveBeenCalledTimes(1);
      const [[request]] = savedObjectsClient.search.mock.calls;
      expect(request.type).toBe(CASE_OBSERVABLE_SAVED_OBJECT);
      expect(request.namespaces).toEqual(['default', 'other']);
      expect(request.query).toEqual(caseObservablesQuery(cases.map(({ id }) => id)));
      for (const [index, space, owner, ids] of [
        [0, 'default', 'securitySolution', ['A', 'B']],
        [1, 'other', 'securitySolution', ['A']],
        [2, 'default', 'observability', ['C']],
      ] as const) {
        const scope = request.aggs?.[`scope${index}`];
        expect(scope?.filter).toEqual({
          bool: {
            filter: [
              { term: { namespaces: space } },
              { terms: { [`${CASE_OBSERVABLE_SAVED_OBJECT}.owner`]: [owner] } },
            ],
          },
        });
        expect(scope?.aggs).toEqual(
          buildPreviewAggregations(
            [...ids],
            MAX_OBSERVABLES_PER_CASE,
            Object.values(OBSERVABLE_KEY_FIELDS)
          )
        );
      }
      const operations = esClient.bulk.mock.calls[0][0]?.operations;
      expect(operations).toHaveLength(2 * cases.length);
      ['1', '2', '3', '4'].forEach((value, i) => {
        expect(operations?.[i * 2 + 1]).toHaveProperty('case.observables', { domain: [value] });
      });
      expect(operations?.[1]).toHaveProperty('case.total_observables', 0);
    }
  );

  it.each([
    ['times out', { timed_out: true }],
    ['has failed shards', { _shards: { total: 2, successful: 1, skipped: 0, failed: 1 } }],
  ])('rejects without writing when the preview search %s', async (_, partial) => {
    const { writer, esClient, savedObjectsClient } = buildWriterUnderTest();
    savedObjectsClient.search.mockResolvedValue({ ...makeObservablePreviewResponse(), ...partial });

    await expect(writer.bulkUpsertCasesAwait([makeCase('A')])).rejects.toThrow(
      'Incomplete case observable preview search'
    );
    expect(savedObjectsClient.search).toHaveBeenCalledTimes(2);
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('rejects without writing when a scope aggregation is missing', async () => {
    const { writer, esClient, savedObjectsClient } = buildWriterUnderTest();
    savedObjectsClient.search.mockResolvedValue({
      ...makeObservablePreviewResponse(),
      aggregations: {},
    });

    await expect(writer.bulkUpsertCasesAwait([makeCase('A')])).rejects.toThrow(
      'Missing case observable preview aggregation'
    );
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('keeps every embedded value from an oversized import and needs no lookup for full cases', async () => {
    const { writer, savedObjectsClient, esClient } = buildWriterUnderTest();
    const so = makeCase('import');
    so.attributes.observables = makeFieldObservables(MAX_OBSERVABLES_PER_CASE + 4);
    const values = so.attributes.observables.map(({ value }) => value);
    so.attributes.total_observables = 100;
    esClient.bulk.mockResponse({ errors: false, items: [], took: 1 });

    await writer.bulkUpsertCasesAwait([so]);

    expect(savedObjectsClient.search).not.toHaveBeenCalled();
    expect(esClient.bulk.mock.calls[0][0]?.operations?.[1]).toMatchObject({
      case: { observables: { domain: values }, total_observables: 100 },
    });
  });

  describe('bulkUpsertCases', () => {
    it('dispatches one `_bulk` request with index ops per case', async () => {
      const { writer, esClient } = buildWriterUnderTest();
      (esClient.bulk as unknown as jest.Mock).mockResolvedValue({ errors: false, items: [] });

      writer.bulkUpsertCases([makeCase('case-A'), makeCase('case-B')]);
      // Fire-and-forget — flush microtasks.
      await new Promise((r) => setImmediate(r));

      expect(esClient.bulk).toHaveBeenCalledTimes(1);
      const operations = (esClient.bulk as unknown as jest.Mock).mock.calls[0][0].operations;
      // 2 cases × 2 entries (header + doc) = 4 operations.
      expect(operations).toHaveLength(4);
      expect(operations[0]).toEqual({
        index: { _index: CASE_INDEX_NAME, _id: 'case-A' },
      });
      expect(operations[2]).toEqual({
        index: { _index: CASE_INDEX_NAME, _id: 'case-B' },
      });
    });

    it('skips dispatch when the array is empty', async () => {
      const { writer, esClient } = buildWriterUnderTest();

      writer.bulkUpsertCases([]);
      await new Promise((r) => setImmediate(r));

      expect(esClient.bulk).not.toHaveBeenCalled();
    });

    it('logs per-item failures at WARN but does not throw to the caller', async () => {
      const { writer, esClient, logger } = buildWriterUnderTest();
      (esClient.bulk as unknown as jest.Mock).mockResolvedValue({
        errors: true,
        items: [
          { index: { _id: 'case-A', status: 201 } },
          { index: { _id: 'case-B', status: 400, error: { reason: 'mapper exception' } } },
        ],
      });

      writer.bulkUpsertCases([makeCase('case-A'), makeCase('case-B')]);
      await new Promise((r) => setImmediate(r));

      // First call: the per-item failure for case-B.
      const childLogger = (logger.get as jest.Mock).mock.results[0]?.value ?? logger;
      const warnCalls = (childLogger.warn as jest.Mock).mock.calls.map(([msg]: [string]) => msg);
      expect(
        warnCalls.some((m: string) => m.includes('case-B') && m.includes('mapper exception'))
      ).toBe(true);
    });
  });

  describe('bulkDeleteCases', () => {
    it('dispatches one `_bulk` request with delete ops per id', async () => {
      const { writer, esClient } = buildWriterUnderTest();
      (esClient.bulk as unknown as jest.Mock).mockResolvedValue({ errors: false, items: [] });

      writer.bulkDeleteCases(['a', 'b', 'c']);
      await new Promise((r) => setImmediate(r));

      const operations = (esClient.bulk as unknown as jest.Mock).mock.calls[0][0].operations;
      expect(operations).toEqual([
        { delete: { _index: CASE_INDEX_NAME, _id: 'a' } },
        { delete: { _index: CASE_INDEX_NAME, _id: 'b' } },
        { delete: { _index: CASE_INDEX_NAME, _id: 'c' } },
      ]);
    });

    it('treats per-item 404s as no-ops (no WARN log)', async () => {
      const { writer, esClient, logger } = buildWriterUnderTest();
      (esClient.bulk as unknown as jest.Mock).mockResolvedValue({
        errors: true,
        items: [
          { delete: { _id: 'a', status: 200 } },
          {
            delete: {
              _id: 'b',
              status: 404,
              error: { reason: 'document_missing_exception' },
            },
          },
        ],
      });

      writer.bulkDeleteCases(['a', 'b']);
      await new Promise((r) => setImmediate(r));

      const childLogger = (logger.get as jest.Mock).mock.results[0]?.value ?? logger;
      // Should NOT log anything about case-b — 404 = post-state met.
      const warnCalls = (childLogger.warn as jest.Mock).mock.calls.map(([msg]: [string]) => msg);
      expect(warnCalls.some((m: string) => m.includes('case-b'))).toBe(false);
    });
  });

  describe('bulkUpsertCasesAwait', () => {
    it('resolves to undefined on success and dispatches one bulk', async () => {
      const { writer, esClient } = buildWriterUnderTest();
      (esClient.bulk as unknown as jest.Mock).mockResolvedValue({ errors: false, items: [] });

      const result = await writer.bulkUpsertCasesAwait([makeCase('case-A')]);
      expect(result).toBeUndefined();
      expect(esClient.bulk).toHaveBeenCalledTimes(1);
    });

    /**
     * On a bulk-level transport failure (ES unreachable / 5xx on the
     * whole bulk), the awaited bulk must throw instead of resolving
     * so the reconciliation tick fails and the cursor stays pinned.
     * Self-heals on the next reconciliation tick.
     */
    it('throws (does not resolve) when the bulk request fails its retry budget — keeps cursor pinned', async () => {
      const { writer, esClient, logger } = buildWriterUnderTest();
      (esClient.bulk as unknown as jest.Mock).mockRejectedValue(new Error('cluster down'));

      await expect(writer.bulkUpsertCasesAwait([makeCase('case-A')])).rejects.toThrow(
        'cluster down'
      );

      const childLogger = (logger.get as jest.Mock).mock.results[0]?.value ?? logger;
      expect(childLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('bulk-awaited write failed after'),
        expect.objectContaining({ error: expect.any(Error) })
      );
    });

    /**
     * On a transient per-item failure (429 / 503 / 504), the awaited
     * bulk throws so the cursor stays pinned and the failed cases
     * get re-walked on the next tick. The next tick's `updated_at`
     * filter would otherwise miss them — `updated_at` doesn't move
     * on a failed write.
     */
    it('throws when at least one item failed with a retryable status', async () => {
      const { writer, esClient } = buildWriterUnderTest();
      (esClient.bulk as unknown as jest.Mock).mockResolvedValue({
        errors: true,
        items: [{ index: { _id: 'case-A', status: 429, error: { reason: 'queue full' } } }],
      });

      await expect(writer.bulkUpsertCasesAwait([makeCase('case-A')])).rejects.toThrow(
        /retryable item failure/
      );
    });

    /**
     * On a permanent per-item failure (e.g. a mapper exception on a
     * single bad doc), the bad item logs at WARN and the rest of the
     * page completes; reconciliation continues. Throwing here would
     * freeze every subsequent tick on the same poison doc.
     * Recovery requires fixing the source SO — reconciliation cannot
     * self-heal a permanent indexing error.
     */
    it('does not throw when the only item failures are permanent (e.g. 400 mapper exception)', async () => {
      const { writer, esClient, logger } = buildWriterUnderTest();
      (esClient.bulk as unknown as jest.Mock).mockResolvedValue({
        errors: true,
        items: [
          {
            index: {
              _id: 'case-A',
              status: 400,
              error: { reason: 'mapper_parsing_exception' },
            },
          },
        ],
      });

      await expect(writer.bulkUpsertCasesAwait([makeCase('case-A')])).resolves.toBeUndefined();

      const childLogger = (logger.get as jest.Mock).mock.results[0]?.value ?? logger;
      expect(childLogger.warn).toHaveBeenCalledWith(
        expect.stringMatching(/bulk-upsert item failed.*case-A.*status=400.*retryable=false/)
      );
    });

    it('skips dispatch on empty input', async () => {
      const { writer, esClient } = buildWriterUnderTest();

      await writer.bulkUpsertCasesAwait([]);
      expect(esClient.bulk).not.toHaveBeenCalled();
    });
  });

  describe('fireAndForget logging', () => {
    /**
     * When a single-case write exhausts its retry budget on a
     * transient ES 5xx, the case is temporarily missing from
     * analytics; reconciliation repairs it on the next tick. The
     * post-retry log uses WARN so transient blips don't generate
     * ERROR alert spam.
     */
    it('downgrades post-retry-budget failures to WARN (not ERROR)', async () => {
      const { writer, esClient, logger } = buildWriterUnderTest();
      (esClient.index as unknown as jest.Mock).mockRejectedValue(new Error('boom'));

      writer.upsertCase(makeCase('case-A'));
      await new Promise((r) => setTimeout(r, 100));

      const childLogger = (logger.get as jest.Mock).mock.results[0]?.value ?? logger;
      expect(childLogger.error).not.toHaveBeenCalled();
      expect(childLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('write failed after'),
        expect.objectContaining({ error: expect.any(Error) })
      );
    });

    it.each([
      ['upsertCase', (writer: CasesAnalyticsV2Writer) => writer.upsertCase(makeCase('case-A'))],
      [
        'bulkUpsertCases',
        (writer: CasesAnalyticsV2Writer) => writer.bulkUpsertCases([makeCase('case-A')]),
      ],
    ])('%s logs a rejected preview search at WARN and writes nothing', async (_, write) => {
      const { writer, esClient, savedObjectsClient, logger } = buildWriterUnderTest();
      savedObjectsClient.search.mockRejectedValue(new Error('preview boom'));

      expect(() => write(writer)).not.toThrow();
      await new Promise((r) => setTimeout(r, 100));

      expect(savedObjectsClient.search).toHaveBeenCalledTimes(2);
      expect(esClient.index).not.toHaveBeenCalled();
      expect(esClient.bulk).not.toHaveBeenCalled();
      const childLogger = (logger.get as jest.Mock).mock.results[0]?.value ?? logger;
      expect(childLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('preview boom'),
        expect.objectContaining({ error: expect.any(Error) })
      );
    });
  });
});

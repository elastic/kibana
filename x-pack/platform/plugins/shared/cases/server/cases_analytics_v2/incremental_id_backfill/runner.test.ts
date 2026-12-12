/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Mocked } from 'vitest';
import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { CASE_SAVED_OBJECT } from '../../../common/constants';
import { CASE_INDEX_NAME } from '../constants';
import type { CasesAnalyticsV2WriterContract } from '../writer';
import { runIncrementalIdBackfill } from './runner';

const hit = (id: string, spaceId?: string) => ({
  _index: CASE_INDEX_NAME,
  _id: id,
  _source: spaceId ? { space_id: spaceId } : {},
  sort: [id],
});

const searchResponse = (hits: Array<ReturnType<typeof hit>>) =>
  ({ hits: { hits } } as unknown as Awaited<
    ReturnType<ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>['search']>
  >);

const caseSo = (id: string, incrementalId: number | null, extra: object = {}) => ({
  type: CASE_SAVED_OBJECT,
  id,
  attributes: { incremental_id: incrementalId },
  references: [],
  ...extra,
});

describe('runIncrementalIdBackfill', () => {
  const logger = loggerMock.create();
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let savedObjectsClient: ReturnType<typeof savedObjectsClientMock.create>;
  let writer: Mocked<CasesAnalyticsV2WriterContract>;

  beforeEach(() => {
    vi.clearAllMocks();
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    savedObjectsClient = savedObjectsClientMock.create();
    writer = {
      upsertCase: vi.fn(),
      deleteCase: vi.fn(),
      bulkUpsertCases: vi.fn(),
      bulkDeleteCases: vi.fn(),
      bulkUpsertCasesAwait: vi.fn().mockResolvedValue(undefined),
    };
  });

  const run = (signal?: AbortSignal, deadline?: number, startAfter?: string) =>
    runIncrementalIdBackfill({
      esClient,
      savedObjectsClient,
      writer,
      logger,
      signal,
      deadline,
      startAfter,
    });

  it('queries only .cases docs missing case.incremental_id, tolerating a missing index', async () => {
    esClient.search.mockResolvedValueOnce(searchResponse([]));

    await expect(run()).resolves.toEqual({ repaired: 0, completed: true });

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: CASE_INDEX_NAME,
        ignore_unavailable: true,
        query: { bool: { must_not: [{ exists: { field: 'case.incremental_id' } }] } },
      }),
      { signal: undefined }
    );
    expect(savedObjectsClient.bulkGet).not.toHaveBeenCalled();
    expect(writer.bulkUpsertCasesAwait).not.toHaveBeenCalled();
  });

  it('re-emits only cases whose SO now has an incremental id, read from their own space', async () => {
    esClient.search.mockResolvedValueOnce(
      searchResponse([hit('numbered', 'space-a'), hit('unnumbered'), hit('deleted', 'space-b')])
    );
    const numbered = caseSo('numbered', 7);
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        numbered,
        caseSo('unnumbered', null),
        caseSo('deleted', null, {
          error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
        }),
      ],
    } as never);

    await expect(run()).resolves.toEqual({ repaired: 1, completed: true });

    expect(savedObjectsClient.bulkGet).toHaveBeenCalledWith([
      { type: CASE_SAVED_OBJECT, id: 'numbered', namespaces: ['space-a'] },
      { type: CASE_SAVED_OBJECT, id: 'unnumbered', namespaces: ['default'] },
      { type: CASE_SAVED_OBJECT, id: 'deleted', namespaces: ['space-b'] },
    ]);
    expect(writer.bulkUpsertCasesAwait).toHaveBeenCalledWith([numbered]);
  });

  it('pages with search_after until a partial page is returned', async () => {
    const fullPage = Array.from({ length: 250 }, (_, i) => hit(`case-${i}`));
    esClient.search
      .mockResolvedValueOnce(searchResponse(fullPage))
      .mockResolvedValueOnce(searchResponse([hit('case-last')]));
    savedObjectsClient.bulkGet.mockResolvedValue({ saved_objects: [] });

    await run();

    expect(esClient.search).toHaveBeenCalledTimes(2);
    expect(esClient.search.mock.calls[0][0]).not.toHaveProperty('search_after');
    expect(esClient.search.mock.calls[1][0]).toEqual(
      expect.objectContaining({ search_after: ['case-249'] })
    );
  });

  it('resumes after the given case id', async () => {
    esClient.search.mockResolvedValueOnce(searchResponse([]));

    await run(undefined, undefined, 'case-100');

    expect(esClient.search.mock.calls[0][0]).toEqual(
      expect.objectContaining({ search_after: ['case-100'] })
    );
  });

  it('skips hits without an _id but still advances past them', async () => {
    const fullPage = Array.from({ length: 250 }, (_, i) => ({
      ...hit(`case-${i}`),
      _id: undefined,
    }));
    esClient.search
      .mockResolvedValueOnce(searchResponse(fullPage as never))
      .mockResolvedValueOnce(searchResponse([]));

    await expect(run()).resolves.toEqual({ repaired: 0, completed: true });

    expect(savedObjectsClient.bulkGet).not.toHaveBeenCalled();
    expect(esClient.search.mock.calls[1][0]).toEqual(
      expect.objectContaining({ search_after: ['case-249'] })
    );
  });

  it('rejects a page whose last sort value is not a case id instead of looping', async () => {
    esClient.search.mockResolvedValueOnce(searchResponse([{ ...hit('numbered'), sort: [] }]));

    await expect(run()).rejects.toThrow('non-string case.id sort value');
    expect(savedObjectsClient.bulkGet).not.toHaveBeenCalled();
  });

  it('propagates a write failure so the caller retries the pass', async () => {
    esClient.search.mockResolvedValueOnce(searchResponse([hit('numbered')]));
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [caseSo('numbered', 1)],
    } as never);
    writer.bulkUpsertCasesAwait.mockRejectedValueOnce(new Error('bulk failed'));

    await expect(run()).rejects.toThrow('bulk failed');
  });

  it('throws without searching when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(run(controller.signal)).rejects.toThrow('aborted');
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('passes the signal to the search and skips the page when aborted mid-search', async () => {
    const controller = new AbortController();
    esClient.search.mockImplementationOnce(async () => {
      controller.abort();
      return searchResponse([hit('numbered')]);
    });

    await expect(run(controller.signal)).rejects.toThrow('aborted');
    expect(esClient.search).toHaveBeenCalledWith(expect.anything(), {
      signal: controller.signal,
    });
    expect(savedObjectsClient.bulkGet).not.toHaveBeenCalled();
    expect(writer.bulkUpsertCasesAwait).not.toHaveBeenCalled();
  });

  it.each([
    ['timed out', { timed_out: true }],
    ['had shard failures', { _shards: { total: 1, successful: 0, failed: 1 } }],
  ])('rejects a search response that %s instead of completing the pass', async (_, extra) => {
    esClient.search.mockResolvedValueOnce({
      ...searchResponse([hit('numbered')]),
      ...extra,
    } as never);

    await expect(run()).rejects.toThrow('incomplete search response');
    expect(savedObjectsClient.bulkGet).not.toHaveBeenCalled();
  });

  it('stops before the next page once the deadline passes and reports where to resume', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    const deadline = 1_000;
    nowSpy.mockReturnValueOnce(deadline - 1).mockReturnValue(deadline);
    const fullPage = Array.from({ length: 250 }, (_, i) => hit(`case-${i}`));
    esClient.search.mockResolvedValueOnce(searchResponse(fullPage));
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [caseSo('case-0', 3)],
    } as never);

    try {
      await expect(run(undefined, deadline)).resolves.toEqual({
        repaired: 1,
        completed: false,
        resumeAfter: 'case-249',
      });
    } finally {
      nowSpy.mockRestore();
    }

    expect(esClient.search).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('paused at its time budget'));
  });

  it('does not start a page when the deadline has already passed, keeping the resume point', async () => {
    await expect(run(undefined, Date.now() - 1, 'case-100')).resolves.toEqual({
      repaired: 0,
      completed: false,
      resumeAfter: 'case-100',
    });
    expect(esClient.search).not.toHaveBeenCalled();
  });
});

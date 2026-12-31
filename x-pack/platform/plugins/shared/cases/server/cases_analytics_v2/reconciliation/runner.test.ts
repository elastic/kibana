/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { makeCase, makeWriterMock } from '../__test_helpers__';
import { RECONCILIATION_PAGE_SIZE } from './constants';
import { runReconciliation } from './runner';

describe('runReconciliation', () => {
  const logger = loggerMock.create();

  /**
   * Each test gets its own SO client + mocked writer so call counts and
   * mock state never leak across tests. Templates / cases relevant to the
   * test are passed as the `cases` arg.
   */
  const casePage = (cases: Array<ReturnType<typeof makeCase>>, pitId = 'new-pit') => ({
    took: 1,
    timed_out: false,
    _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
    pit_id: pitId,
    hits: {
      hits: cases.map(({ id, type, attributes, namespaces, references }, i) => ({
        _id: `cases:${id}`,
        _index: '.kibana_alerting_cases',
        _source: { type, cases: attributes, namespaces, references },
        sort: [i],
      })),
    },
  });
  const setup = (cases: Array<ReturnType<typeof makeCase>> = []) => {
    const client = savedObjectsClientMock.create();
    client.search.mockResolvedValueOnce(casePage(cases)).mockResolvedValue(casePage([]));
    return { client, writer: makeWriterMock() };
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('reconciles cases updated since lastRunAt', async () => {
    // Updated since lastRunAt — the "patched after a missed write" path.
    const { client, writer } = setup([
      makeCase('case-B', {
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-05T00:00:00.000Z',
      }),
    ]);

    const result = await runReconciliation({
      savedObjectsClient: client,
      writer,
      logger,
      lastRunAt: '2026-05-04T00:00:00.000Z',
    });

    expect(writer.bulkUpsertCasesAwait).toHaveBeenCalledTimes(1);
    expect(writer.bulkUpsertCasesAwait).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: 'case-B' })])
    );
    expect(result.processed).toBe(1);
  });

  it('hands the writer each case rebuilt from its raw hit, space and references included', async () => {
    const so = {
      ...makeCase('case-A'),
      namespaces: ['space-1'],
      references: [{ type: 'action', id: 'connector-1', name: 'connectorId' }],
    };
    const { client, writer } = setup([so]);

    await runReconciliation({ savedObjectsClient: client, writer, logger, lastRunAt: undefined });

    expect(writer.bulkUpsertCasesAwait).toHaveBeenCalledWith([so]);
  });

  it('rejects without a new cursor when the writer fails, so the caller keeps the old one', async () => {
    const { client, writer } = setup([makeCase('case-A')]);
    writer.bulkUpsertCasesAwait.mockRejectedValue(
      new Error('Incomplete case observable preview search')
    );

    await expect(
      runReconciliation({
        savedObjectsClient: client,
        writer,
        logger,
        lastRunAt: '2026-05-04T00:00:00.000Z',
      })
    ).rejects.toThrow('Incomplete case observable preview search');
    expect(client.closePointInTime).toHaveBeenCalledWith('new-pit');
  });

  it('reconciles never-patched cases created since lastRunAt and skips older never-patched cases', async () => {
    // A newly-created case whose writer hook failed has
    // `updated_at: null` until someone patches it. The null branch is
    // gated on `created_at > lastRunAt` so:
    //   - `case-A` (created since lastRunAt) surfaces — typical
    //     "writer dropped the create" recovery path.
    //   - `case-orphan` (created long ago, never patched, doc
    //     missing from `.cases` due to e.g. an out-of-band ES delete)
    //     does NOT surface here. `POST /reset` clears the cursor and
    //     re-walks every case; that is the documented recovery path
    //     for drift on never-patched cases predating the cursor.
    const { client, writer } = setup([
      makeCase('case-A', { createdAt: '2026-05-05T00:00:00.000Z', updatedAt: null }),
      makeCase('case-orphan', { createdAt: '2024-01-01T00:00:00.000Z', updatedAt: null }),
    ]);

    const result = await runReconciliation({
      savedObjectsClient: client,
      writer,
      logger,
      lastRunAt: '2026-05-04T00:00:00.000Z',
    });

    // The mocked search returns both cases regardless of the filter
    // (filter evaluation is on the SO repository, not in the mock).
    // The runner forwards every returned doc to the writer, so this
    // assertion is necessarily structural-only — it is the companion
    // structural-shape test below that locks the actual filter.
    expect(writer.bulkUpsertCasesAwait).toHaveBeenCalledTimes(1);
    expect(result.processed).toBe(2);
  });

  it('covers the refresh window for SO-only edits, case edits and recently created cases', async () => {
    const { client, writer } = setup([]);
    const lastRunAt = '2026-05-04T00:00:00.000Z';
    const updatedSince = { gt: `${lastRunAt}||-30s` };

    await runReconciliation({
      savedObjectsClient: client,
      writer,
      logger,
      lastRunAt,
    });

    expect(client.search.mock.calls[0][0].query).toEqual({
      bool: {
        should: [
          { range: { updated_at: updatedSince } },
          { range: { 'cases.updated_at': updatedSince } },
          {
            bool: {
              must_not: { exists: { field: 'cases.updated_at' } },
              filter: { range: { 'cases.created_at': updatedSince } },
            },
          },
        ],
        minimum_should_match: 1,
      },
    });
  });

  it('walks every case when lastRunAt is undefined (first-ever run / post-reset)', async () => {
    // No cursor → no filter → walks every case. This is the path
    // `/reset` depends on after it clears the task state.
    const { client, writer } = setup([
      makeCase('case-A', { createdAt: '2024-01-01T00:00:00.000Z', updatedAt: null }),
      makeCase('case-B', {
        createdAt: '2025-06-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      }),
    ]);

    const result = await runReconciliation({
      savedObjectsClient: client,
      writer,
      logger,
      lastRunAt: undefined,
    });

    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({ query: undefined, sort: ['_shard_doc'] })
    );
    // Both cases land in a single bulk dispatch (one page → one bulk).
    expect(writer.bulkUpsertCasesAwait).toHaveBeenCalledTimes(1);
    expect(writer.bulkUpsertCasesAwait).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'case-A' }),
        expect.objectContaining({ id: 'case-B' }),
      ])
    );
    expect(result.processed).toBe(2);
  });

  it('pages across all spaces with the last sort value and latest PIT id', async () => {
    const { client, writer } = setup(
      Array.from({ length: RECONCILIATION_PAGE_SIZE }, (_, i) => makeCase(`case-${i}`))
    );

    await runReconciliation({
      savedObjectsClient: client,
      writer,
      logger,
      lastRunAt: undefined,
    });

    // The PIT open must carry the cross-namespace sentinel — the
    // PIT captures the snapshot the page reads walk against, so a
    // default-only PIT would invisibly cap the walk even if the
    // page reads asked for `['*']`.
    expect(client.openPointInTimeForType).toHaveBeenCalledWith(
      'cases',
      expect.objectContaining({ namespaces: ['*'] })
    );
    expect(client.search).toHaveBeenCalledTimes(2);
    for (const [request] of client.search.mock.calls) expect(request.namespaces).toEqual(['*']);
    expect(client.search.mock.calls[1][0]).toMatchObject({
      pit: { id: 'new-pit' },
      search_after: [RECONCILIATION_PAGE_SIZE - 1],
    });
    expect(client.closePointInTime).toHaveBeenCalledWith('new-pit');
  });

  it('advances the cursor to tick start time on successful drain', async () => {
    const { client, writer } = setup([]); // empty → immediate drain

    const before = Date.now();
    const result = await runReconciliation({
      savedObjectsClient: client,
      writer,
      logger,
      lastRunAt: '2026-05-01T00:00:00.000Z',
    });
    const after = Date.now();

    // newLastRunAt should be an ISO timestamp captured between
    // `before` and `after` (tickStartedAt is set before any I/O).
    const cursorMs = new Date(result.newLastRunAt).getTime();
    expect(cursorMs).toBeGreaterThanOrEqual(before);
    expect(cursorMs).toBeLessThanOrEqual(after);
  });

  it('throws before fetching a page when the abort signal is already tripped, leaving the cursor to be pinned by the caller', async () => {
    const { client, writer } = setup([
      makeCase('case-A', {
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-02T00:00:00.000Z',
      }),
    ]);
    const controller = new AbortController();
    controller.abort();

    await expect(
      runReconciliation({
        savedObjectsClient: client,
        writer,
        logger,
        lastRunAt: undefined,
        signal: controller.signal,
      })
    ).rejects.toThrow(/aborted/);

    // Bailed before the page read + bulk dispatch — no docs mirrored.
    expect(client.search).not.toHaveBeenCalled();
    expect(writer.bulkUpsertCasesAwait).not.toHaveBeenCalled();
    // PIT is opened before the loop; the finally-close must still run.
    expect(client.closePointInTime).toHaveBeenCalledTimes(1);
  });

  it('closes the PIT even if the case search throws', async () => {
    const client = savedObjectsClientMock.create();
    const writer = makeWriterMock();
    client.search.mockRejectedValue(new Error('boom'));

    await expect(
      runReconciliation({
        savedObjectsClient: client,
        writer,
        logger,
        lastRunAt: undefined,
      })
    ).rejects.toThrow('boom');

    // PIT leak prevention — `closePointInTime` runs in `finally`.
    expect(client.closePointInTime).toHaveBeenCalledTimes(1);
    expect(client.closePointInTime).toHaveBeenCalledWith('some_pit_id');
  });

  it.each([
    { timed_out: true },
    { _shards: { total: 2, successful: 1, failed: 1 } },
    { _shards: { total: 0, successful: 0, failed: 0 } },
  ])('does not advance the cursor on an incomplete PIT search: %j', async (partial) => {
    const client = savedObjectsClientMock.create();
    const writer = makeWriterMock();
    client.search.mockResolvedValue({ ...casePage([]), ...partial });

    await expect(
      runReconciliation({ savedObjectsClient: client, writer, logger, lastRunAt: undefined })
    ).rejects.toThrow('Incomplete case reconciliation search');
    expect(writer.bulkUpsertCasesAwait).not.toHaveBeenCalled();
    expect(client.closePointInTime).toHaveBeenCalledWith('new-pit');
  });
});

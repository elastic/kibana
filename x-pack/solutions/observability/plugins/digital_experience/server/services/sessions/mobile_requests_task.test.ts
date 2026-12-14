/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import { coreMock, elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { TaskCost, type TaskDefinitionRegistry } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  MOBILE_REQUESTS_INDEX_BASE,
  MOBILE_REQUESTS_TASK_TYPE,
  MOBILE_REQUESTS_VERSION,
} from '../../../common/sessions';
import { esqlMaxRows } from './esql_max_rows';
import type { MobileRequestRollup } from './mobile_request_rollup_documents';
import {
  rangesOfWindows,
  registerMobileRequestsTask,
  runMobileRequestsTask,
  type MobileRequestsTaskState,
  type RunMobileRequestsTaskParams,
} from './mobile_requests_task';
import {
  getSessionsIndices,
  oldestSessionsWeek,
  putSessionsIndexTemplate,
  sessionsIndexTemplateExists,
} from './sessions_index';
import { NO_API_KEY_MESSAGE, newerVersionMessage } from './sessions_task';
import { lookbackStart, queryEsql, writePlacedDocuments } from './summarize_sessions';
import type { SummaryQuery } from './summary_queries';

jest.mock('./sessions_index');
jest.mock('./esql_max_rows');
jest.mock('./summarize_sessions');

const MINUTE_MS = 60 * 1000;
const NOW = Date.parse('2026-11-10T12:00:00.000Z');
const AT = new Date(NOW).toISOString();
/** The newest closed window: a minute's sync delay before now. */
const UNTIL = NOW - MINUTE_MS;
const WEEK_INDEX = `${MOBILE_REQUESTS_INDEX_BASE}-2026.11.09`;
const WEEK_START = '2026-11-09T00:00:00.000Z';
const iso = (timeMs: number) => new Date(timeMs).toISOString();
const minutesAgo = (minutes: number) => NOW - minutes * MINUTE_MS;

type Row = Record<string, estypes.FieldValue>;

const esqlResult = (rows: Row[]): estypes.EsqlEsqlResult => {
  const names = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return {
    columns: names.map((name) => ({ name, type: 'keyword' })),
    values: rows.map((row) => names.map((name) => row[name] ?? null)),
  };
};

const rollupRow = (window: number, overrides: Row = {}): Row => ({
  window_start: iso(window),
  service: 'shop-ios',
  method: 'GET',
  endpoint: '/orders/{id}',
  ms: 100,
  cursor_ms: overrides.ms ?? 100,
  count: 1,
  timed: 1,
  sum_ms: 100,
  raw_spans: 1,
  page_key: `${iso(window)}/orders`,
  ...overrides,
});

const isWindowCounts = ({ query }: SummaryQuery) => query.includes('spans = COUNT(*)');

const esError = (statusCode: number) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type: 'security_exception' } },
    headers: {},
    warnings: null,
    meta: {} as never,
  });

/** A task that caught up a minute ago, with both probes just run. */
const caughtUpState: MobileRequestsTaskState = {
  version: MOBILE_REQUESTS_VERSION,
  checkpoint: iso(minutesAgo(2)),
  rangeMs: 60 * MINUTE_MS,
  caughtUp: true,
  lastRunAt: iso(minutesAgo(1)),
  lastSuccessAt: iso(minutesAgo(1)),
  lastError: null,
  apiKeyInvalid: false,
  failedApiKeyId: null,
  summariesFrom: WEEK_START,
  lastWriteAt: iso(minutesAgo(5)),
  summarizedFrom: WEEK_START,
  windowCounts: {},
  lastFullProbeAt: AT,
  lastRecentProbeAt: AT,
};

describe('runMobileRequestsTask', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let internalClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  const { signal } = new AbortController();

  const run = (
    state: MobileRequestsTaskState,
    overrides: Partial<RunMobileRequestsTaskParams> = {}
  ) =>
    runMobileRequestsTask({
      state,
      esClient,
      apiKeyId: 'key-1',
      internalClient,
      signal,
      logger,
      now: NOW,
      retention: { enabled: false, periodDays: 30 },
      ...overrides,
    });

  /** Answers the rollup queries page by page, and the window counts with `counts`. */
  const answer = (pages: Row[][], counts: Row[] = []) => {
    const remaining = [...pages];
    jest
      .mocked(queryEsql)
      .mockImplementation(async (_client, query) =>
        esqlResult(isWindowCounts(query) ? counts : (remaining.shift() ?? []))
      );
  };

  const rollupQueries = () =>
    jest.mocked(queryEsql).mock.calls.filter(([, query]) => !isWindowCounts(query));
  const written = (call: number): MobileRequestRollup[] =>
    jest.mocked(writePlacedDocuments).mock.calls[call][2] as MobileRequestRollup[];

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    internalClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggingSystemMock.createLogger();
    jest.mocked(sessionsIndexTemplateExists).mockResolvedValue(true);
    jest.mocked(getSessionsIndices).mockResolvedValue([WEEK_INDEX]);
    jest.mocked(oldestSessionsWeek).mockReturnValue(Date.parse(WEEK_START));
    jest.mocked(esqlMaxRows).mockResolvedValue(1000);
    jest.mocked(lookbackStart).mockReturnValue(NOW - 24 * 60 * MINUTE_MS);
    jest
      .mocked(writePlacedDocuments)
      .mockImplementation(async (_client, _base, placed) => placed.length);
    answer([]);
  });

  afterEach(() => {
    jest.resetAllMocks();
    jest.restoreAllMocks();
  });

  it('records that it has no API key, and reads nothing', async () => {
    const { state } = await run(caughtUpState, { esClient: undefined });

    expect(state).toEqual({
      ...caughtUpState,
      lastRunAt: AT,
      lastError: { message: NO_API_KEY_MESSAGE, at: AT },
    });
    expect(queryEsql).not.toHaveBeenCalled();
  });

  it('leaves rollups built by a newer Kibana alone', async () => {
    const newer = { ...caughtUpState, version: MOBILE_REQUESTS_VERSION + 1 };

    const { state } = await run(newer);

    expect(state.lastError).toEqual({
      message: newerVersionMessage(MOBILE_REQUESTS_VERSION + 1, MOBILE_REQUESTS_VERSION),
      at: AT,
    });
    expect(putSessionsIndexTemplate).not.toHaveBeenCalled();
    expect(queryEsql).not.toHaveBeenCalled();
  });

  it('rolls up the closed windows since the checkpoint and advances it', async () => {
    const window = minutesAgo(2);
    answer(
      [[rollupRow(window, { raw_spans: 3, count: 2 })]],
      [{ window_start: iso(window), spans: 3 }]
    );

    const result = await run(caughtUpState);

    expect(rollupQueries()).toHaveLength(1);
    expect(rollupQueries()[0][1].params).toEqual([
      { rollup_from: iso(window) },
      { rollup_to: iso(UNTIL) },
    ]);
    expect(writePlacedDocuments).toHaveBeenCalledWith(
      esClient,
      MOBILE_REQUESTS_INDEX_BASE,
      expect.any(Array),
      signal,
      logger,
      true
    );
    expect(written(0).map(({ document }) => document.count)).toEqual([2]);
    expect(result.runAt).toBeUndefined();
    expect(result.state).toEqual(
      expect.objectContaining({
        checkpoint: iso(UNTIL),
        caughtUp: true,
        lastSuccessAt: AT,
        lastWriteAt: AT,
        lastError: null,
        windowCounts: { [String(window)]: 3 },
      })
    );
  });

  it('keeps each window’s spans when its rebuild started as its baseline', async () => {
    const state = { ...caughtUpState, checkpoint: iso(minutesAgo(3)) };
    answer([[rollupRow(minutesAgo(3))]], [{ window_start: iso(minutesAgo(3)), spans: 1 }]);

    const result = await run(state);

    // A window without spans has no baseline to keep: none counts as zero.
    expect(result.state.windowCounts).toEqual({ [String(minutesAgo(3))]: 1 });
    expect(result.state.lastWriteAt).toBe(AT);
  });

  it('widens its range when the rows are few', async () => {
    const { state } = await run(caughtUpState);

    expect(state.rangeMs).toBe(120 * MINUTE_MS);
  });

  it('narrows its range when a range fills a response', async () => {
    jest.mocked(esqlMaxRows).mockResolvedValue(2);
    const window = minutesAgo(2);
    answer([
      [
        rollupRow(window, { page_key: 'a' }),
        rollupRow(window, { endpoint: '/cart', page_key: 'b' }),
      ],
      [rollupRow(window, { endpoint: '/cart', page_key: 'b', ms: 300, sum_ms: 300 })],
    ]);

    const { state } = await run(caughtUpState);

    expect(state.rangeMs).toBe(30 * MINUTE_MS);
  });

  it('splits a range of several windows whose response fills into halves, instead of paging it', async () => {
    jest.mocked(esqlMaxRows).mockResolvedValue(2);
    const state = { ...caughtUpState, checkpoint: iso(minutesAgo(3)) };
    answer(
      [
        [rollupRow(minutesAgo(3), { page_key: 'a' }), rollupRow(minutesAgo(2), { page_key: 'b' })],
        [rollupRow(minutesAgo(3), { page_key: 'a', count: 2, raw_spans: 2 })],
        [rollupRow(minutesAgo(2), { page_key: 'b', count: 3, raw_spans: 3 })],
      ],
      [
        { window_start: iso(minutesAgo(3)), spans: 2 },
        { window_start: iso(minutesAgo(2)), spans: 3 },
      ]
    );

    const result = await run(state);

    expect(rollupQueries().map(([, { params }]) => params)).toEqual([
      [{ rollup_from: iso(minutesAgo(3)) }, { rollup_to: iso(UNTIL) }],
      [{ rollup_from: iso(minutesAgo(3)) }, { rollup_to: iso(minutesAgo(2)) }],
      [{ rollup_from: iso(minutesAgo(2)) }, { rollup_to: iso(UNTIL) }],
    ]);
    // The full response is never written: each half is, from its own complete response.
    expect(written(0).map(({ document }) => document.count)).toEqual([2]);
    expect(written(1).map(({ document }) => document.count)).toEqual([3]);
    expect(jest.mocked(writePlacedDocuments).mock.calls.map((call) => call[5])).toEqual([
      true,
      true,
    ]);
    expect(result.state).toEqual(
      expect.objectContaining({
        checkpoint: iso(UNTIL),
        rangeMs: 30 * MINUTE_MS,
        windowCounts: { [String(minutesAgo(3))]: 2, [String(minutesAgo(2))]: 3 },
      })
    );
  });

  it('holds the last rollup of a full page for the next page, which starts after its last row', async () => {
    jest.mocked(esqlMaxRows).mockResolvedValue(2);
    const window = minutesAgo(2);
    answer([
      [
        rollupRow(window, { page_key: 'a' }),
        rollupRow(window, { endpoint: '/cart', page_key: 'b' }),
      ],
      [rollupRow(window, { endpoint: '/cart', page_key: 'b', ms: 300, sum_ms: 300 })],
    ]);

    await run(caughtUpState);

    expect(rollupQueries()).toHaveLength(2);
    const [, second] = rollupQueries();
    expect(second[1].params).toEqual(
      expect.arrayContaining([{ rollup_after_key: 'b' }, { rollup_after_ms: 100 }])
    );
    expect(written(0).map(({ document }) => document.endpoint)).toEqual(['/orders/{id}']);
    expect(written(1).map(({ document }) => document.duration.histogram)).toEqual([
      { values: [100, 300], counts: [1, 1] },
    ]);
    // Every write waits until it is searchable, so the checkpoint never runs ahead of it.
    expect(jest.mocked(writePlacedDocuments).mock.calls.map((call) => call[5])).toEqual([
      true,
      true,
    ]);
  });

  it('folds a rollup whose rows go on over pages into one exact rollup', async () => {
    jest.mocked(esqlMaxRows).mockResolvedValue(2);
    const window = minutesAgo(2);
    const failedSample = {
      slowest_failed_ms: 900,
      slowest_failed_sample: `${iso(window)} trace-b`,
    };
    answer(
      [
        [
          rollupRow(window, { page_key: 'a', ms: 100, raw_spans: 2 }),
          rollupRow(window, { page_key: 'a', ms: 200, sum_ms: 200 }),
        ],
        [
          rollupRow(window, {
            page_key: 'a',
            ms: 900,
            sum_ms: 900,
            server_errors: 1,
            slowest_ms: 900,
            slowest_sample: `${iso(window)} trace-b`,
            ...failedSample,
          }),
        ],
      ],
      [{ window_start: iso(window), spans: 4 }]
    );

    const { state } = await run(caughtUpState);

    // The first page wrote nothing: its only rollup went on into the next.
    expect(written(0)).toEqual([]);
    const [{ document }] = written(1);
    expect(document).toEqual(
      expect.objectContaining({
        count: 3,
        server_errors: 1,
        raw_spans: 4,
        slowest: { duration_ms: 900, trace_id: 'trace-b', start: iso(window) },
        slowest_failed: { duration_ms: 900, trace_id: 'trace-b', start: iso(window) },
      })
    );
    expect(document.duration).toEqual({
      sum_ms: 1200,
      count: 3,
      histogram: { values: [100, 200, 900], counts: [1, 1, 1] },
      histogram_rounded: false,
    });
    expect(state.checkpoint).toBe(iso(UNTIL));
    expect(state.windowCounts).toEqual({ [String(window)]: 4 });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('keeps the ranges rolled up before a failed write, and retries the failed one smaller', async () => {
    const state = { ...caughtUpState, checkpoint: iso(minutesAgo(5)), rangeMs: 2 * MINUTE_MS };
    answer(
      [[rollupRow(minutesAgo(5))], [rollupRow(minutesAgo(2))]],
      [{ window_start: iso(minutesAgo(5)), spans: 1 }]
    );
    jest
      .mocked(writePlacedDocuments)
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(
        new Error('Writing session summaries failed: document_parsing_exception: bad')
      );

    const failed = await run(state);

    expect(failed.state).toEqual(
      expect.objectContaining({
        checkpoint: iso(minutesAgo(3)),
        // Doubled after the quiet first range, then halved for the failed one.
        rangeMs: 2 * MINUTE_MS,
        windowCounts: { [String(minutesAgo(5))]: 1 },
        lastSuccessAt: caughtUpState.lastSuccessAt,
        lastError: {
          message: expect.stringContaining('document_parsing_exception'),
          at: AT,
        },
        apiKeyInvalid: false,
      })
    );
    expect(failed.runAt).toBeUndefined();
    // Only the range rolled up whole replaced its older generations; the failed one kept its own.
    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(esClient.deleteByQuery.mock.calls[0][0])).toContain(
      `"gte":"${iso(minutesAgo(5))}","lt":"${iso(minutesAgo(3))}"`
    );

    jest.mocked(queryEsql).mockReset();
    jest
      .mocked(writePlacedDocuments)
      .mockImplementation(async (_client, _base, placed) => placed.length);
    answer([[rollupRow(minutesAgo(2))]]);

    const retried = await run(failed.state);

    expect(rollupQueries()[0][1].params).toEqual([
      { rollup_from: iso(minutesAgo(3)) },
      { rollup_to: iso(UNTIL) },
    ]);
    expect(retried.state).toEqual(
      expect.objectContaining({ checkpoint: iso(UNTIL), lastError: null, lastSuccessAt: AT })
    );
  });

  it('leaves a range that runs out of time mid-way for the next run, at half the size', async () => {
    jest.mocked(esqlMaxRows).mockResolvedValue(2);
    const window = minutesAgo(2);
    answer([
      [
        rollupRow(window, { page_key: 'a' }),
        rollupRow(window, { endpoint: '/cart', page_key: 'b' }),
      ],
      [rollupRow(window, { endpoint: '/cart', page_key: 'b', ms: 300 })],
    ]);
    const started = Date.now();
    // The run starts, starts its range, then finds its budget spent before the second page.
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(started)
      .mockReturnValueOnce(started)
      .mockReturnValue(started + 50 * 1000);

    const result = await run(caughtUpState);

    expect(rollupQueries()).toHaveLength(1);
    expect(written(0).map(({ document }) => document.endpoint)).toEqual(['/orders/{id}']);
    expect(result.state).toEqual(
      expect.objectContaining({
        checkpoint: caughtUpState.checkpoint,
        rangeMs: 30 * MINUTE_MS,
        lastError: null,
        lastSuccessAt: AT,
        stalledRuns: 0,
        resume: expect.objectContaining({ window: iso(window), afterKey: 'a' }),
      })
    );
    expect(result.runAt).toBeInstanceOf(Date);
    // The window isn't whole: none of its older generations is deleted yet.
    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
  });

  it('probes a horizon of more windows than a response holds in slices that each fit', async () => {
    jest.mocked(esqlMaxRows).mockResolvedValue(100);
    const late = UNTIL - 20 * 60 * MINUTE_MS;
    const state = {
      ...caughtUpState,
      checkpoint: iso(UNTIL),
      lastFullProbeAt: iso(minutesAgo(61)),
      windowCounts: { [String(late)]: 1 },
    };
    answer([[rollupRow(late, { raw_spans: 2 })]], [{ window_start: iso(late), spans: 2 }]);

    const { state: next } = await run(state);

    const slices = jest
      .mocked(queryEsql)
      .mock.calls.filter(([, query]) => isWindowCounts(query))
      .map(([, query]) => query.params as Array<Record<string, string>>);
    // A day of minutes in slices of at most 100 windows, then the dirty window before and after.
    expect(slices).toHaveLength(Math.ceil((24 * 60) / 100) + 2);
    for (const [{ rollup_from: from }, { rollup_to: to }] of slices) {
      expect(Date.parse(to) - Date.parse(from)).toBeLessThanOrEqual(100 * MINUTE_MS);
    }
    expect(rollupQueries()).toHaveLength(1);
    expect(next.windowCounts?.[String(late)]).toBe(2);
  });

  it('rolls up a window again when its spans grew or shrank since it was rolled up', async () => {
    const dirty = minutesAgo(10);
    const shrunk = minutesAgo(5);
    const state = {
      ...caughtUpState,
      checkpoint: iso(UNTIL),
      lastRecentProbeAt: iso(minutesAgo(10)),
      windowCounts: { [String(dirty)]: 5, [String(shrunk)]: 4 },
    };
    answer(
      [[rollupRow(dirty, { raw_spans: 6 })]],
      [
        { window_start: iso(dirty), spans: 6 },
        { window_start: iso(shrunk), spans: 2 },
      ]
    );

    const { state: next } = await run(state);

    // A shrunk window was counted more than it has, as when a copy moved a span between pages.
    expect(rollupQueries().map(([, query]) => query.params)).toEqual([
      [{ rollup_from: iso(dirty) }, { rollup_to: iso(dirty + MINUTE_MS) }],
      [{ rollup_from: iso(shrunk) }, { rollup_to: iso(shrunk + MINUTE_MS) }],
    ]);
    // Each rebuild replaces the window's older generations, such as a key a request moved off.
    const [{ document }] = written(0);
    expect(esClient.deleteByQuery.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        conflicts: 'proceed',
        query: {
          bool: {
            filter: [{ range: { '@timestamp': { gte: iso(dirty), lt: iso(dirty + MINUTE_MS) } } }],
            should: [
              { range: { generation: { lt: document.generation } } },
              { bool: { must_not: { exists: { field: 'generation' } } } },
            ],
            minimum_should_match: 1,
          },
        },
      })
    );
    expect(next.windowCounts).toEqual(
      expect.objectContaining({ [String(dirty)]: 6, [String(shrunk)]: 2 })
    );
    expect(next.lastRecentProbeAt).toBe(AT);
    // The recent probe ran; the full one wasn't due.
    expect(next.lastFullProbeAt).toBe(AT);
  });

  it('probes only the newest half hour between full probes', async () => {
    const state = {
      ...caughtUpState,
      checkpoint: iso(UNTIL),
      lastRecentProbeAt: iso(minutesAgo(10)),
    };

    await run(state);

    const [[, counts]] = jest.mocked(queryEsql).mock.calls;
    expect(counts.params).toEqual([
      { rollup_from: iso(UNTIL - 30 * MINUTE_MS) },
      { rollup_to: iso(UNTIL) },
    ]);
  });

  it('probes the whole horizon hourly', async () => {
    const state = {
      ...caughtUpState,
      checkpoint: iso(UNTIL),
      lastFullProbeAt: iso(minutesAgo(61)),
    };

    const { state: next } = await run(state);

    const slices = jest.mocked(queryEsql).mock.calls.map(([, query]) => query.params);
    // A day of minutes, in slices of at most the 1000 windows a response holds.
    expect(slices).toEqual([
      [
        { rollup_from: iso(UNTIL - 24 * 60 * MINUTE_MS) },
        { rollup_to: iso(UNTIL - 440 * MINUTE_MS) },
      ],
      [{ rollup_from: iso(UNTIL - 440 * MINUTE_MS) }, { rollup_to: iso(UNTIL) }],
    ]);
    expect(next.lastFullProbeAt).toBe(AT);
    expect(next.fullProbeFrom).toBeNull();
  });

  it('gets past a dense window over two runs that each read one page, going on from its last key', async () => {
    jest.mocked(esqlMaxRows).mockResolvedValue(2);
    const window = minutesAgo(2);
    answer(
      [
        [
          rollupRow(window, { page_key: 'a' }),
          rollupRow(window, { endpoint: '/cart', page_key: 'b' }),
        ],
        [rollupRow(window, { endpoint: '/cart', page_key: 'b', ms: 300 })],
      ],
      [{ window_start: iso(window), spans: 3 }]
    );
    /** Lets a run read one page: its budget is spent before the next. */
    const onePagePerRun = () => {
      const started = Date.now();
      return jest
        .spyOn(Date, 'now')
        .mockReturnValueOnce(started)
        .mockReturnValueOnce(started)
        .mockReturnValue(started + 50 * 1000);
    };

    const firstRunClock = onePagePerRun();
    const first = await run(caughtUpState);
    expect(first.state.checkpoint).toBe(caughtUpState.checkpoint);
    expect(first.state.resume).toEqual(
      expect.objectContaining({ window: iso(window), afterKey: 'a', spans: 3 })
    );

    firstRunClock.mockRestore();
    onePagePerRun();
    const second = await run(first.state);

    const [, resumed] = rollupQueries();
    expect(resumed[1].params).toEqual(
      expect.arrayContaining([
        { rollup_after_key: 'a' },
        { rollup_after_ms: Number.MAX_SAFE_INTEGER },
      ])
    );
    // The rest of the window keeps the generation its first keys were written with.
    expect(written(1)[0].document.generation).toBe(written(0)[0].document.generation);
    expect(second.state).toEqual(
      expect.objectContaining({
        checkpoint: iso(UNTIL),
        resume: null,
        windowCounts: { [String(window)]: 3 },
        stalledRuns: 0,
      })
    );
    // Whole now: its older generations go.
    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
  });

  it('records runs that end out of time without progress, and fails once they keep doing so', async () => {
    jest.mocked(esqlMaxRows).mockResolvedValue(2);
    const window = minutesAgo(2);
    // One key's rows fill the page: nothing is whole before the budget runs out.
    answer([[rollupRow(window, { page_key: 'a' }), rollupRow(window, { page_key: 'a', ms: 300 })]]);
    const started = Date.now();
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(started)
      .mockReturnValueOnce(started)
      .mockReturnValue(started + 50 * 1000);

    const stalled = await run({ ...caughtUpState, stalledRuns: 2 });

    expect(stalled.state).toEqual(
      expect.objectContaining({
        checkpoint: caughtUpState.checkpoint,
        stalledRuns: 3,
        lastSuccessAt: caughtUpState.lastSuccessAt,
        lastError: { message: expect.stringContaining('No progress in 3 runs'), at: AT },
      })
    );
  });

  it('writes every page of a split range searchable, even when its right half has nothing', async () => {
    jest.mocked(esqlMaxRows).mockResolvedValue(2);
    const state = { ...caughtUpState, checkpoint: iso(minutesAgo(3)) };
    const full = [
      rollupRow(minutesAgo(3), { page_key: 'a' }),
      rollupRow(minutesAgo(3), { endpoint: '/cart', page_key: 'b' }),
    ];
    // The whole range fills, its left half fills and pages, its right half is empty.
    answer([full, full, [], []]);

    const result = await run(state);

    expect(jest.mocked(writePlacedDocuments).mock.calls.map((call) => call[5])).toEqual([
      true,
      true,
      true,
    ]);
    expect(
      jest
        .mocked(writePlacedDocuments)
        .mock.calls.flatMap(([, , placed]) =>
          (placed as MobileRequestRollup[]).map(({ document }) => document.endpoint)
        )
    ).toEqual(['/orders/{id}', '/cart']);
    expect(result.state.checkpoint).toBe(iso(UNTIL));
  });

  it('rolls a window up again in the same run when a copy arrived while it was read', async () => {
    const window = minutesAgo(2);
    const remaining = [[rollupRow(window, { count: 1 })], [rollupRow(window, { count: 2 })]];
    // Before and after the first rebuild: a copy arrived in between; steady after.
    const counts = [2, 3, 3, 3];
    jest
      .mocked(queryEsql)
      .mockImplementation(async (_client, query) =>
        esqlResult(
          isWindowCounts(query)
            ? [{ window_start: iso(window), spans: counts.shift() ?? 3 }]
            : (remaining.shift() ?? [])
        )
      );

    const { state } = await run(caughtUpState);

    expect(rollupQueries()).toHaveLength(2);
    const [first, second] = [written(0)[0].document, written(1)[0].document];
    expect(second.count).toBe(2);
    expect(second.generation).toBeGreaterThan(first.generation);
    // The second rebuild replaces the first, keys it no longer has included.
    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(esClient.deleteByQuery.mock.calls[1][0])).toContain(
      `"lt":${second.generation}`
    );
    expect(state.windowCounts).toEqual({ [String(window)]: 3 });
  });

  it('runs the recent probe while a full probe is under way, and keeps the full one’s progress', async () => {
    jest.mocked(esqlMaxRows).mockResolvedValue(100);
    const fullProbeFrom = iso(UNTIL - 20 * 60 * MINUTE_MS);
    const state = {
      ...caughtUpState,
      checkpoint: iso(UNTIL),
      lastRecentProbeAt: iso(minutesAgo(10)),
      fullProbeFrom,
    };
    const started = Date.now();
    // The recent probe, then one slice of the full one, before recounting's share is spent.
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(started)
      .mockReturnValueOnce(started)
      .mockReturnValueOnce(started)
      .mockReturnValue(started + 30 * 1000);

    const { state: next } = await run(state);

    expect(jest.mocked(queryEsql).mock.calls.map(([, query]) => query.params)).toEqual([
      [{ rollup_from: iso(UNTIL - 30 * MINUTE_MS) }, { rollup_to: iso(UNTIL) }],
      [
        { rollup_from: fullProbeFrom },
        { rollup_to: iso(Date.parse(fullProbeFrom) + 100 * MINUTE_MS) },
      ],
    ]);
    expect(next).toEqual(
      expect.objectContaining({
        lastRecentProbeAt: AT,
        lastFullProbeAt: caughtUpState.lastFullProbeAt,
        fullProbeFrom: iso(Date.parse(fullProbeFrom) + 100 * MINUTE_MS),
      })
    );
  });

  it('rebuilds from the lookback when its version changed', async () => {
    const { state } = await run({ ...caughtUpState, version: undefined });

    expect(putSessionsIndexTemplate).toHaveBeenCalled();
    expect(rollupQueries()[0][1].params).toEqual([
      { rollup_from: iso(NOW - 24 * 60 * MINUTE_MS) },
      { rollup_to: iso(NOW - 23 * 60 * MINUTE_MS) },
    ]);
    expect(state.version).toBe(MOBILE_REQUESTS_VERSION);
    expect(state.summarizedFrom).toBe(iso(NOW - 24 * 60 * MINUTE_MS));
  });

  it('puts the index template when it is missing', async () => {
    jest.mocked(sessionsIndexTemplateExists).mockResolvedValue(false);

    await run(caughtUpState);

    expect(putSessionsIndexTemplate).toHaveBeenCalled();
  });

  it('records a rejected API key, keeping the checkpoint for the next run', async () => {
    jest.mocked(getSessionsIndices).mockRejectedValue(esError(401));

    const { state } = await run(caughtUpState);

    expect(state).toEqual(
      expect.objectContaining({
        checkpoint: caughtUpState.checkpoint,
        apiKeyInvalid: true,
        failedApiKeyId: 'key-1',
        lastError: expect.objectContaining({ at: AT }),
      })
    );
    expect(logger.warn).toHaveBeenCalled();
  });

  it('records other failures without blaming the API key', async () => {
    jest.mocked(queryEsql).mockRejectedValue(esError(500));

    const { state } = await run(caughtUpState);

    expect(state.apiKeyInvalid).toBe(false);
    expect(state.failedApiKeyId).toBeNull();
    expect(state.lastError).not.toBeNull();
  });
});

describe('rangesOfWindows', () => {
  it('joins contiguous windows into ranges', () => {
    const start = Date.parse('2026-11-10T10:00:00.000Z');

    expect(rangesOfWindows([start + 3 * MINUTE_MS, start, start + MINUTE_MS])).toEqual([
      { from: iso(start), to: iso(start + 2 * MINUTE_MS) },
      { from: iso(start + 3 * MINUTE_MS), to: iso(start + 4 * MINUTE_MS) },
    ]);
    expect(rangesOfWindows([])).toEqual([]);
  });

  it('splits a run longer than the largest range', () => {
    const start = Date.parse('2026-11-10T10:00:00.000Z');

    expect(
      rangesOfWindows(
        [0, 1, 2, 3, 4].map((minute) => start + minute * MINUTE_MS),
        2 * MINUTE_MS
      )
    ).toEqual([
      { from: iso(start), to: iso(start + 2 * MINUTE_MS) },
      { from: iso(start + 2 * MINUTE_MS), to: iso(start + 4 * MINUTE_MS) },
      { from: iso(start + 4 * MINUTE_MS), to: iso(start + 5 * MINUTE_MS) },
    ]);
  });
});

describe('registerMobileRequestsTask', () => {
  const setup = () => {
    const core = coreMock.createSetup();
    const taskManager = taskManagerMock.createSetup();
    registerMobileRequestsTask({
      core,
      logger: loggingSystemMock.createLogger(),
      taskManager,
      getSettings: jest.fn().mockResolvedValue({
        frequency: '1m',
        concurrency: 2,
        retention: { enabled: false, periodDays: 30 },
      }),
    });
    const definitions: TaskDefinitionRegistry =
      taskManager.registerTaskDefinitions.mock.calls[0][0];
    return definitions[MOBILE_REQUESTS_TASK_TYPE];
  };

  it('registers an ordinary task that a stuck query cannot hold for long', () => {
    expect(setup()).toEqual(expect.objectContaining({ timeout: '5m', cost: TaskCost.Normal }));
  });

  it('validates the state of version 1 and keeps it as it is', () => {
    const version1 = setup().stateSchemaByVersion?.[1];

    expect(version1?.schema.validate(caughtUpState)).toEqual(caughtUpState);
    expect(version1?.schema.validate({})).toEqual({});
  });
});

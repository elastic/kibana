/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { Readable } from 'stream';
import { errors, type estypes } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  MOBILE_CRASH_GROUPS_INDEX_BASE,
  MOBILE_SESSIONS_INDEX_BASE,
  SESSIONS_INDEX_BASE,
  sessionsIndexFor,
} from '../../../common/sessions';
import {
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_CRASH_GROUPS_COMPANION,
  MOBILE_SESSIONS_PLATFORM,
  type SummaryDocument,
} from './sessions_platforms';
import {
  BULK_FILTER_PATH,
  IDS_PER_QUERY,
  INITIAL_WINDOW_MS,
  MAX_SESSIONS_PER_WINDOW,
  MAX_WINDOW_MS,
  MIN_WINDOW_MS,
  ROWS_PER_TICK,
  SESSIONS_PER_QUERY,
  lookbackStart,
  maxSessionsPerWindow,
  summarizeSessions,
  joinSessionColumns,
  sessionKeysOf,
  supplementSessionIdsOf,
  syncWatermark,
} from './summarize_sessions';
import { crashGroupDocumentId } from './mobile_crash_group_documents';
import { sessionDocumentId, toEsqlRows, toSessionDocuments } from './summary_documents';

const { toSessionDocuments: buildDocuments } = jest.requireActual('./summary_documents');
jest.mock('./summary_documents', () => {
  const actual = jest.requireActual('./summary_documents');
  return { ...actual, toSessionDocuments: jest.fn(actual.toSessionDocuments) };
});

const NOW = Date.parse('2026-11-11T12:00:00.000Z');
const UNTIL = NOW - 60_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const result = (columns: string[], values: unknown[][]): estypes.EsqlEsqlResult => ({
  columns: columns.map((name) => ({ name, type: 'keyword' })),
  values: values as estypes.FieldValue[][],
});

const summaryRow = (session: string) => [
  'app',
  session,
  '2026-11-11T11:50:00.000Z',
  '2026-11-11T11:55:00.000Z',
  3,
  'wifi',
];
const SUMMARY_COLUMNS = [
  'service',
  'session',
  'start_time',
  'end_time',
  'page_view_count',
  'attribute_network_connection_type',
];
/** Picks out the mobile request duration query, whose columns join the summary rows. */
const REQUEST_DURATION_QUERY = 'http_request_duration_sum_ms = SUM';
const REQUEST_DURATION_COLUMNS = [
  'http_request_duration_sum_ms',
  'http_request_duration_count',
  'service',
  'session',
];

const crashGroupRow = (session: string, fingerprint: string) => [
  'app',
  session,
  fingerprint,
  2,
  '2026-11-11T11:51:00.000Z',
  '2026-11-11T11:52:00.000Z',
  `app\ncrash\n${fingerprint}`,
];
const crashGroupIdOf = (session: string, fingerprint: string) =>
  crashGroupDocumentId({
    service: { name: 'app' },
    session: { id: session },
    kind: 'crash',
    fingerprint,
  });
const CRASH_GROUPS_WEEK = sessionsIndexFor(
  MOBILE_CRASH_GROUPS_INDEX_BASE,
  '2026-11-11T11:51:00.000Z'
);
const CRASH_GROUP_COLUMNS = [
  'service',
  'session',
  'fingerprint',
  'count',
  'first_time',
  'last_time',
  'page_key',
];

type EsClientMock = ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
type BulkLine = Record<string, unknown>;

/** A bulk response, as `BULK_FILTER_PATH` filters it. */
interface BulkAnswer {
  errors: boolean;
  items: Array<Record<string, { status: number; error?: estypes.ErrorCause }>>;
}

const BULK_OK: BulkAnswer = { errors: false, items: [] };

/** The lines of each bulk body read, by the stream that sent them. */
const bodiesRead = new WeakMap<Readable, BulkLine[]>();

/** Reads a streamed bulk body to its end, as Elasticsearch does before it answers. */
const readBulkBody = async (bulkBody: unknown): Promise<void> => {
  if (!(bulkBody instanceof Readable)) {
    throw new Error('Expected a streamed bulk body');
  }
  let text = '';
  for await (const chunk of bulkBody) {
    text += chunk;
  }
  bodiesRead.set(
    bulkBody,
    text
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line): BulkLine => JSON.parse(line))
  );
};

/** Answers each bulk request with `answer()` once its body is read. */
const answerBulks = (esClient: EsClientMock, answer: () => Promise<BulkAnswer>) =>
  esClient.transport.request.mockImplementation(async ({ bulkBody }) => {
    await readBulkBody(bulkBody);
    return answer();
  });

/** The lines of each bulk request sent. */
const bulksOf = (esClient: EsClientMock): BulkLine[][] =>
  esClient.transport.request.mock.calls.map(([{ bulkBody }]) =>
    bulkBody instanceof Readable ? (bodiesRead.get(bulkBody) ?? []) : []
  );

/**
 * Answers the count query with `changed(window)`, the ids query with `ids(params)` and the summary
 * query with `summaryRows(query)`, once `beforeSummary` resolves.
 */
const setUp = ({
  changed = () => 2,
  ids = () => ['a', 'b'],
  buckets,
  events = () => 1,
  summaryRows = () => [summaryRow('a'), summaryRow('b')],
  crashGroupRows = () => [crashGroupRow('a', 'one'), crashGroupRow('a', 'two')],
  beforeSummary = async () => {},
}: {
  changed?: (params: estypes.EsqlNamedValue[]) => number;
  ids?: (params: estypes.EsqlNamedValue[]) => string[];
  buckets?: (params: estypes.EsqlNamedValue[]) => Array<[string[], string]>;
  events?: () => number;
  summaryRows?: (query: string) => unknown[][];
  crashGroupRows?: (query: string) => unknown[][];
  beforeSummary?: () => Promise<void>;
} = {}) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.esql.query.mockImplementation((async ({ query, params = [] }) => {
    const named = params as estypes.EsqlNamedValue[];
    if (query.includes('sessions = COUNT_DISTINCT')) {
      return result(['sessions'], [[changed(named)]]);
    }
    if (query.includes('BUCKET(@timestamp')) {
      return result(['bucket', 'events'], [[new Date(UNTIL - MINUTE).toISOString(), events()]]);
    }
    if (query.includes('VALUES(session_id)')) {
      if (buckets) {
        return result(['session_ids', 'bucket'], buckets(named));
      }
      // One bucket row; ES|QL returns a single id as is and several as an array.
      const bucketIds = ids(named);
      return result(['session_ids'], [[bucketIds.length === 1 ? bucketIds[0] : bucketIds]]);
    }
    await beforeSummary();
    if (query.includes('first_time = MIN')) {
      return result(CRASH_GROUP_COLUMNS, crashGroupRows(query));
    }
    if (query.includes(REQUEST_DURATION_QUERY)) {
      return result(
        REQUEST_DURATION_COLUMNS,
        summaryRows(query).map(([service, session]) => [1010, 2, service, session])
      );
    }
    return result(SUMMARY_COLUMNS, summaryRows(query));
  }) as typeof esClient.esql.query);
  answerBulks(esClient, async () => BULK_OK);
  return esClient;
};

const paramOf = (params: estypes.EsqlNamedValue[], name: string) =>
  params.find((param) => name in param)?.[name];

const logger = loggingSystemMock.createLogger();

const IDS_PER_RANGE = 12_000;
/** Three hash ranges of `IDS_PER_RANGE` ids each, named after where each range starts. */
const threeRanges = {
  changed: () => 2 * IDS_PER_QUERY + 1,
  ids: (params: estypes.EsqlNamedValue[]) =>
    Array.from(
      { length: IDS_PER_RANGE },
      (_, index) => `${paramOf(params, 'hash_from') ?? 'start'}-${index}`
    ),
};

/** Each query of a run, as `count`, `ids` or the size of the summary batch. */
const queriesOf = (esClient: ReturnType<typeof setUp>): Array<string | number> =>
  esClient.esql.query.mock.calls.map(([{ query }]) => {
    if (query.includes('sessions = COUNT_DISTINCT')) {
      return 'count';
    }
    if (query.includes('VALUES(session_id)')) {
      return 'ids';
    }
    return query.match(/IN \(([^)]*)\)/)?.[1].split(', ').length ?? 0;
  });

const run = (esClient: ReturnType<typeof setUp>, overrides = {}) =>
  summarizeSessions({
    platform: BROWSER_SESSIONS_PLATFORM,
    esClient,
    signal: new AbortController().signal,
    now: NOW,
    checkpoint: new Date(UNTIL - 2 * MINUTE).toISOString(),
    windowMs: INITIAL_WINDOW_MS,
    budgetMs: 45_000,
    timeLimitMs: 240_000,
    concurrency: 2,
    logger,
    ...overrides,
  });

describe('summarizeSessions', () => {
  it('summarizes the changed sessions up to the sync delay and writes them by session', async () => {
    const esClient = setUp();

    const progress = await run(esClient);

    expect(progress).toEqual({
      from: new Date(UNTIL - 2 * MINUTE).toISOString(),
      checkpoint: new Date(UNTIL).toISOString(),
      windowMs: 2 * INITIAL_WINDOW_MS,
      caughtUp: true,
      sessions: 2,
    });
    const [lines] = bulksOf(esClient);
    expect(lines).toHaveLength(4);
    // The week comes from the session's start; `sessionsIndexFor` is covered on its own.
    expect(lines[0]).toEqual({
      index: {
        _index: expect.stringContaining(`${SESSIONS_INDEX_BASE}-`),
        _id: expect.any(String),
      },
    });
    expect(lines[1]).toMatchObject({ session: { id: 'a' }, service: { name: 'app' } });
  });

  it('streams a batch across the weeks its sessions started in, each keyed by its session', async () => {
    const esClient = setUp();
    const controller = new AbortController();

    await run(esClient, { signal: controller.signal });

    expect(esClient.transport.request).toHaveBeenCalledTimes(1);
    const [[params, options]] = esClient.transport.request.mock.calls;
    expect(params).toMatchObject({
      method: 'POST',
      path: '/_bulk',
      querystring: { filter_path: BULK_FILTER_PATH },
    });
    expect(options).toEqual({ signal: controller.signal });
    // The same summaries as before the body was streamed, under the same ids.
    const documents: SummaryDocument[] = buildDocuments(
      toEsqlRows(result(SUMMARY_COLUMNS, [summaryRow('a'), summaryRow('b')]))
    );
    expect(bulksOf(esClient)).toEqual([
      documents.flatMap((document) => [
        {
          index: {
            _index: sessionsIndexFor(SESSIONS_INDEX_BASE, document.start_time),
            _id: sessionDocumentId(document.service.name, document.session.id),
          },
        },
        JSON.parse(JSON.stringify(document)),
      ]),
    ]);
  });

  it('builds the body as Elasticsearch reads it, a chunk ahead at most', async () => {
    const chunks = 4;
    const rows = chunks * ROWS_PER_TICK;
    const esClient = setUp({
      summaryRows: () => Array.from({ length: rows }, (_, index) => summaryRow(`s${index}`)),
    });
    // How many chunks of summaries were built each time Elasticsearch read one.
    const builtAtRead: number[] = [];
    let body = '';
    esClient.transport.request.mockImplementation(async ({ bulkBody }) => {
      if (!(bulkBody instanceof Readable)) {
        throw new Error('Expected a streamed bulk body');
      }
      for await (const chunk of bulkBody) {
        builtAtRead.push(jest.mocked(toSessionDocuments).mock.calls.length);
        body += chunk;
      }
      return BULK_OK;
    });
    jest.mocked(toSessionDocuments).mockClear();

    const progress = await run(esClient);

    expect(progress.sessions).toBe(rows);
    expect(body.split('\n').filter((line) => line.length > 0)).toHaveLength(2 * rows);
    expect(builtAtRead).toHaveLength(chunks);
    builtAtRead.forEach((built, read) => expect(built).toBeLessThanOrEqual(read + 2));
  });

  it('writes nothing for rows that make no summary', async () => {
    const esClient = setUp({
      summaryRows: () => [['app', 'a', null, null, 0]],
    });

    const progress = await run(esClient);

    expect(progress).toMatchObject({ caughtUp: true, sessions: 0 });
    expect(esClient.transport.request).not.toHaveBeenCalled();
  });

  it('rebuilds the changed sessions from up to a day before the window', async () => {
    const esClient = setUp();

    await run(esClient);

    const summaryCall = esClient.esql.query.mock.calls.find(([{ query }]) =>
      query.includes('page_view_count = COUNT')
    );
    const params = summaryCall?.[0].params as estypes.EsqlNamedValue[];
    expect(summaryCall?.[0].query).toContain('attributes.session.id IN ("a", "b")');
    expect(paramOf(params, 'changed_to')).toBe(new Date(UNTIL).toISOString());
    expect(paramOf(params, 'rebuild_from')).toBe(
      new Date(UNTIL - 2 * MINUTE - 24 * HOUR).toISOString()
    );
  });

  it('starts from the lookback without a checkpoint, and stops at the time budget', async () => {
    const esClient = setUp({ changed: () => 0 });

    const progress = await run(esClient, { checkpoint: null, budgetMs: 0 });

    // The budget is checked before each window, so none starts.
    expect(progress.checkpoint).toBe(new Date(lookbackStart(NOW)).toISOString());
    expect(progress.from).toBe(new Date(lookbackStart(NOW)).toISOString());
    expect(progress.caughtUp).toBe(false);
    expect(esClient.esql.query).not.toHaveBeenCalled();
  });

  it('never reads before the lookback, even from an older checkpoint', async () => {
    const esClient = setUp({ changed: () => 0 });

    await run(esClient, { checkpoint: '2020-01-01T00:00:00.000Z', windowMs: MAX_WINDOW_MS });

    const [{ params }] = esClient.esql.query.mock.calls[0];
    expect(paramOf(params as estypes.EsqlNamedValue[], 'changed_from')).toBe(
      new Date(lookbackStart(NOW)).toISOString()
    );
  });

  it('halves a window with too many sessions before summarizing it', async () => {
    const esClient = setUp({
      changed: (params) => {
        const from = Date.parse(String(paramOf(params, 'changed_from')));
        const to = Date.parse(String(paramOf(params, 'changed_to')));
        return to - from > 30 * MINUTE ? MAX_SESSIONS_PER_WINDOW + 1 : 2;
      },
    });

    const progress = await run(esClient, { checkpoint: new Date(UNTIL - HOUR).toISOString() });

    expect(progress.caughtUp).toBe(true);
    const windows = esClient.esql.query.mock.calls
      .map(([{ query, params }]) => ({ query, params: params as estypes.EsqlNamedValue[] }))
      .filter(({ query }) => query.includes('sessions = COUNT_DISTINCT'))
      .map(({ params }) => [paramOf(params, 'changed_from'), paramOf(params, 'changed_to')]);
    expect(windows[0]).toEqual([
      new Date(UNTIL - HOUR).toISOString(),
      new Date(UNTIL).toISOString(),
    ]);
    expect(windows[1]).toEqual([
      new Date(UNTIL - HOUR).toISOString(),
      new Date(UNTIL - 30 * MINUTE).toISOString(),
    ]);
  });

  it('sizes windows by the batches the rows of this cluster allow', async () => {
    const maxRows = 100;
    const esClient = setUp({
      changed: (params) => {
        const from = Date.parse(String(paramOf(params, 'changed_from')));
        const to = Date.parse(String(paramOf(params, 'changed_to')));
        // Far below the default limit, so only a limit counted in the smaller batches halves it.
        return to - from > 30 * MINUTE ? maxSessionsPerWindow(maxRows) + 1 : 2;
      },
    });

    const progress = await run(esClient, {
      checkpoint: new Date(UNTIL - HOUR).toISOString(),
      maxRows,
    });

    expect(maxSessionsPerWindow(maxRows)).toBeLessThan(MAX_SESSIONS_PER_WINDOW);
    expect(progress.caughtUp).toBe(true);
    const windows = esClient.esql.query.mock.calls
      .map(([{ query, params }]) => ({ query, params: params as estypes.EsqlNamedValue[] }))
      .filter(({ query }) => query.includes('sessions = COUNT_DISTINCT'))
      .map(({ params }) => paramOf(params, 'changed_to'));
    expect(windows.slice(0, 2)).toEqual([
      new Date(UNTIL).toISOString(),
      new Date(UNTIL - 30 * MINUTE).toISOString(),
    ]);
  });

  describe('time limit', () => {
    const batches = 4;
    const SUMMARY_MS = 61_000;
    let now: number;
    let nowSpy: jest.SpyInstance;

    beforeEach(() => {
      now = Date.parse('2026-11-11T12:00:00.000Z');
      nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
    });

    afterEach(() => nowSpy.mockRestore());

    /** Every summary query takes `SUMMARY_MS`, so two of them use up a two-minute limit. */
    const slowSummaries = () =>
      setUp({
        changed: () => batches * SESSIONS_PER_QUERY,
        ids: () => Array.from({ length: batches * SESSIONS_PER_QUERY }, (_, index) => `s${index}`),
        summaryRows: () => [summaryRow('one')],
        beforeSummary: async () => {
          now += SUMMARY_MS;
        },
      });

    it('keeps the original window and checkpoint when stopping between rounds', async () => {
      const esClient = slowSummaries();
      const checkpoint = new Date(UNTIL - 2 * MINUTE).toISOString();

      const progress = await run(esClient, { checkpoint, concurrency: 1, timeLimitMs: 2 * MINUTE });

      expect(progress).toEqual({
        from: checkpoint,
        checkpoint,
        windowMs: 2 * MINUTE,
        pendingWindow: expect.objectContaining({
          to: UNTIL,
          changed: batches * SESSIONS_PER_QUERY,
        }),
        caughtUp: false,
        sessions: 2,
      });
      expect(esClient.transport.request).toHaveBeenCalledTimes(2);
    });

    it('keeps the windows it finished and leaves a later one to the next run, with all of the limit', async () => {
      const first = new Date(UNTIL - 2 * MINUTE).toISOString();
      const isFirst = (params: estypes.EsqlNamedValue[]) =>
        paramOf(params, 'changed_from') === first;
      const esClient = setUp({
        // The first window is one quick batch; the next has four slow ones.
        changed: (params) => (isFirst(params) ? 1 : batches * SESSIONS_PER_QUERY),
        ids: (params) =>
          isFirst(params)
            ? ['a']
            : Array.from({ length: batches * SESSIONS_PER_QUERY }, (_, index) => `s${index}`),
        summaryRows: () => [summaryRow('one')],
        beforeSummary: async () => {
          now += SUMMARY_MS;
        },
      });

      const progress = await run(esClient, {
        checkpoint: first,
        windowMs: MINUTE,
        concurrency: 1,
        budgetMs: 2 * MINUTE,
        timeLimitMs: 3 * MINUTE,
      });

      // The second window reached the limit after two batches, without failing the run: its
      // checkpoint is where the first window ended, and it keeps its size for a fresh run.
      expect(progress).toEqual({
        from: first,
        checkpoint: new Date(UNTIL - MINUTE).toISOString(),
        windowMs: MINUTE,
        pendingWindow: expect.objectContaining({ to: UNTIL }),
        caughtUp: false,
        sessions: 3,
      });
    });

    it('finishes a dense minute across runs without repeating IDs or masking late events', async () => {
      const count = IDS_PER_QUERY + 1000;
      const ranges = [new Map<string, string[]>(), new Map<string, string[]>()];
      for (let index = 0; index < count; index++) {
        const id = `s${index}`;
        const bucket = createHash('sha256').update(id).digest('hex').slice(0, 3);
        const range = ranges[bucket < '800' ? 0 : 1];
        const ids = range.get(bucket) ?? [];
        ids.push(id);
        range.set(bucket, ids);
      }
      const seen: string[] = [];
      let resumed = false;
      const events = jest.fn(() => count + seen.length);
      const esClient = setUp({
        changed: () => count,
        events,
        buckets: (params) => {
          const range = ranges[paramOf(params, 'hash_from') ? 1 : 0];
          const rows = Array.from(range, ([bucket, ids]): [string[], string] => [
            resumed ? [...ids].reverse() : ids,
            bucket,
          ]);
          return resumed ? rows.reverse() : rows;
        },
        summaryRows: (query) => {
          const ids = query.match(/IN \(([^)]*)\)/)?.[1].match(/s\d+/g) ?? [];
          seen.push(...ids);
          now += SUMMARY_MS;
          return [];
        },
      });
      const checkpoint = new Date(UNTIL - MINUTE).toISOString();
      const options = {
        checkpoint,
        timeLimitMs: 12 * MINUTE,
        bucketTracking: { bucketMs: MINUTE, horizonMs: HOUR },
      };
      const first = await run(esClient, options);
      expect(first.checkpoint).toBe(checkpoint);
      expect(first.observedBucketCounts).toEqual({});
      expect(first.pendingWindow).toMatchObject({ to: UNTIL, changed: count });
      expect(seen).toHaveLength(60_000);
      esClient.esql.query.mockClear();

      resumed = true;
      const second = await run(esClient, { ...options, pendingWindow: first.pendingWindow });
      expect(second.checkpoint).toBe(new Date(UNTIL).toISOString());
      expect(second.pendingWindow).toBeUndefined();
      expect(events).toHaveBeenCalledTimes(1);
      expect(second.observedBucketCounts).toEqual({ [UNTIL - MINUTE]: count });
      expect(queriesOf(esClient)).toEqual(['ids', ...Array(8).fill(SESSIONS_PER_QUERY), 1000]);
      expect(seen).toHaveLength(count);
      expect(new Set(seen).size).toBe(count);
    });

    it('resumes a split before later batches even when the split itself used the budget', async () => {
      const esClient = setUp({
        ids: () => ['a', 'b', 'c', 'd'],
        summaryRows: (query) => {
          if (query.includes('IN ("a", "b")')) {
            now += SUMMARY_MS;
            return Array(4).fill(summaryRow('a'));
          }
          return [summaryRow('one')];
        },
      });
      const options = { maxRows: 4, concurrency: 1, timeLimitMs: MINUTE };
      const first = await run(esClient, options);
      expect(first.pendingWindow).toMatchObject({ batchSize: 1 });
      const second = await run(esClient, { ...options, pendingWindow: first.pendingWindow });
      expect(second.caughtUp).toBe(true);
      expect(queriesOf(esClient).slice(3, 5)).toEqual(['ids', 1]);
    });

    it('does not reuse progress past the settled watermark or across a retention cut', async () => {
      const esClient = slowSummaries();
      const options = { concurrency: 1, timeLimitMs: 2 * MINUTE };
      const speculative = await run(esClient, { ...options, reachNow: true });
      expect(speculative.pendingWindow).toBeUndefined();
      const first = await run(esClient, options);
      esClient.esql.query.mockClear();
      await run(esClient, { earliest: UNTIL - MINUTE, pendingWindow: first.pendingWindow });
      expect(queriesOf(esClient)[0]).toBe('count');
    });

    it('halves the window if discovery alone takes the whole run and reports a stalled minute', async () => {
      const esClient = setUp({
        ids: () => {
          now += SUMMARY_MS;
          return ['a', 'b'];
        },
      });
      const first = await run(esClient, { timeLimitMs: MINUTE });
      expect(first.windowMs).toBe(MINUTE);
      expect(first.pendingWindow).toBeUndefined();
      await expect(
        run(esClient, { windowMs: first.windowMs, timeLimitMs: MINUTE })
      ).rejects.toThrow('Finding the IDs of 2 changed sessions');
      expect(queriesOf(esClient)).toEqual(['count', 'ids', 'count', 'ids']);
    });

    it.each([
      { change: 'a preceding ID disappeared', ids: ['b', 'c', 'd'], maxRows: 4, batches: [2] },
      { change: 'the resume ID disappeared', ids: ['a', 'b', 'd'], maxRows: 4, batches: [2, 1] },
      {
        change: 'the bucket width changed',
        ids: ['a', 'b', 'c', 'd'],
        maxRows: 100,
        batches: [2, 2],
      },
    ])(
      'resumes by ID or replays the range when $change',
      async ({ ids, maxRows, batches: expectedBatches }) => {
        const pause = await run(
          setUp({
            ids: () => ['d', 'b', 'a', 'c'],
            beforeSummary: async () => {
              now += SUMMARY_MS;
            },
          }),
          { concurrency: 1, maxRows: 4, timeLimitMs: MINUTE }
        );
        expect(pause.pendingWindow?.nextIdHash).toBe(
          createHash('sha256').update('c').digest('hex')
        );
        const esClient = setUp({ ids: () => ids });
        const resumed = await run(esClient, { maxRows, pendingWindow: pause.pendingWindow });
        expect(resumed.caughtUp).toBe(true);
        expect(queriesOf(esClient)).toEqual(['ids', ...expectedBatches]);
      }
    );

    it('queries no further range of ids once the time limit is reached', async () => {
      const esClient = setUp({
        ...threeRanges,
        beforeSummary: async () => {
          now += SUMMARY_MS;
        },
      });

      const progress = await run(esClient, { concurrency: 1, timeLimitMs: 2 * MINUTE });

      // Two batches of the first range use up the limit; the other ranges are never queried.
      expect(progress.caughtUp).toBe(false);
      expect(queriesOf(esClient)).toEqual(['count', 'ids', SESSIONS_PER_QUERY, SESSIONS_PER_QUERY]);
    });

    it('finishes a window whose last round ended past the time limit, rather than failing it', async () => {
      // Two full batches of one range: once the second ends past the limit, no ids are left.
      const esClient = setUp({
        changed: () => 2 * SESSIONS_PER_QUERY,
        ids: () => Array.from({ length: 2 * SESSIONS_PER_QUERY }, (_, index) => `s${index}`),
        summaryRows: () => [summaryRow('one')],
        beforeSummary: async () => {
          now += SUMMARY_MS;
        },
      });

      const progress = await run(esClient, {
        checkpoint: new Date(UNTIL - MINUTE).toISOString(),
        concurrency: 1,
        timeLimitMs: 2 * MINUTE,
      });

      expect(progress).toEqual(
        expect.objectContaining({
          checkpoint: new Date(UNTIL).toISOString(),
          caughtUp: true,
          sessions: 2,
        })
      );
      expect(queriesOf(esClient)).toEqual(['count', 'ids', SESSIONS_PER_QUERY, SESSIONS_PER_QUERY]);
    });

    it('starts no round once querying a range of ids took the rest of the time limit', async () => {
      let idQueries = 0;
      const esClient = setUp({
        changed: () => 2 * IDS_PER_QUERY + 1,
        // A batch of ids per range, and the second range takes longer than the time left.
        ids: () => {
          idQueries++;
          if (idQueries === 2) {
            now += 80_000;
          }
          return Array.from({ length: SESSIONS_PER_QUERY }, (_, index) => `${idQueries}-${index}`);
        },
        summaryRows: () => [summaryRow('one')],
        beforeSummary: async () => {
          now += 50_000;
        },
      });

      const progress = await run(esClient, { concurrency: 1, timeLimitMs: 2 * MINUTE });

      expect(progress.caughtUp).toBe(false);
      expect(queriesOf(esClient)).toEqual(['count', 'ids', SESSIONS_PER_QUERY, 'ids']);
    });
  });

  it('queries a range of ids only once fewer than a round of them are left, in full batches', async () => {
    const esClient = setUp(threeRanges);

    const progress = await run(esClient, { concurrency: 1 });

    expect(progress.caughtUp).toBe(true);
    // The window never holds more than a range and a batch of ids, and a batch takes the ids left
    // of one range with the first of the next, so only the window's last batch is short.
    const full = SESSIONS_PER_QUERY;
    expect(queriesOf(esClient)).toEqual([
      'count',
      'ids',
      full,
      full,
      'ids',
      full,
      full,
      'ids',
      full,
      full,
      full,
      3 * IDS_PER_RANGE - 7 * full,
    ]);
  });

  it('fetches the changed ids in a query per IDS_PER_QUERY sessions', async () => {
    const esClient = setUp({
      changed: () => 2 * IDS_PER_QUERY + 1,
      // A single id per hash range, named after where the range starts.
      ids: (params) => [`from-${paramOf(params, 'hash_from') ?? 'start'}`],
    });

    await run(esClient);

    const queries = esClient.esql.query.mock.calls.map(([{ query }]) => query);
    expect(queries.filter((query) => query.includes('VALUES(session_id)'))).toHaveLength(3);
    expect(queries.find((query) => query.includes('page_view_count = COUNT'))).toContain(
      'IN ("from-start", "from-55555555", "from-aaaaaaaa")'
    );
  });

  it('splits a batch whose summaries fill an ES|QL response', async () => {
    const esClient = setUp({
      summaryRows: (query) =>
        query.includes('IN ("a", "b")')
          ? Array.from({ length: 10_000 }, (_, index) => summaryRow(`s${index}`))
          : [summaryRow('one')],
    });

    const progress = await run(esClient);

    expect(progress.sessions).toBe(2);
    const batches = esClient.esql.query.mock.calls
      .map(([{ query }]) => query)
      .filter((query) => query.includes('page_view_count = COUNT'))
      .map((query) => query.match(/IN \(([^)]*)\)/)?.[1]);
    expect(batches).toEqual(['"a", "b"', '"a"', '"b"']);
  });

  it('splits against the rows this cluster returns, not the default it may have lowered', async () => {
    const maxRows = 100;
    const esClient = setUp({
      // Far short of the default, so only a split against the cluster's own limit catches it.
      summaryRows: (query) =>
        query.includes('IN ("a", "b")')
          ? Array.from({ length: maxRows }, (_, index) => summaryRow(`s${index}`))
          : [summaryRow('one')],
    });

    const progress = await run(esClient, { maxRows });

    expect(progress.sessions).toBe(2);
    const batches = esClient.esql.query.mock.calls
      .map(([{ query }]) => query)
      .filter((query) => query.includes('page_view_count = COUNT'))
      .map((query) => query.match(/IN \(([^)]*)\)/)?.[1]);
    expect(batches).toEqual(['"a", "b"', '"a"', '"b"']);
    expect(esClient.esql.query.mock.calls.map(([{ query }]) => query).join('\n')).toContain(
      `LIMIT ${maxRows}`
    );
  });

  it('builds the summaries of a large response a chunk per event loop turn', async () => {
    const rows = 2 * ROWS_PER_TICK + 1;
    const esClient = setUp({
      summaryRows: () => Array.from({ length: rows }, (_, index) => summaryRow(`s${index}`)),
    });
    // Each chunk queues work for the next event loop turn; it runs before the next chunk only if
    // the run yields in between (mocked queries resolve without a turn).
    const events: string[] = [];
    jest.mocked(toSessionDocuments).mockImplementation((chunkRows) => {
      events.push(`chunk of ${chunkRows.length}`);
      setImmediate(() => events.push('other work'));
      return buildDocuments(chunkRows);
    });

    const progress = await run(esClient).finally(() => {
      jest.mocked(toSessionDocuments).mockImplementation(buildDocuments);
    });

    expect(progress.sessions).toBe(rows);
    expect(events.slice(0, 5)).toEqual([
      `chunk of ${ROWS_PER_TICK}`,
      'other work',
      `chunk of ${ROWS_PER_TICK}`,
      'other work',
      'chunk of 1',
    ]);
    const [lines] = bulksOf(esClient);
    expect(lines).toHaveLength(2 * rows);
    expect(lines[1]).toMatchObject({ session: { id: 's0' } });
    expect(lines[2 * rows - 1]).toMatchObject({ session: { id: `s${rows - 1}` } });
  });

  it('writes a full batch of summaries in one bulk request', async () => {
    const ids = Array.from({ length: SESSIONS_PER_QUERY }, (_, index) => `s${index}`);
    const esClient = setUp({
      changed: () => ids.length,
      ids: () => ids,
      summaryRows: () => ids.map(summaryRow),
    });

    await run(esClient);

    expect(esClient.transport.request).toHaveBeenCalledTimes(1);
    const [lines] = bulksOf(esClient);
    expect(lines).toHaveLength(2 * SESSIONS_PER_QUERY);
  });

  it('writes a session to the week it started in, and nothing else', async () => {
    const esClient = setUp({
      changed: () => 1,
      ids: () => ['a'],
      summaryRows: () => [summaryRow('a')],
    });

    await run(esClient);

    const [lines] = bulksOf(esClient);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({
      index: { _index: `${SESSIONS_INDEX_BASE}-2026.11.09`, _id: sessionDocumentId('app', 'a') },
    });
  });

  // A session's start is the earliest event seen, so a late earlier event can move it back over a
  // Monday, stranding the copy an earlier run wrote under the later week.
  it('clears the later week of a session whose events straddle a Monday', async () => {
    const esClient = setUp({
      changed: () => 1,
      ids: () => ['late'],
      summaryRows: () => [
        ['app', 'late', '2026-11-08T23:50:00.000Z', '2026-11-09T00:10:00.000Z', 3],
      ],
    });

    await run(esClient);

    const _id = sessionDocumentId('app', 'late');
    const [lines] = bulksOf(esClient);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toEqual({ delete: { _index: `${SESSIONS_INDEX_BASE}-2026.11.09`, _id } });
    expect(lines[1]).toEqual({ index: { _index: `${SESSIONS_INDEX_BASE}-2026.11.02`, _id } });
  });

  it.each([1, 2, 3])(
    'runs up to %s summary queries at once, and writes every batch',
    async (concurrency) => {
      const batches = 4;
      let inFlight = 0;
      let mostInFlight = 0;
      const esClient = setUp({
        changed: () => batches * SESSIONS_PER_QUERY,
        ids: () => Array.from({ length: batches * SESSIONS_PER_QUERY }, (_, index) => `s${index}`),
        summaryRows: () => [summaryRow('one')],
        // Holds each summary query for a turn of the event loop, counting those in flight.
        beforeSummary: async () => {
          inFlight++;
          mostInFlight = Math.max(mostInFlight, inFlight);
          await new Promise((resolve) => setImmediate(resolve));
          inFlight--;
        },
      });

      const progress = await run(esClient, { concurrency });

      expect(mostInFlight).toBe(concurrency);
      expect(progress.sessions).toBe(batches);
      expect(esClient.transport.request).toHaveBeenCalledTimes(batches);
    }
  );

  it('fails the window when one of the batches running at once fails', async () => {
    const esClient = setUp({
      changed: () => 2 * SESSIONS_PER_QUERY,
      ids: () => Array.from({ length: 2 * SESSIONS_PER_QUERY }, (_, index) => `s${index}`),
    });
    let bulks = 0;
    answerBulks(esClient, async () => {
      bulks++;
      if (bulks === 2) {
        throw new Error('bulk failed');
      }
      return BULK_OK;
    });

    await expect(run(esClient, { concurrency: 2 })).rejects.toThrow('bulk failed');
  });

  it('keeps the checkpoint before a window that fails to write', async () => {
    const esClient = setUp();
    answerBulks(esClient, async () => ({
      errors: true,
      items: [{ index: { status: 403, error: { type: 'security_exception', reason: 'denied' } } }],
    }));

    await expect(run(esClient)).rejects.toThrow(
      'Writing session summaries failed: security_exception: denied'
    );
  });

  it.each([429, 503])(
    'fails the window when Elasticsearch answers a bulk with a %d, as no streamed body is retried',
    async (statusCode) => {
      const esClient = setUp();
      const error = new errors.ResponseError(
        elasticsearchServiceMock.createApiResponse({ statusCode, body: { status: statusCode } })
      );
      answerBulks(esClient, async () => {
        throw error;
      });

      // The run fails before its checkpoint moves, so the next run summarizes the window again.
      await expect(run(esClient)).rejects.toBe(error);
      expect(esClient.transport.request).toHaveBeenCalledTimes(1);
    }
  );

  it('leaves out a summary Elasticsearch refuses, rather than retrying it forever', async () => {
    const esClient = setUp();
    const ownLogger = loggingSystemMock.createLogger();
    answerBulks(esClient, async () => ({
      errors: true,
      items: [
        { index: { status: 201 } },
        {
          index: {
            status: 400,
            error: { type: 'document_parsing_exception', reason: 'value too long' },
          },
        },
      ],
    }));

    // The window still completes, so the checkpoint moves past the session it could not write.
    await expect(run(esClient, { logger: ownLogger })).resolves.toEqual(
      expect.objectContaining({ caughtUp: true })
    );
    expect(ownLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('document_parsing_exception')
    );
  });

  it('keeps the summaries when clearing a stranded copy finds no index, as there was none', async () => {
    const esClient = setUp();
    const ownLogger = loggingSystemMock.createLogger();
    // A session that straddles a week clears the later one, which no session may have started yet.
    const items: BulkAnswer['items'] = [
      {
        delete: {
          status: 404,
          error: { type: 'index_not_found_exception', reason: 'no such index' },
        },
      },
      { index: { status: 201 } },
      { index: { status: 201 } },
    ];
    answerBulks(esClient, async () => ({ errors: true, items }));

    await expect(run(esClient, { logger: ownLogger })).resolves.toEqual(
      expect.objectContaining({ caughtUp: true, sessions: 2 })
    );
    expect(ownLogger.warn).not.toHaveBeenCalled();
  });

  // A key granted before the delete was added answers 403, and no retry ever gets past it: the
  // window has to carry on, leaving a copy the next run to summarize that session clears.
  it('keeps the summaries when clearing a stranded copy fails, and says so', async () => {
    const esClient = setUp();
    const ownLogger = loggingSystemMock.createLogger();
    const items: BulkAnswer['items'] = [
      { delete: { status: 403, error: { type: 'security_exception', reason: 'no delete' } } },
      { index: { status: 201 } },
      { index: { status: 201 } },
    ];
    answerBulks(esClient, async () => ({ errors: true, items }));

    await expect(run(esClient, { logger: ownLogger })).resolves.toEqual(
      expect.objectContaining({ caughtUp: true, sessions: 2 })
    );
    expect(ownLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Could not clear 1 stranded session summary')
    );
    expect(ownLogger.warn).toHaveBeenCalledWith(expect.stringContaining('security_exception'));
  });

  it('fails the window when a 400 is the index, not the documents', async () => {
    const esClient = setUp();
    // A closed index answers 400 for every item; dropping them would lose the window silently.
    answerBulks(esClient, async () => ({
      errors: true,
      items: [
        { index: { status: 400, error: { type: 'index_closed_exception', reason: 'closed' } } },
      ],
    }));

    await expect(run(esClient)).rejects.toThrow(
      'Writing session summaries failed: index_closed_exception: closed'
    );
  });

  it('stops querying and writing once Task Manager aborts the run', async () => {
    const controller = new AbortController();
    const esClient = setUp({ beforeSummary: async () => controller.abort() });
    const answer = esClient.esql.query.getMockImplementation();
    // As the Elasticsearch client does, a request rejects once its signal is aborted.
    esClient.esql.query.mockImplementation((async (request, options) => {
      const response = await answer?.(request, options);
      options?.signal?.throwIfAborted();
      return response;
    }) as typeof esClient.esql.query);

    await expect(
      run(esClient, {
        signal: controller.signal,
        checkpoint: new Date(UNTIL - 3 * HOUR).toISOString(),
      })
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(esClient.esql.query.mock.calls.map(([, options]) => options?.signal)).toEqual([
      controller.signal,
      controller.signal,
      controller.signal,
    ]);
    expect(esClient.transport.request).not.toHaveBeenCalled();
  });

  describe('waiting for the summaries to be searchable', () => {
    /** The `refresh` of each bulk request, `undefined` for one that doesn't wait. */
    const refreshesOf = (esClient: ReturnType<typeof setUp>) =>
      esClient.transport.request.mock.calls.map(
        ([{ querystring }]) => (querystring as { refresh?: string } | undefined)?.refresh
      );

    it('waits for the refresh when the window reaches the sync delay, so a caught up task state is true', async () => {
      const esClient = setUp();

      const progress = await run(esClient);

      expect(progress.caughtUp).toBe(true);
      expect(refreshesOf(esClient)).toEqual(['wait_for']);
    });

    it('leaves the wait for the end of the run out when asked, as a slow run does', async () => {
      const esClient = setUp();

      await run(esClient, { waitForRefreshAtEnd: false });

      expect(refreshesOf(esClient)).toEqual([undefined]);
    });

    it('waits only for the last window of a backfill, not for each of its batches', async () => {
      // Hour-long windows that double: only the last one ends at the end of the run.
      const esClient = setUp();

      const progress = await run(esClient, {
        checkpoint: new Date(UNTIL - 5 * HOUR).toISOString(),
        windowMs: HOUR,
      });

      expect(progress.caughtUp).toBe(true);
      expect(refreshesOf(esClient)).toEqual([undefined, undefined, 'wait_for']);
    });
  });

  it('keeps windows between a minute and a day', async () => {
    const esClient = setUp({ changed: () => 0 });

    const progress = await run(esClient, { windowMs: 1 });

    expect(progress.windowMs).toBeGreaterThanOrEqual(MIN_WINDOW_MS);
    expect(progress.windowMs).toBeLessThanOrEqual(MAX_WINDOW_MS);
  });

  it('keeps the checkpoint, and is caught up, when `until` is behind it', async () => {
    const esClient = setUp();
    const checkpoint = new Date(UNTIL - 2 * MINUTE).toISOString();

    const progress = await run(esClient, { checkpoint, until: UNTIL - 3 * MINUTE });

    expect(progress).toEqual(expect.objectContaining({ checkpoint, caughtUp: true, sessions: 0 }));
    expect(esClient.esql.query).not.toHaveBeenCalled();
  });

  it("waits for Elasticsearch to show the windows inside the probes' horizon, and only them", async () => {
    const esClient = setUp();

    // Two windows: the first ends before the horizon, the second after it.
    await run(esClient, {
      checkpoint: new Date(UNTIL - 2 * HOUR).toISOString(),
      windowMs: HOUR,
      waitForRefreshAfter: UNTIL - 30 * MINUTE,
    });

    expect(esClient.transport.request.mock.calls.map(([{ querystring }]) => querystring)).toEqual([
      { filter_path: BULK_FILTER_PATH },
      { filter_path: BULK_FILTER_PATH, refresh: 'wait_for' },
    ]);
  });

  describe('reaching now', () => {
    it('goes up to now instead of the sync delay, with the checkpoint at the delay', async () => {
      const esClient = setUp({ changed: () => 0 });

      const progress = await run(esClient, {
        checkpoint: new Date(UNTIL).toISOString(),
        reachNow: true,
      });

      // Caught up with now, but the events inside the delay are for the next run to summarize again.
      expect(progress).toMatchObject({ checkpoint: new Date(UNTIL).toISOString(), caughtUp: true });
      const [{ params }] = esClient.esql.query.mock.calls[0];
      expect(paramOf(params as estypes.EsqlNamedValue[], 'changed_to')).toBe(
        new Date(NOW).toISOString()
      );
    });

    it('holds the checkpoint at where the events have landed, when that is before the delay', async () => {
      const esClient = setUp({ changed: () => 0 });
      const settledUntil = UNTIL - 2 * MINUTE;

      const progress = await run(esClient, {
        checkpoint: new Date(UNTIL - 5 * MINUTE).toISOString(),
        reachNow: true,
        settledUntil,
      });

      expect(progress).toMatchObject({ checkpoint: new Date(settledUntil).toISOString() });
      // The pass itself still goes up to now.
      const [{ params }] = esClient.esql.query.mock.calls[0];
      expect(paramOf(params as estypes.EsqlNamedValue[], 'changed_to')).toBe(
        new Date(NOW).toISOString()
      );
    });

    it('never moves the checkpoint back for events that landed before it', async () => {
      const esClient = setUp({ changed: () => 0 });
      const checkpoint = new Date(UNTIL - 2 * MINUTE).toISOString();

      const progress = await run(esClient, {
        checkpoint,
        reachNow: true,
        settledUntil: UNTIL - 3 * MINUTE,
      });

      expect(progress).toMatchObject({ checkpoint });
    });

    it('keeps an earlier checkpoint when it stopped before the delay', async () => {
      const esClient = setUp({ changed: () => 0 });
      const checkpoint = new Date(UNTIL - 2 * HOUR).toISOString();

      const progress = await run(esClient, { checkpoint, reachNow: true, budgetMs: 0 });

      expect(progress).toMatchObject({ checkpoint, caughtUp: false });
    });
  });

  it('stops at `until` when it is before the sync delay, and is caught up there', async () => {
    const esClient = setUp({ changed: () => 0 });
    const until = UNTIL - 10 * MINUTE;

    const progress = await run(esClient, {
      checkpoint: new Date(until - 30 * MINUTE).toISOString(),
      until,
    });

    expect(progress).toMatchObject({ checkpoint: new Date(until).toISOString(), caughtUp: true });
    const [{ params }] = esClient.esql.query.mock.calls[0];
    expect(paramOf(params as estypes.EsqlNamedValue[], 'changed_to')).toBe(
      new Date(until).toISOString()
    );
  });

  it('finds the sessions up to `until`, and rebuilds them up to `rebuildUntil`', async () => {
    const esClient = setUp();
    const until = UNTIL - 30 * MINUTE;
    const rebuildUntil = UNTIL - 10 * MINUTE;

    await run(esClient, {
      checkpoint: new Date(until - 30 * MINUTE).toISOString(),
      until,
      rebuildUntil,
    });

    const changedToOf = (match: string) =>
      esClient.esql.query.mock.calls
        .filter(([{ query }]) => query.includes(match))
        .map(([{ params }]) => paramOf(params as estypes.EsqlNamedValue[], 'changed_to'));
    expect(changedToOf('sessions = COUNT_DISTINCT')).toEqual([new Date(until).toISOString()]);
    expect(changedToOf('VALUES(session_id)')).toEqual([new Date(until).toISOString()]);
    expect(changedToOf('page_view_count = COUNT')).toEqual([new Date(rebuildUntil).toISOString()]);
  });

  it('reads and writes with the platform’s events, summary query and index', async () => {
    const esClient = setUp();

    await run(esClient, { platform: MOBILE_SESSIONS_PLATFORM });

    const queries = esClient.esql.query.mock.calls.map(([{ query }]) => query);
    // Count, ids, then the batch's summary and crash group queries, then the request durations of
    // the sessions the summary returned.
    expect(queries).toHaveLength(5);
    queries.forEach((query) =>
      expect(query).toContain('`resource.attributes.telemetry.distro.name` == "elastic"')
    );
    expect(queries[2]).toContain('crash_count = COUNT(*) WHERE is_crash');
    expect(queries[4]).toContain(REQUEST_DURATION_QUERY);
    const [, , [summaryRequest], , [durationRequest]] = esClient.esql.query.mock.calls;
    expect(summaryRequest).not.toHaveProperty('filter');
    expect(durationRequest.filter).toEqual({
      bool: {
        filter: [
          { terms: { 'attributes.session.id': ['a', 'A', 'b', 'B'] } },
          { terms: { 'resource.attributes.service.name': ['app'] } },
        ],
      },
    });
    const [lines] = bulksOf(esClient);
    expect(lines[0]).toEqual({
      index: {
        _index: expect.stringContaining(`${MOBILE_SESSIONS_INDEX_BASE}-`),
        _id: expect.any(String),
      },
    });
    expect(lines[1]).toMatchObject({ session: { id: 'a' }, crash_count: 0 });
  });

  it('joins each request once into the mobile summaries, from the request duration query', async () => {
    const esClient = setUp();

    await run(esClient, { platform: MOBILE_SESSIONS_PLATFORM });

    const [lines] = bulksOf(esClient);
    // 10 ms once and 1,000 ms retried: 505 ms on average.
    expect(lines[1]).toMatchObject({ http_request_duration: { sum_ms: 1010, count: 2 } });
  });

  it('reads the request durations of the sessions a capped summary returned, so none joins another', async () => {
    // One session id that two services use: the summary, cut at one row, returns one of them. No
    // crash groups: at one row a page they would be paged, and the mock ignores the page cursor.
    const esClient = setUp({
      ids: () => ['a'],
      summaryRows: () => [summaryRow('a')],
      crashGroupRows: () => [],
    });

    await run(esClient, { platform: MOBILE_SESSIONS_PLATFORM, maxRows: 1 });

    const durationRequests = esClient.esql.query.mock.calls
      .map(([request]) => request)
      .filter(({ query }) => query.includes(REQUEST_DURATION_QUERY));
    expect(durationRequests).toHaveLength(1);
    expect(durationRequests[0].filter).toEqual({
      bool: {
        filter: [
          { terms: { 'attributes.session.id': ['a', 'A'] } },
          { terms: { 'resource.attributes.service.name': ['app'] } },
        ],
      },
    });
    const [lines] = bulksOf(esClient);
    expect(lines[1]).toMatchObject({ http_request_duration: { sum_ms: 1010, count: 2 } });
  });

  it('reads no request durations when the summary returned no session', async () => {
    const esClient = setUp({ summaryRows: () => [] });

    await run(esClient, { platform: MOBILE_SESSIONS_PLATFORM });

    expect(
      esClient.esql.query.mock.calls.some(([{ query }]) => query.includes(REQUEST_DURATION_QUERY))
    ).toBe(false);
  });

  it('writes the crash group summaries of a mobile batch to the week of their first crash', async () => {
    const esClient = setUp();

    await run(esClient, { platform: MOBILE_SESSIONS_PLATFORM });

    const [, groups] = bulksOf(esClient);
    expect(groups).toEqual([
      { index: { _index: CRASH_GROUPS_WEEK, _id: crashGroupIdOf('a', 'one') } },
      expect.objectContaining({ session: { id: 'a' }, fingerprint: 'one', count: 2 }),
      { index: { _index: CRASH_GROUPS_WEEK, _id: crashGroupIdOf('a', 'two') } },
      expect.objectContaining({ session: { id: 'a' }, fingerprint: 'two', count: 2 }),
    ]);
  });

  it("gives the crash groups their session's network, from the batch's session rows", async () => {
    const esClient = setUp({
      summaryRows: () => [summaryRow('a'), [...summaryRow('b').slice(0, 5), 'cell']],
      crashGroupRows: () => [crashGroupRow('a', 'one'), crashGroupRow('b', 'one')],
    });

    await run(esClient, { platform: MOBILE_SESSIONS_PLATFORM });

    const [, groups] = bulksOf(esClient);
    expect(groups.filter((line) => 'session' in line)).toEqual([
      expect.objectContaining({ session: { id: 'a' }, network: { connection_type: 'wifi' } }),
      expect.objectContaining({ session: { id: 'b' }, network: { connection_type: 'cell' } }),
    ]);
  });

  it('clears the later week of a crash group whose crashes straddle a Monday', async () => {
    const esClient = setUp({
      crashGroupRows: () => [
        ['app', 'a', 'one', 2, '2026-11-08T23:59:00.000Z', '2026-11-09T00:01:00.000Z'],
      ],
    });

    await run(esClient, { platform: MOBILE_SESSIONS_PLATFORM });

    const [, groups] = bulksOf(esClient);
    const _id = crashGroupIdOf('a', 'one');
    expect(groups.slice(0, 2)).toEqual([
      { delete: { _index: `${MOBILE_CRASH_GROUPS_INDEX_BASE}-2026.11.09`, _id } },
      { index: { _index: `${MOBILE_CRASH_GROUPS_INDEX_BASE}-2026.11.02`, _id } },
    ]);
  });

  it('splits a mobile batch when the crash group rows fill the response', async () => {
    const full = ['one', 'two', 'three', 'four'].map((fingerprint) =>
      crashGroupRow('a', fingerprint)
    );
    const esClient = setUp({
      crashGroupRows: (query) =>
        query.includes('"a"') && query.includes('"b"') ? full : [crashGroupRow('a', 'one')],
    });

    await run(esClient, { platform: MOBILE_SESSIONS_PLATFORM, maxRows: 4 });

    const groupQueries = esClient.esql.query.mock.calls
      .map(([{ query }]) => query)
      .filter((query) => query.includes('first_time = MIN'));
    // The batch of two sessions, then each session alone.
    expect(groupQueries).toHaveLength(3);
    expect(bulksOf(esClient)).toHaveLength(4);
  });

  it('reads the crash groups of a session alone in pages while they fill the response', async () => {
    const pageOf = (fingerprints: string[]) =>
      fingerprints.map((fingerprint) => crashGroupRow('a', fingerprint));
    const esClient = setUp({
      ids: () => ['a'],
      summaryRows: () => [summaryRow('a')],
      crashGroupRows: (query) => {
        if (query.includes('page_key > "app\\ncrash\\nb"')) {
          return pageOf(['c']);
        }
        return query.includes('page_key >') ? [] : pageOf(['a', 'b']);
      },
    });

    await run(esClient, { platform: MOBILE_SESSIONS_PLATFORM, maxRows: 2 });

    const groupQueries = esClient.esql.query.mock.calls
      .map(([{ query }]) => query)
      .filter((query) => query.includes('first_time = MIN'));
    expect(groupQueries).toHaveLength(2);
    // Each page is written before the next is read, so no session's groups pile up in memory.
    const [, ...pages] = bulksOf(esClient);
    expect(
      pages.map((lines) =>
        lines.filter((line) => 'fingerprint' in line).map(({ fingerprint }) => fingerprint)
      )
    ).toEqual([['a', 'b'], ['c']]);
  });

  it('runs and writes every companion of a batch, each to its own weeks', async () => {
    const esClient = setUp();
    const other = { ...MOBILE_CRASH_GROUPS_COMPANION, name: 'other', indexBase: 'other-2' };

    await run(esClient, {
      platform: { ...MOBILE_SESSIONS_PLATFORM, companions: [MOBILE_CRASH_GROUPS_COMPANION, other] },
    });

    const queries = esClient.esql.query.mock.calls.map(([{ query }]) => query);
    expect(queries.filter((query) => query.includes('first_time = MIN'))).toHaveLength(2);
    const [, crashGroups, others] = bulksOf(esClient);
    expect(crashGroups[0]).toEqual({
      index: expect.objectContaining({ _index: CRASH_GROUPS_WEEK }),
    });
    expect(others[0]).toEqual({
      index: expect.objectContaining({
        _index: sessionsIndexFor('other-2', '2026-11-11T11:51:00.000Z'),
      }),
    });
  });

  it('writes no crash groups for the browser platform', async () => {
    const esClient = setUp();

    await run(esClient);

    const queries = esClient.esql.query.mock.calls.map(([{ query }]) => query);
    expect(queries.some((query) => query.includes('first_time = MIN'))).toBe(false);
    expect(BROWSER_SESSIONS_PLATFORM.companions).toEqual([]);
  });

  it('rebuilds mobile sessions from two days before the window, for crashes sent a day late', async () => {
    const esClient = setUp();

    await run(esClient, { platform: MOBILE_SESSIONS_PLATFORM });

    const summaryCall = esClient.esql.query.mock.calls.find(([{ query }]) =>
      query.includes('crash_count = COUNT')
    );
    expect(paramOf(summaryCall?.[0].params as estypes.EsqlNamedValue[], 'rebuild_from')).toBe(
      new Date(UNTIL - 2 * MINUTE - 48 * HOUR).toISOString()
    );
  });

  it('records per-bucket event counts before fetching changed session IDs when bucketTracking is set', async () => {
    const bucketMs = 5 * MINUTE;
    const bucketStart = Math.floor((UNTIL - 2 * MINUTE) / bucketMs) * bucketMs;
    const esClient = setUp();
    const baseImpl = esClient.esql.query.getMockImplementation();
    esClient.esql.query.mockImplementation(async (request) => {
      if (request.query.includes('BUCKET(@timestamp')) {
        return {
          columns: [
            { name: 'events', type: 'long' },
            { name: 'bucket', type: 'date' },
          ],
          values: [[42, new Date(bucketStart).toISOString()]],
        };
      }
      return baseImpl!(request);
    });

    const progress = await run(esClient, {
      bucketTracking: { bucketMs, horizonMs: 2 * HOUR },
    });

    const queries = esClient.esql.query.mock.calls.map(([{ query }]) => query);
    const bucketIdx = queries.findIndex((q) => q.includes('BUCKET(@timestamp'));
    const idsIdx = queries.findIndex((q) => q.includes('VALUES(session_id)'));
    expect(bucketIdx).toBeGreaterThan(-1);
    expect(bucketIdx).toBeLessThan(idsIdx);
    expect(progress.observedBucketCounts).toEqual({ [String(bucketStart)]: 42 });
  });

  it('skips bucket count queries for windows outside the tracking horizon or with zero changed sessions', async () => {
    const esClient = setUp({ changed: () => 0 });

    const progress = await run(esClient, {
      checkpoint: new Date(UNTIL - 4 * HOUR).toISOString(),
      windowMs: HOUR,
      bucketTracking: { bucketMs: 5 * MINUTE, horizonMs: 2 * HOUR },
    });

    const bucketQueries = esClient.esql.query.mock.calls.filter(([{ query }]) =>
      query.includes('BUCKET(@timestamp')
    );
    expect(bucketQueries).toHaveLength(0);
    expect(progress.observedBucketCounts).toEqual({});
  });
});

describe('syncWatermark', () => {
  const signal = new AbortController().signal;
  /** Answers the last-minute check with `recent` rows, then the newest-event query with `newest`. */
  const watermark = (recent: unknown[][], newest: string | null = null) => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.esql.query.mockImplementation((async ({ query }: { query: string }) =>
      query.includes('LIMIT 1')
        ? result(['@timestamp'], recent)
        : result(['newest'], [[newest]])) as unknown as typeof esClient.esql.query);
    return {
      esClient,
      until: syncWatermark(esClient, BROWSER_SESSIONS_PLATFORM.events, NOW, 3 * MINUTE, signal),
    };
  };
  const paramsOf = (esClient: ReturnType<typeof watermark>['esClient']) =>
    esClient.esql.query.mock.calls.map(([{ params }]) => params);

  it('keeps the sync delay, after one cheap query, while events land on time', async () => {
    const { esClient, until } = watermark([['2026-11-11T11:59:58.000Z']]);

    expect(await until).toBe(UNTIL);
    expect(esClient.esql.query).toHaveBeenCalledTimes(1);
    expect(esClient.esql.query.mock.calls[0][0].query).toContain('| LIMIT 1');
    expect(paramsOf(esClient)).toEqual([
      [
        { changed_from: new Date(UNTIL).toISOString() },
        { changed_to: new Date(NOW).toISOString() },
      ],
    ]);
  });

  it('stops just past the newest event of the 3 minutes while the pipeline lags', async () => {
    const newest = NOW - 2 * MINUTE;
    const { esClient, until } = watermark([], new Date(newest).toISOString());

    expect(await until).toBe(newest + 1);
    expect(esClient.esql.query.mock.calls[1][0].query).toContain('STATS newest = MAX(@timestamp)');
    expect(paramsOf(esClient)[1]).toEqual([
      { changed_from: new Date(NOW - 3 * MINUTE).toISOString() },
      { changed_to: new Date(UNTIL).toISOString() },
    ]);
  });

  it('includes a newest event with a nanosecond time, which parses to its millisecond', async () => {
    const { until } = watermark([], '2026-11-11T11:58:00.123456789Z');

    expect(await until).toBe(Date.parse('2026-11-11T11:58:00.123Z') + 1);
  });

  it('waits no more than 3 minutes when no event that recent has landed', async () => {
    expect(await watermark([], null).until).toBe(NOW - 3 * MINUTE);
  });
});

describe('sessionKeysOf', () => {
  it('keys each summary row by its service and session, skipping rows without them', () => {
    expect(
      sessionKeysOf(result(SUMMARY_COLUMNS, [summaryRow('a'), [null, 'b'], ['app', null]]))
    ).toEqual([{ service: 'app', session: 'a' }]);
  });

  it('has no keys without the key columns', () => {
    expect(sessionKeysOf(result(['other'], [['x']]))).toEqual([]);
  });
});

describe('supplementSessionIdsOf', () => {
  const keyOf = (session: string) => ({ service: 'app', session });

  it('keeps the batch ids of the keys’ sessions alone, as sent', () => {
    expect(supplementSessionIdsOf(['A', 'b', 'c'], [keyOf('a'), keyOf('c')])).toEqual(['A', 'c']);
  });

  it('keeps an id once for a session that several services use', () => {
    expect(supplementSessionIdsOf(['a'], [keyOf('a'), { service: 'other', session: 'a' }])).toEqual(
      ['a']
    );
  });

  it('has no ids without keys', () => {
    expect(supplementSessionIdsOf(['a'], [])).toEqual([]);
  });
});

describe('joinSessionColumns', () => {
  it('appends each supplement’s columns to the summary row of the same service and session', () => {
    const joined = joinSessionColumns(
      result(
        ['service', 'session', 'event_count'],
        [
          ['app', 'a', 3],
          ['app', 'b', 4],
        ]
      ),
      [result(REQUEST_DURATION_COLUMNS, [[1010, 2, 'app', 'a']])]
    );

    expect(joined.columns.map(({ name }) => name)).toEqual([
      'service',
      'session',
      'event_count',
      'http_request_duration_sum_ms',
      'http_request_duration_count',
    ]);
    expect(joined.values).toEqual([
      ['app', 'a', 3, 1010, 2],
      ['app', 'b', 4, null, null],
    ]);
  });

  it('returns the summary rows as they are without supplements', () => {
    const response = result(['service', 'session'], [['app', 'a']]);
    expect(joinSessionColumns(response, [])).toBe(response);
  });
});

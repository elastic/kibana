/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createEsqlClient, tableOf, verificationError } from '../../../test_utils/esql_client';
import {
  compileCountEvidenceQuery,
  compileDataStartQuery,
} from '../../strategies/known_failures/compile_known_failure_query';
import { groupLogs, readEvidenceHistory, summarizeLogs } from './summarize_logs';
import type { ResolvedScope } from '../types';

const logger = loggingSystemMock.createLogger();

const POPULATION =
  'FROM logs-* | WHERE @timestamp >= "2026-12-01T10:00:00.000Z" AND @timestamp < "2026-12-01T10:30:00.000Z"';
const SERIES_QUERY = `${POPULATION} | STATS errors = COUNT(*) BY bucket = BUCKET(@timestamp, 1 minute)`;

const evidenceScope = (overrides: Partial<ResolvedScope> = {}): ResolvedScope => ({
  origin: { type: 'evidence', detection_id: 'detection-1', evidence_id: 'E1' },
  kind: 'lines',
  population: POPULATION,
  settings: {},
  projection: [],
  ...overrides,
});

const NEWEST = tableOf(
  [
    ['@timestamp', 'date'],
    ['message', 'keyword'],
    ['kubernetes.pod.name', 'keyword'],
    ['kubernetes.namespace', 'keyword'],
    ['host.name', 'keyword'],
  ],
  ['2026-12-01T10:29:00.000Z', 'boom', 'pod-1', 'shop', 'node-1']
);

const PATTERNS = tableOf(
  [
    ['count', 'long'],
    ['first_seen', 'date'],
    ['last_seen', 'date'],
    ['example', 'keyword'],
    ['pattern', 'keyword'],
  ],
  [7, '2026-12-01T10:05:00.000Z', '2026-12-01T10:29:00.000Z', 'boom 42', 'boom <n>'],
  [3, '2026-12-01T10:01:00.000Z', '2026-12-01T10:20:00.000Z', 'bang', 'bang']
);

const MAPPED_TEXT = tableOf([
  ['message', 'keyword'],
  ['body.text', 'text'],
]);
const isNewest = (query: string) => /LIMIT 20(?!\d)/.test(query);
const isPatterns = (query: string) => query.includes('CATEGORIZE');

describe('summarizeLogs', () => {
  it('returns the total, the span, the patterns with refs and the column names, grouped', async () => {
    const { esClient, queries } = createEsqlClient((query) =>
      isNewest(query) ? NEWEST : PATTERNS
    );

    const summary = await summarizeLogs({ scope: evidenceScope(), esClient, logger });

    expect(summary).toEqual({
      status: 'found',
      total: 10,
      first_seen: '2026-12-01T10:01:00.000Z',
      last_seen: '2026-12-01T10:29:00.000Z',
      field: 'message',
      patterns_state: 'ok',
      patterns: [
        {
          ref: 'E1-pattern#1',
          pattern: 'boom <n>',
          count: 7,
          first_seen: '2026-12-01T10:05:00.000Z',
          last_seen: '2026-12-01T10:29:00.000Z',
          example: 'boom 42',
        },
        {
          ref: 'E1-pattern#2',
          pattern: 'bang',
          count: 3,
          first_seen: '2026-12-01T10:01:00.000Z',
          last_seen: '2026-12-01T10:20:00.000Z',
          example: 'bang',
        },
      ],
      patterns_omitted: 0,
      columns: [
        { prefix: '', names: ['@timestamp', 'message'] },
        { prefix: 'host', names: ['name'] },
        { prefix: 'kubernetes', names: ['namespace', 'pod.name'] },
      ],
      columns_omitted: 0,
    });
    expect(queries).toHaveLength(3);
    expect(esClient.esql.query).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ filter_path: ['columns.name', 'is_partial'] }),
      expect.objectContaining({ querystring: { drop_null_columns: true } })
    );
  });

  it('keeps the message and correlation fields discoverable on a wide source', async () => {
    const names = [
      ...Array.from({ length: 50 }, (_, i) => `f${i}`),
      'message',
      'trace.id',
      'service.name',
    ];
    const newest = tableOf(names.map((name) => [name, 'keyword']));
    const { esClient } = createEsqlClient((query) => (isNewest(query) ? newest : PATTERNS));
    const summary = await summarizeLogs({ scope: evidenceScope(), esClient, logger });

    if (summary.status !== 'found') throw new Error(`expected found, got ${summary.status}`);
    expect(summary.columns_omitted).toBe(33);
    expect(summary.columns).toEqual(
      expect.arrayContaining([
        { prefix: '', names: expect.arrayContaining(['message']) },
        { prefix: 'trace', names: ['id'] },
        { prefix: 'service', names: ['name'] },
      ])
    );
  });

  it('groups the column of the indicator text filter before `message`', async () => {
    const { esClient, queries } = createEsqlClient((query) =>
      isNewest(query) ? NEWEST : PATTERNS
    );

    await summarizeLogs({
      scope: evidenceScope({ textFilterField: 'host.name' }),
      esClient,
      logger,
    });

    expect(queries[1]).toContain('CATEGORIZE(host.name,');
  });

  it('groups another text column when the indicator text filter column holds no text', async () => {
    const nullGroup = tableOf(
      [
        ['count', 'long'],
        ['pattern', 'keyword'],
      ],
      [10, null]
    );
    const { esClient } = createEsqlClient((query) => {
      if (isNewest(query)) return NEWEST;
      if (query.endsWith('LIMIT 0')) return MAPPED_TEXT;
      return query.includes('CATEGORIZE(message,') ? nullGroup : PATTERNS;
    });

    expect(
      await summarizeLogs({
        scope: evidenceScope({ textFilterField: 'message' }),
        esClient,
        logger,
      })
    ).toMatchObject({
      field: 'body.text',
      patterns: [{ pattern: 'boom <n>' }, { pattern: 'bang' }],
    });
  });

  it('stays partial when another column replaces a read that skipped a cluster', async () => {
    const nullGroup = tableOf(
      [
        ['count', 'long'],
        ['pattern', 'keyword'],
      ],
      [10, null]
    );
    const { esClient } = createEsqlClient((query) => {
      if (isNewest(query)) return NEWEST;
      if (query.endsWith('LIMIT 0')) return MAPPED_TEXT;
      return query.includes('CATEGORIZE(message,') ? { ...nullGroup, is_partial: true } : PATTERNS;
    });

    expect(
      await summarizeLogs({
        scope: evidenceScope({ textFilterField: 'message' }),
        esClient,
        logger,
      })
    ).toMatchObject({ field: 'body.text', partial: true });
  });

  it.each([
    { name: 'the agent names the field', field: 'message', other: PATTERNS },
    { name: 'no other column holds text', field: undefined, other: undefined },
    { name: 'reading another column fails', field: undefined, other: new Error('shards failed') },
  ])('keeps the empty text filter column when $name', async ({ field, other }) => {
    const nullGroup = tableOf(
      [
        ['count', 'long'],
        ['pattern', 'keyword'],
      ],
      [10, null]
    );
    const { esClient } = createEsqlClient((query) => {
      if (isNewest(query)) return NEWEST;
      if (query.endsWith('LIMIT 0')) return MAPPED_TEXT;
      return query.includes('CATEGORIZE(body.text,') ? (other ?? nullGroup) : nullGroup;
    });

    expect(
      await summarizeLogs({
        scope: evidenceScope({ textFilterField: 'message' }),
        field,
        esClient,
        logger,
      })
    ).toMatchObject({ status: 'found', field: 'message', patterns: [] });
  });

  it('does not read a fallback column that is not mapped', async () => {
    const nullGroup = tableOf(
      [
        ['count', 'long'],
        ['pattern', 'keyword'],
      ],
      [10, null]
    );
    const { esClient, queries } = createEsqlClient((query) => {
      if (isNewest(query)) return NEWEST;
      return query.endsWith('LIMIT 0') ? tableOf([['message', 'keyword']]) : nullGroup;
    });

    expect(
      await summarizeLogs({
        scope: evidenceScope({ textFilterField: 'message' }),
        esClient,
        logger,
      })
    ).toMatchObject({ status: 'found', field: 'message', patterns: [] });
    expect(queries.some((query) => query.includes('CATEGORIZE(body.text,'))).toBe(false);
    expect(queries).toHaveLength(4);
  });

  it('does not try another text column when the scope holds no lines', async () => {
    const { esClient, queries } = createEsqlClient((query) =>
      isNewest(query) ? NEWEST : tableOf([['count', 'long']], [0])
    );

    expect(
      await summarizeLogs({
        scope: evidenceScope({ textFilterField: 'message' }),
        esClient,
        logger,
      })
    ).toMatchObject({ status: 'empty' });
    expect(queries.filter((query) => query.includes('body.text'))).toEqual([]);
  });

  it('groups the field the agent names before any other', async () => {
    const { esClient, queries } = createEsqlClient((query) =>
      isNewest(query) ? NEWEST : PATTERNS
    );

    await summarizeLogs({
      scope: evidenceScope({ textFilterField: 'host.name' }),
      field: 'kubernetes.pod.name',
      esClient,
      logger,
    });

    expect(queries[1]).toContain('CATEGORIZE(kubernetes.pod.name,');
  });

  it('applies the indicator projection to the lines it groups, so a hidden field stays hidden', async () => {
    const { esClient, queries } = createEsqlClient((query) =>
      isNewest(query) ? NEWEST : PATTERNS
    );

    await summarizeLogs({
      scope: evidenceScope({ projection: ['DROP secret'] }),
      esClient,
      logger,
    });

    expect(
      queries.every((query) => query.includes('| DROP secret |') || query.endsWith('DROP secret'))
    ).toBe(true);
  });

  it('counts the whole scope when no column holds text, and says so', async () => {
    const noText = tableOf(
      [
        ['@timestamp', 'date'],
        ['http.status', 'long'],
      ],
      ['2026-12-01T10:29:00.000Z', 503]
    );
    const totals = tableOf(
      [
        ['count', 'long'],
        ['first_seen', 'date'],
        ['last_seen', 'date'],
      ],
      [12, '2026-12-01T10:02:00.000Z', '2026-12-01T10:29:00.000Z']
    );
    const { esClient } = createEsqlClient((query) => (isNewest(query) ? noText : totals));

    expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toMatchObject({
      status: 'found',
      total: 12,
      patterns_state: 'no_text_field',
      patterns: [],
      columns: [
        { prefix: '', names: ['@timestamp'] },
        { prefix: 'http', names: ['status'] },
      ],
    });
  });

  describe('newest lines with no text column', () => {
    const noMessage = tableOf([['@timestamp', 'date']], ['2026-12-01T10:29:00.000Z']);

    const bothMapped = tableOf([
      ['message', 'keyword'],
      ['body.text', 'keyword'],
    ]);
    const totals = tableOf([['count', 'long']], [12]);
    const nullGroup = tableOf(
      [
        ['count', 'long'],
        ['pattern', 'keyword'],
      ],
      [12, null]
    );
    const isGrouping = (query: string) => isPatterns(query) || query.includes('SAMPLE');

    it.each(['message', 'body.text'])(
      'groups a mapped `%s` that older lines carry',
      async (name) => {
        const { esClient } = createEsqlClient((query) => {
          if (isNewest(query)) return noMessage;
          return query.endsWith('LIMIT 0') ? tableOf([[name, 'keyword']]) : PATTERNS;
        });

        expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toMatchObject({
          status: 'found',
          field: name,
          patterns_state: 'ok',
          patterns: [{ pattern: 'boom <n>' }, { pattern: 'bang' }],
        });
      }
    );

    it('tries the next mapped field when the first holds no text', async () => {
      const { esClient } = createEsqlClient((query) => {
        if (isNewest(query)) return noMessage;
        if (query.endsWith('LIMIT 0')) return bothMapped;
        return query.includes('CATEGORIZE(message,') ? nullGroup : PATTERNS;
      });

      expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toMatchObject({
        field: 'body.text',
        patterns: [{ pattern: 'boom <n>' }, { pattern: 'bang' }],
      });
    });

    it.each([
      { name: 'holds no text', response: nullGroup },
      { name: 'cannot be read', response: verificationError() },
    ])('returns the counts when every mapped field $name', async ({ response }) => {
      const { esClient } = createEsqlClient((query) => {
        if (isNewest(query)) return noMessage;
        if (query.endsWith('LIMIT 0')) return bothMapped;
        return isGrouping(query) ? response : totals;
      });

      const summary = await summarizeLogs({ scope: evidenceScope(), esClient, logger });

      expect(summary).toMatchObject({
        status: 'found',
        total: 12,
        patterns_state: 'no_text_field',
        patterns: [],
      });
      expect(summary).not.toHaveProperty('field');
    });

    it('returns the error of a failed column read, not a scope without text', async () => {
      const { esClient } = createEsqlClient((query) => {
        if (isNewest(query)) return noMessage;
        return query.endsWith('LIMIT 0') ? new Error('shards failed') : PATTERNS;
      });

      expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toEqual({
        status: 'error',
        reason: expect.stringContaining('shards failed'),
      });
    });

    it('marks the summary partial when a read with no text skipped a cluster', async () => {
      const { esClient } = createEsqlClient((query) => {
        if (isNewest(query)) return noMessage;
        if (query.endsWith('LIMIT 0')) return tableOf([['message', 'keyword']]);
        return isGrouping(query) ? { ...nullGroup, is_partial: true } : totals;
      });

      expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toMatchObject({
        partial: true,
        patterns_state: 'no_text_field',
      });
    });

    it('marks the summary partial when the column read skipped a cluster', async () => {
      const { esClient } = createEsqlClient((query) => {
        if (isNewest(query)) return noMessage;
        return query.endsWith('LIMIT 0')
          ? { ...tableOf([['@timestamp', 'date']]), is_partial: true }
          : totals;
      });

      expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toMatchObject({
        status: 'found',
        partial: true,
        patterns_state: 'no_text_field',
      });
    });
  });

  it('leaves the span out when the projection hides the timestamp', async () => {
    const hidden = tableOf([['message', 'keyword']], ['boom']);
    const grouped = tableOf(
      [
        ['count', 'long'],
        ['example', 'keyword'],
        ['pattern', 'keyword'],
      ],
      [4, 'boom', 'boom']
    );
    const { esClient, queries } = createEsqlClient((query) => (isNewest(query) ? hidden : grouped));

    const summary = await summarizeLogs({
      scope: evidenceScope({ projection: ['DROP @timestamp'] }),
      esClient,
      logger,
    });

    expect(queries[1]).not.toContain('MIN(@timestamp)');
    expect(summary).toMatchObject({ status: 'found', total: 4 });
    expect(summary).not.toHaveProperty('first_seen');
  });

  describe('a failed pattern read', () => {
    const failing = (error: Error) =>
      createEsqlClient((query) => {
        if (isNewest(query)) return NEWEST;
        if (query.endsWith('LIMIT 0')) return tableOf([['message', 'keyword']]);
        return query.includes('CATEGORIZE') || query.includes('SAMPLE') ? error : PATTERNS;
      }).esClient;

    it('returns the error, not a scope without text', async () => {
      expect(
        await summarizeLogs({
          scope: evidenceScope(),
          esClient: failing(new Error('shards failed')),
          logger,
        })
      ).toEqual({ status: 'error', reason: expect.stringContaining('shards failed') });
      expect(
        await summarizeLogs({
          scope: evidenceScope(),
          esClient: failing(verificationError()),
          logger,
        })
      ).toMatchObject({ status: 'error' });
    });

    it('counts the scope when the projection hid the column', async () => {
      expect(
        await summarizeLogs({
          scope: evidenceScope({ textFilterField: 'hidden' }),
          esClient: failing(verificationError()),
          logger,
        })
      ).toMatchObject({ status: 'found', patterns_state: 'no_text_field' });
    });
  });

  it('gives a summary of a named field refs that the default summary does not use', async () => {
    const { esClient } = createEsqlClient((query) => (isNewest(query) ? NEWEST : PATTERNS));

    expect(
      await summarizeLogs({ scope: evidenceScope(), field: 'host.name', esClient, logger })
    ).toMatchObject({
      patterns: [
        { ref: expect.stringMatching(/^logs-[0-9a-f]{6}#1$/) },
        { ref: expect.stringMatching(/^logs-[0-9a-f]{6}#2$/) },
      ],
    });
  });

  it('returns an error for a field name the composer cannot print, and sends no pattern query', async () => {
    const { esClient, queries } = createEsqlClient((query) =>
      isNewest(query) ? NEWEST : PATTERNS
    );

    expect(
      await summarizeLogs({ scope: evidenceScope(), field: 'a..b', esClient, logger })
    ).toMatchObject({
      status: 'error',
    });
    expect(queries.some((query) => query.includes('CATEGORIZE'))).toBe(false);
  });

  it('falls back to examples when grouping fails, and names the state', async () => {
    const examples = tableOf(
      [
        ['count', 'long'],
        ['first_seen', 'date'],
        ['last_seen', 'date'],
        ['examples', 'keyword'],
      ],
      [9, '2026-12-01T10:02:00.000Z', '2026-12-01T10:29:00.000Z', ['boom', 'bang']]
    );
    const { esClient } = createEsqlClient((query) => {
      if (isNewest(query)) return NEWEST;
      return isPatterns(query) ? new Error('categorize failed') : examples;
    });

    expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toMatchObject({
      status: 'found',
      total: 9,
      patterns_state: 'unavailable',
      patterns: [],
      examples: [
        { ref: 'E1-example#1', example: 'boom' },
        { ref: 'E1-example#2', example: 'bang' },
      ],
    });
  });

  it('refuses a field the agent names that is not a column, with the column names', async () => {
    const { esClient } = createEsqlClient((query) => {
      if (isNewest(query)) return NEWEST;
      if (isPatterns(query)) return verificationError();
      return tableOf([
        ['message', 'keyword'],
        ['host.name', 'keyword'],
      ]);
    });

    expect(
      await summarizeLogs({ scope: evidenceScope(), field: 'nope', esClient, logger })
    ).toEqual({
      status: 'unknown_field',
      field: 'nope',
      columns: ['message', 'host.name'],
    });
  });

  it.each([
    { name: 'a field the agent names', field: 'remote', scope: evidenceScope() },
    {
      name: "the item's own text filter",
      field: undefined,
      scope: evidenceScope({ textFilterField: 'remote' }),
    },
  ])('returns the error for $name when the column list is partial', async ({ field, scope }) => {
    const { esClient } = createEsqlClient((query) => {
      if (isNewest(query)) return NEWEST;
      return query.endsWith('LIMIT 0')
        ? { ...tableOf([['message', 'keyword']]), is_partial: true }
        : verificationError();
    });

    expect(await summarizeLogs({ scope, field, esClient, logger })).toEqual({
      status: 'error',
      reason: expect.stringContaining('verification_exception'),
    });
  });

  it('answers empty for a scope with no line', async () => {
    const { esClient } = createEsqlClient(() => tableOf([]));

    expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toEqual({
      status: 'empty',
    });
  });

  it('returns the data of a read that skipped a cluster, marked partial', async () => {
    const { esClient } = createEsqlClient((query) => ({
      ...(isNewest(query) ? NEWEST : PATTERNS),
      is_partial: true,
    }));

    expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toMatchObject({
      status: 'found',
      partial: true,
      total: 10,
    });
  });

  it('marks the summary partial when only the counts read skipped a cluster', async () => {
    const { esClient } = createEsqlClient((query) => {
      if (isNewest(query)) return NEWEST;
      return query.includes('without_field')
        ? { ...tableOf([['count', 'long']], [10]), is_partial: true }
        : PATTERNS;
    });

    expect(
      await summarizeLogs({ scope: evidenceScope(), field: 'message', esClient, logger })
    ).toMatchObject({ status: 'found', total: 10, partial: true });
  });

  it('returns the error of a read that failed, not a throw', async () => {
    const { esClient } = createEsqlClient(() => new Error('shards failed'));

    expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toEqual({
      status: 'error',
      reason: expect.stringContaining('shards failed'),
    });
  });

  it('takes the total, the span and the lines without the field from an ungrouped read', async () => {
    const counts = tableOf(
      [
        ['count', 'long'],
        ['first_seen', 'date'],
        ['last_seen', 'date'],
        ['without_field', 'long'],
      ],
      [1_500, '2026-12-01T10:00:00.000Z', '2026-12-01T10:30:00.000Z', 40]
    );
    const { esClient, queries } = createEsqlClient((query) => {
      if (isNewest(query)) return NEWEST;
      return isPatterns(query) ? PATTERNS : counts;
    });

    expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toMatchObject({
      total: 1_500,
      first_seen: '2026-12-01T10:00:00.000Z',
      last_seen: '2026-12-01T10:30:00.000Z',
      lines_without_field: 40,
      patterns: [{ count: 7 }, { count: 3 }],
    });
    expect(queries[2]).toContain('message IS NULL');
  });

  it('returns the error when the ungrouped read fails, not the grouped numbers', async () => {
    const { esClient } = createEsqlClient((query) => {
      if (isNewest(query)) return NEWEST;
      return isPatterns(query) ? PATTERNS : new Error('counts failed');
    });

    expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).toEqual({
      status: 'error',
      reason: expect.stringContaining('counts failed'),
    });
  });

  it('keeps to the character budget while the counts and the span stay', async () => {
    const long = 'x'.repeat(2_000);
    const many = tableOf(
      [
        ['count', 'long'],
        ['first_seen', 'date'],
        ['last_seen', 'date'],
        ['example', 'keyword'],
        ['pattern', 'keyword'],
      ],
      ...Array.from({ length: 30 }, (_, index) => [
        30 - index,
        '2026-12-01T10:01:00.000Z',
        '2026-12-01T10:29:00.000Z',
        long,
        `pattern ${index}`,
      ])
    );
    const { esClient } = createEsqlClient((query) => (isNewest(query) ? NEWEST : many));

    const summary = await summarizeLogs({ scope: evidenceScope(), esClient, logger });

    expect(summary).toMatchObject({ status: 'found', total: 465 });
    expect(JSON.stringify(summary).length).toBeLessThanOrEqual(3_000);
    expect(summary).toMatchObject({
      first_seen: '2026-12-01T10:01:00.000Z',
      last_seen: '2026-12-01T10:29:00.000Z',
    });
    expect((summary as { patterns_omitted: number }).patterns_omitted).toBeGreaterThan(0);
  });

  describe('a series item', () => {
    const series = tableOf(
      [
        ['errors', 'long'],
        ['bucket', 'date'],
      ],
      [1, '2026-12-01T10:00:00.000Z'],
      [40, '2026-12-01T10:01:00.000Z'],
      [0, '2026-12-01T10:02:00.000Z'],
      [2, '2026-12-01T10:03:00.000Z']
    );

    it('adds the digest of the whole series, with its peak wherever it is', async () => {
      const { esClient, queries } = createEsqlClient((query) => {
        if (query === SERIES_QUERY) return series;
        return isNewest(query) ? NEWEST : PATTERNS;
      });

      const summary = await summarizeLogs({
        scope: evidenceScope({ kind: 'series', seriesQuery: SERIES_QUERY }),
        esClient,
        logger,
      });

      expect(queries).toContain(SERIES_QUERY);
      expect(summary).toMatchObject({
        status: 'found',
        series: {
          digest: {
            buckets: 4,
            total: 43,
            peak: { period: '2026-12-01T10:01:00.000Z', matches: 40 },
            first_non_zero: '2026-12-01T10:00:00.000Z',
            last_non_zero: '2026-12-01T10:03:00.000Z',
          },
        },
      });
      // The model pays for each bucket on every later call, and the digest already states them.
      expect(summary).not.toHaveProperty('series.buckets');
    });

    it('reads the series of a lines item planned with one, with the level before its split', async () => {
      const { esClient, queries } = createEsqlClient((query) => {
        if (query === SERIES_QUERY) return series;
        return isNewest(query) ? NEWEST : PATTERNS;
      });

      const summary = await summarizeLogs({
        scope: evidenceScope({
          kind: 'lines',
          seriesQuery: SERIES_QUERY,
          seriesSplitAt: '2026-12-01T10:01:00.000Z',
        }),
        esClient,
        logger,
      });

      expect(queries).toContain(SERIES_QUERY);
      expect(summary).toMatchObject({
        status: 'found',
        series: {
          digest: {
            buckets: 4,
            before: { buckets: 1, lowest: 1, highest: 1, median: 1 },
            after: { buckets: 3, lowest: 0, highest: 40, median: 2 },
          },
        },
      });
    });

    it('runs the series query as written', async () => {
      const seriesQuery =
        'FROM logs-* | WHERE id == 9223372036854775807 | WHERE @timestamp >= "2026-12-01T10:00:00.000Z" AND @timestamp < "2026-12-01T10:30:00.000Z" | STATS errors = COUNT(*) BY bucket = BUCKET(@timestamp, 1 minute)';
      const { esClient, queries } = createEsqlClient((query) =>
        isNewest(query) ? NEWEST : PATTERNS
      );

      await summarizeLogs({
        scope: evidenceScope({ kind: 'series', seriesQuery }),
        esClient,
        logger,
      });

      expect(queries).toContain(seriesQuery);
    });

    it('marks the summary partial when only the series read skipped a cluster', async () => {
      const { esClient } = createEsqlClient((query) => {
        if (query === SERIES_QUERY) return { ...series, is_partial: true };
        return isNewest(query) ? NEWEST : PATTERNS;
      });

      expect(
        await summarizeLogs({
          scope: evidenceScope({ kind: 'series', seriesQuery: SERIES_QUERY }),
          esClient,
          logger,
        })
      ).toMatchObject({ status: 'found', partial: true });
    });

    it('keeps the series of a window with no line, where the level before is what is left', async () => {
      const { esClient } = createEsqlClient((query) =>
        query === SERIES_QUERY ? series : tableOf([])
      );

      expect(
        await summarizeLogs({
          scope: evidenceScope({
            kind: 'lines',
            seriesQuery: SERIES_QUERY,
            seriesSplitAt: '2026-12-01T10:03:00.000Z',
          }),
          esClient,
          logger,
        })
      ).toMatchObject({
        status: 'empty',
        series: {
          digest: {
            before: { buckets: 3, highest: 40 },
            after: { buckets: 1, highest: 2 },
          },
        },
      });
    });

    it.each([
      {
        name: 'the newest lines',
        handle: (query: string) => (isNewest(query) ? new Error('shards failed') : tableOf([])),
      },
      {
        name: 'the pattern read',
        handle: (query: string) => {
          if (isNewest(query)) return NEWEST;
          if (query.endsWith('LIMIT 0')) return tableOf([['message', 'keyword']]);
          return query.includes('CATEGORIZE') || query.includes('SAMPLE')
            ? new Error('shards failed')
            : PATTERNS;
        },
      },
      {
        name: 'the column read',
        handle: (query: string) =>
          isNewest(query)
            ? tableOf([['host.name', 'keyword']], ['node-1'])
            : new Error('shards failed'),
      },
    ])(
      'marks a failed read of $name partial when the series read skipped a cluster',
      async ({ handle }) => {
        const { esClient } = createEsqlClient((query) =>
          query === SERIES_QUERY ? { ...series, is_partial: true } : handle(query)
        );

        expect(
          await summarizeLogs({
            scope: evidenceScope({ kind: 'lines', seriesQuery: SERIES_QUERY }),
            esClient,
            logger,
          })
        ).toMatchObject({ status: 'error', partial: true, series: { digest: { buckets: 4 } } });
      }
    );

    it.each([
      {
        name: 'the newest lines',
        handle: (query: string) => (isNewest(query) ? new Error('shards failed') : tableOf([])),
      },
      {
        name: 'the column names',
        handle: (query: string) =>
          isNewest(query)
            ? tableOf([['host.name', 'keyword']], ['node-1'])
            : new Error('shards failed'),
      },
      {
        name: 'the patterns',
        handle: (query: string) => {
          if (isNewest(query)) return NEWEST;
          if (query.endsWith('LIMIT 0')) return tableOf([['message', 'keyword']]);
          return query.includes('CATEGORIZE') || query.includes('SAMPLE')
            ? new Error('shards failed')
            : PATTERNS;
        },
      },
    ])('keeps the series when the read of $name fails first', async ({ handle }) => {
      const { esClient } = createEsqlClient((query) =>
        query === SERIES_QUERY ? series : handle(query)
      );

      expect(
        await summarizeLogs({
          scope: evidenceScope({ kind: 'lines', seriesQuery: SERIES_QUERY }),
          esClient,
          logger,
        })
      ).toMatchObject({
        status: 'error',
        reason: expect.stringContaining('shards failed'),
        series: { digest: { buckets: 4 } },
      });
    });

    it('still returns the lines when the series query fails, and says why it has no digest', async () => {
      const { esClient } = createEsqlClient((query) => {
        if (query === SERIES_QUERY) return new Error('series failed');
        return isNewest(query) ? NEWEST : PATTERNS;
      });

      expect(
        await summarizeLogs({
          scope: evidenceScope({ kind: 'series', seriesQuery: SERIES_QUERY }),
          esClient,
          logger,
        })
      ).toMatchObject({
        status: 'found',
        total: 10,
        series_error: expect.stringContaining('series failed'),
      });
    });
  });

  describe('an item planned with a history', () => {
    const HISTORY_QUERY = `${POPULATION} | STATS errors = COUNT(*) BY hour = BUCKET(@timestamp, 60 minutes)`;
    const DATA_START_QUERY =
      'FROM logs-* | WHERE @timestamp >= "2026-11-24T09:00:00.000Z" AND @timestamp < "2026-12-01T10:00:00.000Z" | LIMIT 1';
    const series = tableOf(
      [
        ['errors', 'long'],
        ['bucket', 'date'],
      ],
      [1, '2026-12-01T10:00:00.000Z'],
      [40, '2026-12-01T10:01:00.000Z'],
      [0, '2026-12-01T10:02:00.000Z'],
      [2, '2026-12-01T10:03:00.000Z']
    );
    const hourly = (...counts: number[]) =>
      tableOf(
        [
          ['errors', 'long'],
          ['hour', 'date'],
        ],
        ...counts.map((count, index): [number, string] => [
          count,
          new Date(Date.parse('2026-12-01T01:00:00.000Z') + index * 3_600_000).toISOString(),
        ])
      );
    const DATA_START = tableOf([['@timestamp', 'date']], ['2026-12-01T00:30:00.000Z']);

    const summarize = ({
      field,
      ...answers
    }: {
      history?: unknown;
      dataStart?: unknown;
      field?: string;
    }) => {
      const { esClient, queries } = createEsqlClient((query) => {
        if (query === SERIES_QUERY) return series;
        if (query === HISTORY_QUERY) return (answers.history ?? hourly(40, 38, 42)) as never;
        if (query === DATA_START_QUERY) return (answers.dataStart ?? DATA_START) as never;
        return isNewest(query) ? NEWEST : PATTERNS;
      });
      return {
        queries,
        summary: summarizeLogs({
          scope: evidenceScope({
            seriesQuery: SERIES_QUERY,
            seriesSplitAt: '2026-12-01T10:01:00.000Z',
            history: { query: HISTORY_QUERY, dataStartQuery: DATA_START_QUERY },
          }),
          field,
          esClient,
          logger,
        }),
      };
    };

    it('returns the hourly level before the change, with the series window and the change size', async () => {
      const { summary, queries } = summarize({});

      expect(await summary).toMatchObject({
        status: 'found',
        history: {
          digest: {
            hours: 3,
            hours_with_matches: 3,
            level: { lowest: 38, highest: 42, median: 40 },
            data_start: '2026-12-01T00:30:00.000Z',
          },
        },
        series: {
          window_end: '2026-12-01T10:04:00.000Z',
          since_change: { matches: 42, minutes: 3, per_hour: 840 },
        },
      });
      expect(queries).toEqual(expect.arrayContaining([HISTORY_QUERY, DATA_START_QUERY]));
    });

    it('does not read the series and the history again for a named field', async () => {
      const { summary, queries } = summarize({ field: 'message' });

      const result = await summary;
      expect(result).toMatchObject({ status: 'found', total: 10 });
      expect(result).not.toHaveProperty('series');
      expect(result).not.toHaveProperty('history');
      expect(queries).not.toContain(SERIES_QUERY);
      expect(queries).not.toContain(HISTORY_QUERY);
      expect(queries).not.toContain(DATA_START_QUERY);
    });

    it.each([
      [
        'the history read fails',
        { history: new Error('history failed') },
        { reason: 'read_failed', message: expect.stringContaining('history failed') },
      ],
      [
        'the history read skipped a cluster',
        { history: { ...hourly(40, 38), is_partial: true } },
        { reason: 'read_failed', message: 'a cluster or project was skipped' },
      ],
      [
        'the data start read fails',
        { dataStart: new Error('start failed') },
        { reason: 'data_start_unavailable', message: expect.stringContaining('start failed') },
      ],
      [
        'the data start read skipped a cluster',
        { dataStart: { ...DATA_START, is_partial: true } },
        { reason: 'data_start_unavailable' },
      ],
      [
        'the source has no line before the change',
        { dataStart: tableOf([['@timestamp', 'date']]) },
        { reason: 'not_enough_history' },
      ],
      [
        'the source began less than a whole hour before the change',
        { dataStart: tableOf([['@timestamp', 'date']], ['2026-12-01T09:30:00.000Z']) },
        { reason: 'not_enough_history' },
      ],
    ])(
      'states the history is not measured, and keeps the lines and series, when %s',
      async (_name, answers, expected) => {
        const summary = await summarize(answers).summary;

        expect(summary).toMatchObject({
          status: 'found',
          total: 10,
          series: { digest: { buckets: 4 } },
          history: { not_measured: true, ...expected },
        });
        expect(summary).not.toHaveProperty('history.digest');
      }
    );

    it.each([
      ['the counts', { history: new errors.TimeoutError('too slow') }],
      ['the data start', { dataStart: new errors.TimeoutError('too slow') }],
    ])('says the history timed out when %s did, so it can be retried', async (_name, answers) => {
      expect(await summarize(answers).summary).toMatchObject({
        status: 'found',
        history: { not_measured: true, reason: 'timed_out', message: 'too slow' },
      });
    });

    it('keeps the lines when the batch history deadline expires', async () => {
      const { esClient } = createEsqlClient((query) => (isNewest(query) ? NEWEST : PATTERNS));
      const history = new AbortController();
      history.abort();

      const summary = await summarizeLogs({
        scope: evidenceScope({
          history: { query: HISTORY_QUERY, dataStartQuery: DATA_START_QUERY },
        }),
        esClient,
        logger,
        historyAbortSignal: history.signal,
      });

      expect(summary).toMatchObject({
        status: 'found',
        total: 10,
        history: { not_measured: true, reason: 'timed_out' },
      });
    });

    it('keeps on-demand history out of the default summary', async () => {
      const { esClient, queries } = createEsqlClient((query) =>
        isNewest(query) ? NEWEST : PATTERNS
      );

      const summary = await summarizeLogs({
        scope: evidenceScope({
          history: { query: HISTORY_QUERY, dataStartQuery: DATA_START_QUERY, onDemand: true },
        }),
        esClient,
        logger,
      });

      expect(summary.status).toBe('found');
      expect(summary).not.toHaveProperty('history');
      expect(queries).not.toContain(HISTORY_QUERY);
      expect(queries).not.toContain(DATA_START_QUERY);
    });

    it.each([
      { earlierMatches: 0, sourceStart: '2026-12-01T08:30:00.000Z', expected: 0 },
      { earlierMatches: 2, sourceStart: '2026-12-01T08:30:00.000Z', expected: 2 },
      { earlierMatches: 0, sourceStart: '2026-12-01T09:30:00.000Z', expected: undefined },
      {
        earlierMatches: 0,
        sourceStart: '2026-12-01T08:30:00.000Z',
        partial: true,
        expected: undefined,
      },
    ])(
      'uses source coverage for the adjacent comparison ($#)',
      async ({ earlierMatches, sourceStart, partial, expected }) => {
        const split = Date.parse('2026-12-01T10:00:00.000Z');
        const buckets = tableOf(
          [
            ['errors', 'long'],
            ['bucket', 'date'],
          ],
          ...Array.from({ length: 120 }, (_, minute): [number, string] => [
            minute === 30 ? earlierMatches : minute >= 60 ? 4 : 0,
            new Date(split + (minute - 60) * 60_000).toISOString(),
          ])
        );
        const { esClient, queries } = createEsqlClient((query) => {
          if (query === SERIES_QUERY) return buckets;
          if (query === DATA_START_QUERY) {
            return { ...tableOf([['@timestamp', 'date']], [sourceStart]), is_partial: partial };
          }
          return isNewest(query) ? NEWEST : PATTERNS;
        });

        const result = await summarizeLogs({
          scope: evidenceScope({
            seriesQuery: SERIES_QUERY,
            seriesSplitAt: new Date(split).toISOString(),
            history: { query: HISTORY_QUERY, dataStartQuery: DATA_START_QUERY, onDemand: true },
          }),
          esClient,
          logger,
        });

        expect(result).toMatchObject({
          status: 'found',
          series: { since_change: { minutes: 60 } },
        });
        if (expected === undefined) {
          expect(result).not.toHaveProperty('series.since_change.before_per_hour');
        } else {
          expect(result).toHaveProperty('series.since_change.before_per_hour', expected);
        }
        expect(result).not.toHaveProperty('series.unverifiedComparison');
        expect(queries).toContain(DATA_START_QUERY);
        expect(queries).not.toContain(HISTORY_QUERY);
      }
    );

    it.each([1, 3, 7])('reads only the requested %i days of on-demand history', async (days) => {
      const esql = 'FROM logs-* | WHERE level == "error"';
      const to = Date.parse('2026-12-01T10:00:00.000Z');
      const from = to - 7 * 24 * 3_600_000;
      const { esClient, queries } = createEsqlClient((query) =>
        query.includes('STATS') ? hourly(40, 38, 42) : DATA_START
      );

      const outcome = await readEvidenceHistory({
        scope: evidenceScope({
          history: {
            onDemand: true,
            query: compileCountEvidenceQuery({
              esql,
              from,
              to,
              bucketMinutes: 60,
              cpsEnabled: false,
            }),
            dataStartQuery: compileDataStartQuery({
              esql,
              from: from - 3_600_000,
              to,
              cpsEnabled: false,
            }),
          },
        }),
        days,
        esClient,
        logger,
      });

      expect(outcome).toMatchObject({ status: 'found', history: { digest: { hours: 3 } } });
      expect(queries).toEqual([
        compileCountEvidenceQuery({
          esql,
          from: to - days * 24 * 3_600_000,
          to,
          bucketMinutes: 60,
          cpsEnabled: false,
        }),
        compileDataStartQuery({
          esql,
          from: to - (days * 24 + 1) * 3_600_000,
          to,
          cpsEnabled: false,
        }),
      ]);
    });

    it('refuses to read a history the item does not have, and reads nothing', async () => {
      const { esClient, queries } = createEsqlClient(() => tableOf([]));

      expect(
        await readEvidenceHistory({ scope: evidenceScope(), days: 1, esClient, logger })
      ).toMatchObject({ status: 'not_readable' });
      expect(queries).toEqual([]);
    });

    it('says so when an item with a series was planned with no history', async () => {
      const { esClient } = createEsqlClient((query) => {
        if (query === SERIES_QUERY) return series;
        return isNewest(query) ? NEWEST : PATTERNS;
      });

      expect(
        await summarizeLogs({
          scope: evidenceScope({ seriesQuery: SERIES_QUERY }),
          esClient,
          logger,
        })
      ).toMatchObject({ history: { not_measured: true, reason: 'no_plan' } });
    });

    it('says nothing of a history for an item with neither a series nor a history', async () => {
      const { esClient } = createEsqlClient((query) => (isNewest(query) ? NEWEST : PATTERNS));

      expect(await summarizeLogs({ scope: evidenceScope(), esClient, logger })).not.toHaveProperty(
        'history'
      );
    });
  });

  describe('a source scope with failing pairs', () => {
    const reachPopulation = {
      source_id: 'source-2',
      from: '2026-12-01T10:00:00.000Z',
      to: '2026-12-01T10:30:00.000Z',
      where: [{ field: 'product.id', value: 'sample-product', match: 'value' as const }],
    };
    const failingScope = (): ResolvedScope =>
      evidenceScope({
        origin: { type: 'source', source_id: 'source-2' },
        failing: [{ field: 'http.status', value: 500, match: 'equals' }],
        reachPopulation,
      });
    it('keeps successful groups alongside failures and signals omitted groups', async () => {
      const { esClient, queries } = createEsqlClient((query) =>
        query.includes('LIMIT 0')
          ? NEWEST
          : tableOf(
              [
                ['count', 'long'],
                ['failing', 'long'],
                ['key1', 'keyword'],
                ['key2', 'keyword'],
              ],
              ...Array.from({ length: 11 }, (_, i): [number, number, string, string] => [
                20 - i,
                i,
                'shop',
                `node-${i}`,
              ])
            )
      );
      const result = await groupLogs({
        scope: failingScope(),
        fields: ['kubernetes.namespace', 'host.name'],
        esClient,
        logger,
      });
      expect(queries[1]).toContain(
        'COUNT(*) WHERE http.status == 500 BY key1 = kubernetes.namespace, key2 = host.name'
      );
      expect(result).toMatchObject({ status: 'found', truncated: true });
      if (result.status !== 'found') throw new Error(result.status);
      expect(result.groups).toHaveLength(10);
      expect(result.groups[0]).toMatchObject({
        values: ['shop', 'node-0'],
        count: 20,
        failing: 0,
        ref: expect.stringMatching(/^logs-.*#1$/),
      });
    });

    const counts = (rows: Array<[number, number]>) =>
      tableOf(
        [
          ['count', 'long'],
          ['failing', 'long'],
          ['without_field', 'long'],
        ],
        ...rows.map(([count, failing]): [number, number, number] => [count, failing, 0])
      );

    it('returns the failing lines with the total, counted in the same read', async () => {
      const { esClient, queries } = createEsqlClient((query) => {
        if (isNewest(query)) return NEWEST;
        return isPatterns(query) ? PATTERNS : counts([[1_500, 120]]);
      });

      const result = await summarizeLogs({ scope: failingScope(), esClient, logger });

      const counted = queries.filter((query) => query.includes('failing = COUNT(*)'));
      expect(counted).toHaveLength(1);
      expect(result).toMatchObject({
        total: 1_500,
        failing: 120,
        reach_ref: expect.stringMatching(/^logs-[0-9a-f]{6}#1$/),
        reach_query: counted[0],
        reach_population: reachPopulation,
      });
      // `query` stays the grouping read, so the counted one is the only place `failing` shows.
      expect(result).toHaveProperty('query', expect.not.stringContaining('failing = COUNT(*)'));
    });

    it('leaves failing out when the scope has no lines to share it over', async () => {
      const { esClient } = createEsqlClient((query) => {
        if (isNewest(query)) return NEWEST;
        return isPatterns(query) ? PATTERNS : counts([[0, 0]]);
      });

      expect(await summarizeLogs({ scope: failingScope(), esClient, logger })).toEqual({
        status: 'empty',
      });
    });
  });

  describe('a source scope', () => {
    const sourceScope = (): ResolvedScope =>
      evidenceScope({ origin: { type: 'source', source_id: 'source-2' } });

    it('numbers its patterns within a set derived from the query, and returns the query', async () => {
      const { esClient, queries } = createEsqlClient((query) =>
        isNewest(query) ? NEWEST : PATTERNS
      );

      const summary = await summarizeLogs({ scope: sourceScope(), esClient, logger });

      expect(summary).toMatchObject({
        query: queries[1],
        patterns: [
          { ref: expect.stringMatching(/^logs-[0-9a-f]{6}#1$/) },
          { ref: expect.stringMatching(/^logs-[0-9a-f]{6}#2$/) },
        ],
      });
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createEsqlClient, tableOf, verificationError } from '../../../test_utils/esql_client';
import { sampleLogs } from './sample_logs';
import { fitGroundingResult } from '../fit_grounding_result';
import { createEvidenceRowReference } from '../evidence_row_reference';
import type { ResolvedScope } from '../types';

const logger = loggingSystemMock.createLogger();

const POPULATION =
  'FROM logs-* | WHERE @timestamp >= "2026-12-01T10:00:00.000Z" AND @timestamp < "2026-12-01T10:30:00.000Z"';

const scope = (overrides: Partial<ResolvedScope> = {}): ResolvedScope => ({
  origin: { type: 'evidence', detection_id: 'detection-1', evidence_id: 'E1' },
  kind: 'lines',
  population: POPULATION,
  settings: {},
  projection: [],
  ...overrides,
});

const ROWS = tableOf(
  [
    ['@timestamp', 'date'],
    ['message', 'keyword'],
    ['host.name', 'keyword'],
  ],
  ['2026-12-01T10:29:00.000Z', 'boom', 'node-1'],
  ['2026-12-01T10:28:00.000Z', 'bang', null]
);

const isColumnsRead = (query: string) => query.endsWith('LIMIT 0');

describe('sampleLogs', () => {
  it('keeps both ends of a truncated trace under the response budget', async () => {
    const { esClient, queries } = createEsqlClient((query) => {
      const oldest = query.includes('SORT @timestamp ASC');
      return tableOf(
        [['message', 'keyword']],
        ...Array.from({ length: oldest ? 10 : 21 }, (_, index) => [
          `${oldest ? 'early' : 'late'} ${index} ${'x'.repeat(300)}`,
        ])
      );
    });

    const sample = await sampleLogs({ scope: scope(), order: 'both', esClient, logger });
    expect(queries).toHaveLength(2);
    expect(queries[1]).toContain('LIMIT 10');
    expect(sample).toMatchObject({
      status: 'found',
      truncated: true,
      rows: expect.arrayContaining([
        expect.objectContaining({ row: { message: expect.stringMatching(/^late 0/) } }),
        expect.objectContaining({ row: { message: expect.stringMatching(/^early 0/) } }),
      ]),
    });
    if (sample.status !== 'found') throw new Error('Expected rows');
    expect(new Set(sample.rows.map(({ ref }) => ref)).size).toBe(sample.rows.length);
    expect(JSON.stringify(sample).length).toBeLessThanOrEqual(3_000);
  });

  it('deduplicates overlapping documents without conflating identical messages across indices', async () => {
    const { esClient, queries } = createEsqlClient((query) => {
      const oldest = query.includes('SORT @timestamp ASC');
      return tableOf(
        [
          ['_index', 'keyword'],
          ['_id', 'keyword'],
          ['message', 'keyword'],
        ],
        ...(oldest
          ? [
              ['a', 'shared', 'same'],
              ['b', 'shared', 'same'],
            ]
          : [
              ['a', 'shared', 'same'],
              ...Array.from({ length: 20 }, (_, i) => ['a', String(i), 'new']),
            ])
      );
    });
    const sample = await sampleLogs({
      scope: scope({ origin: { type: 'source', source_id: 'source-1' } }),
      order: 'both',
      esClient,
      logger,
    });
    expect(queries[0]).toContain('FROM logs-* METADATA _id, _index | WHERE');
    if (sample.status !== 'found') throw new Error('Expected rows');
    expect(sample.rows.filter(({ row }) => row.message === 'same')).toHaveLength(2);
    expect(sample.rows.every(({ row }) => !('_id' in row || '_index' in row))).toBe(true);
  });

  it('preserves both ends when query metadata would exhaust the response budget', async () => {
    const { esClient } = createEsqlClient((query) => {
      const oldest = query.includes('SORT @timestamp ASC');
      return tableOf(
        [['message', 'keyword']],
        ...Array.from({ length: oldest ? 10 : 21 }, () => [oldest ? 'early' : 'late'])
      );
    });
    const sample = fitGroundingResult(
      await sampleLogs({
        scope: scope({
          origin: { type: 'source', source_id: 'source-1' },
          population: `${POPULATION} AND message == "${'x'.repeat(1400)}"`,
        }),
        order: 'both',
        esClient,
        logger,
      })
    );
    expect(sample).toMatchObject({
      status: 'found',
      rows: expect.arrayContaining([
        expect.objectContaining({ row: { message: 'early' } }),
        expect.objectContaining({ row: { message: 'late' } }),
      ]),
    });
    expect(sample).not.toHaveProperty('oldest_query');
    expect(sample).toMatchObject({ queries_omitted: true });
  });

  it('keeps both ends when the rows carry no identity and may overlap', async () => {
    // Rows that tie on the timestamp come back in either order: the oldest read starts with the
    // newest read's first row.
    const newest = Array.from({ length: 21 }, (_, index) => `m${24 - index}`);
    const oldest = ['m24', ...Array.from({ length: 9 }, (_, index) => `m${index}`)];
    const { esClient } = createEsqlClient((query) =>
      tableOf(
        [['message', 'keyword']],
        ...(query.includes('SORT @timestamp ASC') ? oldest : newest).map((message) => [message])
      )
    );

    const sample = await sampleLogs({ scope: scope(), order: 'both', esClient, logger });

    if (sample.status !== 'found') throw new Error('Expected rows');
    const returned = sample.rows.map(({ row }) => row.message);
    expect(returned.filter((message) => message === 'm24')).toHaveLength(2);
    expect(returned).toEqual(expect.arrayContaining(['m24', 'm0']));
  });

  it('keeps the newest rows when distinct documents have identical projected values', async () => {
    const { esClient, queries } = createEsqlClient((query) =>
      tableOf(
        [['message', 'keyword']],
        ...Array.from({ length: query.includes('SORT @timestamp ASC') ? 10 : 21 }, () => ['same'])
      )
    );

    const sample = await sampleLogs({ scope: scope(), order: 'both', esClient, logger });

    if (sample.status !== 'found') throw new Error('Expected rows');
    expect(sample.rows).toHaveLength(20);
    expect(sample.rows[0].ref).toBe(createEvidenceRowReference({ query: queries[0], index: 1 }));
  });

  it('keeps the newest rows and reports a failed oldest read', async () => {
    const { esClient } = createEsqlClient((query) =>
      query.includes('SORT @timestamp ASC')
        ? new Error('oldest timed out')
        : tableOf([['message', 'keyword']], ...Array.from({ length: 21 }, () => ['late']))
    );
    const sample = await sampleLogs({ scope: scope(), order: 'both', esClient, logger });
    expect(sample).toMatchObject({
      status: 'found',
      truncated: true,
      partial: true,
      oldest_read_failed: true,
      rows: expect.arrayContaining([expect.objectContaining({ row: { message: 'late' } })]),
    });
  });

  it('uses one query when all matching rows fit under the row cap', async () => {
    const { esClient, queries } = createEsqlClient(() => ROWS);
    const sample = await sampleLogs({ scope: scope(), order: 'both', esClient, logger });
    expect(queries).toHaveLength(1);
    expect(sample).toMatchObject({
      status: 'found',
      truncated: false,
      field_types: { message: 'keyword', 'host.name': 'keyword' },
      rows: [{ row: { message: 'boom' } }, { row: { message: 'bang' } }],
    });
  });

  it('discovers a failure outside the message column even on wide rows', async () => {
    const metadata = Array.from({ length: 80 }, (_, i) => `metadata.${i}`);
    const common = metadata.map(() => 'unchanged');
    const { esClient } = createEsqlClient(() =>
      tableOf(
        [
          ...metadata.map((name): [string, string] => [name, 'keyword']),
          ['message', 'keyword'],
          ['operation.outcome', 'keyword'],
        ],
        ...Array.from({ length: 5 }, () => [...common, 'success', null]),
        [...common, null, 'failed']
      )
    );

    const sample = await sampleLogs({ scope: scope(), order: 'newest', esClient, logger });

    expect(sample).toMatchObject({ status: 'found', truncated: false, fields_omitted: true });
    if (sample.status !== 'found') throw new Error(`expected rows, got ${sample.status}`);
    expect(sample.rows[5].row).toMatchObject({ 'operation.outcome': 'failed' });
    expect(JSON.stringify(sample).length).toBeLessThanOrEqual(3_000);
  });

  it('previews a varying field ahead of arrays that repeat on every row', async () => {
    const repeated = Array.from({ length: 10 }, (_, i) => `repeated.${i}`);
    const { esClient } = createEsqlClient(() =>
      tableOf(
        [...repeated, 'outcome'].map((name): [string, string] => [name, 'keyword']),
        [...repeated.map(() => ['a', 'b']), 'success'],
        [...repeated.map(() => ['a', 'b']), 'failed']
      )
    );

    const sample = await sampleLogs({ scope: scope(), order: 'newest', esClient, logger });

    expect(sample).toMatchObject({
      rows: [{ row: { outcome: 'success' } }, { row: { outcome: 'failed' } }],
    });
  });

  it.each([
    { textFilterField: undefined, kept: { message: 'boom' } },
    { textFilterField: 'log.level', kept: { message: 'boom', 'log.level': 'ERROR' } },
  ])(
    'keeps repeated columns ahead of varying ones when the filtered field is $textFilterField',
    async ({ textFilterField, kept }) => {
      const varying = Array.from({ length: 12 }, (_, i) => `varying.${i}`);
      const { esClient } = createEsqlClient(() =>
        tableOf(
          [...varying, 'message', 'log.level'].map((name): [string, string] => [name, 'keyword']),
          [...varying.map(() => 'a'), 'boom', 'ERROR'],
          [...varying.map(() => 'b'), 'boom', 'ERROR']
        )
      );

      const sample = await sampleLogs({
        scope: scope({ textFilterField }),
        order: 'newest',
        esClient,
        logger,
      });

      expect(sample).toMatchObject({ rows: [{ row: kept }, { row: kept }] });
    }
  );

  it('refuses a wildcard field name, and sends no query', async () => {
    const { esClient, queries } = createEsqlClient(() => ROWS);

    const sample = await sampleLogs({
      scope: scope(),
      fields: ['host.*'],
      order: 'newest',
      esClient,
      logger,
    });

    expect(sample).toEqual({ status: 'error', reason: expect.stringContaining('host.*') });
    expect(queries).toEqual([]);
  });

  it('previews the populated fields when the field list is empty', async () => {
    const { esClient, queries } = createEsqlClient(() => ROWS);

    const sample = await sampleLogs({
      scope: scope(),
      fields: [],
      order: 'newest',
      esClient,
      logger,
    });

    expect(sample).toMatchObject({ status: 'found' });
    expect(queries[0]).not.toContain('KEEP');
  });

  it('returns the named columns of each row with its ref, and no cell that is null', async () => {
    const { esClient, queries } = createEsqlClient(() => ROWS);

    const sample = await sampleLogs({
      scope: scope(),
      fields: ['message', 'host.name'],
      order: 'newest',
      esClient,
      logger,
    });

    expect(sample).toEqual({
      status: 'found',
      truncated: false,
      rows: [
        {
          ref: expect.stringMatching(/^logs-[0-9a-f]{6}#1$/),
          row: { '@timestamp': '2026-12-01T10:29:00.000Z', message: 'boom', 'host.name': 'node-1' },
        },
        {
          ref: expect.stringMatching(/^logs-[0-9a-f]{6}#2$/),
          row: { '@timestamp': '2026-12-01T10:28:00.000Z', message: 'bang' },
        },
      ],
    });
    expect(queries).toEqual([
      `${POPULATION} | SORT @timestamp DESC | LIMIT 21 | KEEP @timestamp, message, host.name`,
    ]);
  });

  it('returns an error for a column name the composer cannot print, and sends no query', async () => {
    const { esClient, queries } = createEsqlClient(() => ROWS);

    const sample = await sampleLogs({
      scope: scope(),
      fields: ['a..b'],
      order: 'newest',
      esClient,
      logger,
    });

    expect(sample).toMatchObject({ status: 'error' });
    expect(queries).toEqual([]);
  });

  it('reads the oldest rows first when asked, and returns the query of a source read', async () => {
    const { esClient, queries } = createEsqlClient(() => ROWS);

    const sample = await sampleLogs({
      scope: scope({ origin: { type: 'source', source_id: 'source-2' } }),
      fields: ['message'],
      order: 'oldest',
      esClient,
      logger,
    });

    expect(queries[0]).toContain('SORT @timestamp ASC');
    expect(sample).toMatchObject({ query: queries[0] });
  });

  it('applies the indicator projection before the named columns, so a hidden field is refused', async () => {
    const { esClient, queries } = createEsqlClient((query) =>
      isColumnsRead(query)
        ? tableOf([
            ['@timestamp', 'date'],
            ['message', 'keyword'],
          ])
        : verificationError()
    );

    const sample = await sampleLogs({
      scope: scope({ projection: ['DROP secret'] }),
      fields: ['secret'],
      order: 'newest',
      esClient,
      logger,
    });

    expect(queries[0]).toContain('| DROP secret | KEEP @timestamp, secret');
    expect(sample).toEqual({
      status: 'unknown_field',
      field: 'secret',
      columns: ['@timestamp', 'message'],
    });
  });

  it('refuses a name that is not a column, listing at most 50 names', async () => {
    const names = Array.from(
      { length: 80 },
      (_, index) => [`field_${index}`, 'keyword'] as [string, string]
    );
    const { esClient } = createEsqlClient((query) =>
      isColumnsRead(query) ? tableOf(names) : verificationError()
    );

    const sample = await sampleLogs({
      scope: scope(),
      fields: ['nope'],
      order: 'newest',
      esClient,
      logger,
    });

    expect(sample).toMatchObject({ status: 'unknown_field', field: 'nope' });
    expect((sample as { columns: string[] }).columns).toHaveLength(50);
  });

  it('reads the names that exist when another is not a column, and lists the unknown one', async () => {
    const { esClient, queries } = createEsqlClient((query) => {
      if (isColumnsRead(query)) {
        return tableOf([
          ['@timestamp', 'date'],
          ['message', 'keyword'],
        ]);
      }
      return query.includes('nope') ? verificationError() : ROWS;
    });

    const sample = await sampleLogs({
      scope: scope(),
      fields: ['message', 'nope'],
      order: 'newest',
      esClient,
      logger,
    });

    expect(queries.at(-1)).toContain('KEEP @timestamp, message');
    expect(sample).toMatchObject({
      status: 'found',
      unknown_fields: ['nope'],
      rows: [{ row: { message: 'boom' } }, { row: { message: 'bang' } }],
    });
  });

  it('previews a field that groups the rows, or that few of them hold, ahead of ids', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `id.${i}`);
    const { esClient } = createEsqlClient(() =>
      tableOf(
        [...ids, 'service', 'failure'].map((name): [string, string] => [name, 'keyword']),
        ...['web', 'web', 'cart'].map((service, row) => [
          ...ids.map((name) => `${name}-${row}`),
          service,
          row === 2 ? 'refused' : null,
        ])
      )
    );

    const sample = await sampleLogs({ scope: scope(), order: 'newest', esClient, logger });

    expect(sample).toMatchObject({
      rows: [
        { row: { service: 'web' } },
        { row: { service: 'web' } },
        { row: { service: 'cart', failure: 'refused' } },
      ],
    });
  });

  it('returns the original error when the column list is partial, not an unknown field', async () => {
    const { esClient } = createEsqlClient((query) =>
      isColumnsRead(query)
        ? { ...tableOf([['message', 'keyword']]), is_partial: true }
        : verificationError()
    );

    expect(
      await sampleLogs({ scope: scope(), fields: ['remote'], order: 'newest', esClient, logger })
    ).toEqual({ status: 'error', reason: expect.stringContaining('verification_exception') });
  });

  it('reads the rows without the time when the projection hides it', async () => {
    const { esClient, queries } = createEsqlClient((query) => {
      if (isColumnsRead(query)) return tableOf([['message', 'keyword']]);
      return query.includes('KEEP @timestamp')
        ? verificationError()
        : tableOf([['message', 'keyword']], ['boom']);
    });

    const sample = await sampleLogs({
      scope: scope({ projection: ['DROP @timestamp'] }),
      fields: ['message'],
      order: 'newest',
      esClient,
      logger,
    });

    expect(queries).toHaveLength(3);
    expect(sample).toMatchObject({ status: 'found', rows: [{ row: { message: 'boom' } }] });
  });

  it('keeps 20 rows and says more matched', async () => {
    const rows = Array.from({ length: 21 }, (_, index) => [
      `2026-12-01T10:${String(index).padStart(2, '0')}:00.000Z`,
      `line ${index}`,
    ]);
    const { esClient } = createEsqlClient(() =>
      tableOf(
        [
          ['@timestamp', 'date'],
          ['message', 'keyword'],
        ],
        ...rows
      )
    );

    const sample = await sampleLogs({
      scope: scope(),
      fields: ['message'],
      order: 'newest',
      esClient,
      logger,
    });

    expect(sample).toMatchObject({ status: 'found', truncated: true });
    expect((sample as { rows: unknown[] }).rows).toHaveLength(20);
  });

  it('cuts a long cell and drops rows to stay in the character budget', async () => {
    const rows = Array.from({ length: 10 }, (_, index) => [
      `2026-12-01T10:0${index}:00.000Z`,
      'x'.repeat(2_000),
    ]);
    const { esClient } = createEsqlClient(() =>
      tableOf(
        [
          ['@timestamp', 'date'],
          ['message', 'keyword'],
        ],
        ...rows
      )
    );

    const sample = await sampleLogs({
      scope: scope(),
      fields: ['message'],
      order: 'newest',
      esClient,
      logger,
    });

    expect(JSON.stringify(sample).length).toBeLessThanOrEqual(3_000);
    expect(sample).toMatchObject({ truncated: true });
    if (sample.status !== 'found') throw new Error(`expected rows, got ${sample.status}`);
    expect(String(sample.rows[0].row.message).length).toBeLessThanOrEqual(500);
  });

  it('returns a multi-value cell as text, not an array', async () => {
    const { esClient } = createEsqlClient(() => tableOf([['tags', 'keyword']], [['a', 'b']]));

    expect(
      await sampleLogs({ scope: scope(), fields: ['tags'], order: 'newest', esClient, logger })
    ).toMatchObject({
      rows: [{ row: { tags: '["a","b"]' } }],
    });
  });

  it.each([
    { status: 'empty', values: [] },
    { status: 'found', values: [['boom']] },
  ])('keeps the partial mark on a read that is $status', async ({ status, values }) => {
    const { esClient } = createEsqlClient(() => ({
      ...tableOf([['message', 'keyword']], ...values),
      is_partial: true,
    }));

    expect(
      await sampleLogs({ scope: scope(), fields: ['message'], order: 'newest', esClient, logger })
    ).toMatchObject({ status, partial: true });
  });

  it('returns the error of a read that failed for another reason', async () => {
    const { esClient } = createEsqlClient(() => new Error('shards failed'));

    expect(
      await sampleLogs({ scope: scope(), fields: ['message'], order: 'newest', esClient, logger })
    ).toEqual({
      status: 'error',
      reason: expect.stringContaining('shards failed'),
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlEsqlResult, FieldValue } from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { Duration, DurationUnit } from '@kbn/slo-schema';
import { createESQLCustomIndicator, createSLO } from '../fixtures/slo';
import { sevenDaysRolling } from '../fixtures/time_window';
import { ESQL_ROLLUP_ROW_LIMIT } from './build_esql_rollup_query';
import type { SLODefinition } from '../../domain/models';
import type { EsqlSLODefinition } from './is_esql_slo';
import {
  computeEsqlRollupWindow,
  getEsqlRollupDocId,
  runEsqlRollup,
  toEsqlRollupDocs,
} from './run_esql_rollup';

const MINUTE = 60_000;
const NOW = new Date('2026-12-11T12:00:30.000Z');

const createEsqlSLO = (params: Partial<SLODefinition> = {}): EsqlSLODefinition =>
  createSLO({
    indicator: createESQLCustomIndicator({ query: 'FROM logs-*', timestampField: '@timestamp' }),
    timeWindow: sevenDaysRolling(),
    groupBy: 'host.name',
    ...params,
  }) as EsqlSLODefinition;

const createTimeslicesSLO = (timesliceTarget: number, query = 'FROM logs-*') =>
  createEsqlSLO({
    indicator: createESQLCustomIndicator({ query, timestampField: '@timestamp' }),
    budgetingMethod: 'timeslices',
    objective: {
      target: 0.95,
      timesliceTarget,
      timesliceWindow: new Duration(5, DurationUnit.Minute),
    },
  });

const columns = [
  { name: 'slo.numerator', type: 'long' as const },
  { name: 'slo.denominator', type: 'long' as const },
  { name: '@timestamp', type: 'date' as const },
  { name: 'slo.groupings.host.name', type: 'keyword' as const },
];

const result = (values: FieldValue[][]): EsqlEsqlResult => ({ columns, values });

describe('computeEsqlRollupWindow', () => {
  it('rolls up 60s buckets up to the last closed bucket minus the sync delay for occurrences', () => {
    const slo = createEsqlSLO();
    const window = computeEsqlRollupWindow(slo, '2026-12-11T11:50:00.000Z', NOW);

    expect(window).toEqual({
      bucketMs: MINUTE,
      holdbackMs: 0,
      from: Date.parse('2026-12-11T11:50:00.000Z'),
      queryTo: Date.parse('2026-12-11T11:59:00.000Z'),
      persistTo: Date.parse('2026-12-11T11:59:00.000Z'),
    });
  });

  it('uses the timeslice window as bucket for timeslices', () => {
    const window = computeEsqlRollupWindow(
      createTimeslicesSLO(0.9),
      '2026-12-11T11:00:00.000Z',
      NOW
    );

    expect(window.bucketMs).toBe(5 * MINUTE);
    expect(new Date(window.queryTo).toISOString()).toBe('2026-12-11T11:55:00.000Z');
    expect(window.persistTo).toBe(window.queryTo);
  });

  it('holds back the last bucket for TS queries', () => {
    const window = computeEsqlRollupWindow(
      createTimeslicesSLO(0.9, 'TS metrics-*'),
      '2026-12-11T11:00:00.000Z',
      NOW
    );

    expect(window.holdbackMs).toBe(5 * MINUTE);
    expect(new Date(window.persistTo).toISOString()).toBe('2026-12-11T11:50:00.000Z');
  });

  it('backfills the time window on the first run', () => {
    const window = computeEsqlRollupWindow(createEsqlSLO(), undefined, NOW);

    expect(new Date(window.from).toISOString()).toBe('2026-12-04T12:00:00.000Z');
  });

  it('starts one bucket before the end without initial backfill', () => {
    const slo = createEsqlSLO();
    slo.settings.preventInitialBackfill = true;

    const window = computeEsqlRollupWindow(slo, undefined, NOW);

    expect(new Date(window.from).toISOString()).toBe('2026-12-11T11:58:00.000Z');
    expect(new Date(window.persistTo).toISOString()).toBe('2026-12-11T11:59:00.000Z');
  });
});

describe('toEsqlRollupDocs', () => {
  const persistBefore = Date.parse('2026-12-11T11:10:00.000Z');

  it('rounds the values and sets the groupings', () => {
    const docs = toEsqlRollupDocs(
      createEsqlSLO(),
      result([[9.6, 10.4, '2026-12-11T11:00:00.000Z', 'host-a']]),
      persistBefore
    );

    expect(docs).toEqual([
      {
        id: getEsqlRollupDocId('2026-12-11T11:00:00.000Z', 'host-a'),
        doc: {
          '@timestamp': '2026-12-11T11:00:00.000Z',
          slo: { numerator: 10, denominator: 10, groupings: { 'host.name': 'host-a' } },
        },
      },
    ]);
  });

  it('counts a null numerator as 0 when the bucket has a denominator', () => {
    const docs = toEsqlRollupDocs(
      createEsqlSLO(),
      result([[null, 10, '2026-12-11T11:00:00.000Z', 'host-a']]),
      persistBefore
    );

    expect(docs.map(({ doc }) => doc.slo)).toEqual([
      { numerator: 0, denominator: 10, groupings: { 'host.name': 'host-a' } },
    ]);
  });

  it('skips rows with a null denominator and held back buckets', () => {
    const docs = toEsqlRollupDocs(
      createEsqlSLO(),
      result([
        [null, null, '2026-12-11T11:00:00.000Z', 'host-a'],
        [1, null, '2026-12-11T11:00:00.000Z', 'host-b'],
        [1, 1, '2026-12-11T11:10:00.000Z', 'host-c'],
        [1, 1, '2026-12-11T11:09:00.000Z', 'host-d'],
      ]),
      persistBefore
    );

    expect(docs.map(({ doc }) => doc.slo.groupings['host.name'])).toEqual(['host-d']);
  });

  it('builds the instance id from the groupBy values in order, or * without groups', () => {
    const slo = createEsqlSLO({ groupBy: ['host.name', 'region'] });
    const docs = toEsqlRollupDocs(
      slo,
      {
        columns: [...columns, { name: 'slo.groupings.region', type: 'keyword' }],
        values: [[1, 1, '2026-12-11T11:00:00.000Z', 'host-a', 'eu']],
      },
      persistBefore
    );
    const ungrouped = toEsqlRollupDocs(
      createEsqlSLO({ groupBy: '*' }),
      {
        columns: columns.slice(0, 3),
        values: [[1, 1, '2026-12-11T11:00:00.000Z']],
      },
      persistBefore
    );

    expect(docs[0].id).toBe(getEsqlRollupDocId('2026-12-11T11:00:00.000Z', 'host-a,eu'));
    expect(docs[0].doc.slo.groupings).toEqual({ 'host.name': 'host-a', region: 'eu' });
    expect(ungrouped[0].id).toBe(getEsqlRollupDocId('2026-12-11T11:00:00.000Z', '*'));
    expect(ungrouped[0].doc.slo.groupings).toEqual({});
  });

  it('produces deterministic ids', () => {
    expect(getEsqlRollupDocId('2026-12-11T11:00:00.000Z', 'host-a')).toBe(
      getEsqlRollupDocId('2026-12-11T11:00:00.000Z', 'host-a')
    );
    expect(getEsqlRollupDocId('2026-12-11T11:00:00.000Z', 'host-a')).not.toBe(
      getEsqlRollupDocId('2026-12-11T11:01:00.000Z', 'host-a')
    );
  });

  it('does not set isGoodSlice for occurrences', () => {
    const [{ doc }] = toEsqlRollupDocs(
      createEsqlSLO(),
      result([[1, 1, '2026-12-11T11:00:00.000Z', 'host-a']]),
      persistBefore
    );

    expect(doc.slo).not.toHaveProperty('isGoodSlice');
  });

  it.each([
    [0.985, 2955, 3000, 1],
    [0.985, 2954.9, 3000, 0],
    [0.985, 0, 0, 1],
    [0, 0, 10, 0],
    [0, 1, 10, 1],
  ])(
    'sets isGoodSlice with target %s for %s / %s to %s',
    (target, numerator, denominator, expected) => {
      const [{ doc }] = toEsqlRollupDocs(
        createTimeslicesSLO(target),
        result([[numerator, denominator, '2026-12-11T11:00:00.000Z', 'host-a']]),
        persistBefore
      );

      expect(doc.slo.isGoodSlice).toBe(expected);
    }
  );
});

describe('runEsqlRollup', () => {
  const createDeps = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const internalClient = elasticsearchServiceMock.createElasticsearchClient();
    const updateProgress = jest.fn().mockResolvedValue(undefined);
    return { esClient, internalClient, updateProgress, executionRepository: { updateProgress } };
  };

  const run = (deps: ReturnType<typeof createDeps>, slo: EsqlSLODefinition, checkpoint?: string) =>
    runEsqlRollup({
      slo,
      checkpoint,
      now: NOW,
      queryClient: deps.esClient,
      internalClient: deps.internalClient,
      executionRepository: deps.executionRepository,
      logger: loggingSystemMock.createLogger(),
      signal: new AbortController().signal,
    });

  it('does nothing when no bucket is closed since the checkpoint', async () => {
    const deps = createDeps();

    const res = await run(deps, createEsqlSLO(), '2026-12-11T11:59:00.000Z');

    expect(res).toEqual({ chunks: 0, queries: 0, docs: 0, checkpoint: '2026-12-11T11:59:00.000Z' });
    expect(deps.esClient.esql.query).not.toHaveBeenCalled();
  });

  it('queries in chunks of 120 buckets and saves the checkpoint after each chunk', async () => {
    const deps = createDeps();
    deps.esClient.esql.query.mockResolvedValue(
      result([[1, 2, '2026-12-11T09:00:00.000Z', 'host-a']])
    );
    deps.internalClient.bulk.mockResolvedValue({ errors: false, items: [], took: 1 });
    const slo = createEsqlSLO();

    const res = await run(deps, slo, '2026-12-11T08:00:00.000Z');

    expect(res).toEqual({ chunks: 2, queries: 2, docs: 2, checkpoint: '2026-12-11T11:59:00.000Z' });
    expect(deps.esClient.esql.query.mock.calls.map(([params]) => params.filter)).toEqual([
      {
        range: {
          '@timestamp': { gte: '2026-12-11T08:00:00.000Z', lt: '2026-12-11T10:00:00.000Z' },
        },
      },
      {
        range: {
          '@timestamp': { gte: '2026-12-11T10:00:00.000Z', lt: '2026-12-11T11:59:00.000Z' },
        },
      },
    ]);
    expect(deps.esClient.bulk).not.toHaveBeenCalled();
    expect(deps.internalClient.esql.query).not.toHaveBeenCalled();
    expect(deps.internalClient.bulk).toHaveBeenCalledWith(
      expect.objectContaining({
        index: '.slo-observability.sli-v3.6',
        pipeline: `.slo-observability.sli.pipeline-${slo.id}-${slo.revision}`,
      }),
      expect.anything()
    );
    expect(deps.updateProgress.mock.calls).toEqual([
      [slo.id, slo.revision, { checkpoint: '2026-12-11T10:00:00.000Z' }],
      [slo.id, slo.revision, { checkpoint: '2026-12-11T11:59:00.000Z' }],
    ]);
  });

  it('stops after 5 chunks and resumes from the saved checkpoint on the next run', async () => {
    const deps = createDeps();
    deps.esClient.esql.query.mockResolvedValue(result([]));
    const slo = createEsqlSLO();

    const first = await run(deps, slo, '2026-12-10T08:00:00.000Z');

    expect(first).toEqual({
      chunks: 5,
      queries: 5,
      docs: 0,
      checkpoint: '2026-12-10T18:00:00.000Z',
    });
    expect(deps.updateProgress).toHaveBeenLastCalledWith(slo.id, slo.revision, {
      checkpoint: '2026-12-10T18:00:00.000Z',
    });

    const second = await run(deps, slo, first.checkpoint);

    expect(second.checkpoint).toBe('2026-12-11T04:00:00.000Z');
    expect(deps.esClient.esql.query).toHaveBeenCalledTimes(10);
  });

  it('queries one bucket past the persisted range for TS queries', async () => {
    const deps = createDeps();
    deps.esClient.esql.query.mockResolvedValue(result([]));

    await run(deps, createTimeslicesSLO(0.9, 'TS metrics-*'), '2026-12-11T11:40:00.000Z');

    expect(deps.esClient.esql.query.mock.calls[0][0].filter).toEqual({
      range: {
        '@timestamp': { gte: '2026-12-11T11:40:00.000Z', lt: '2026-12-11T11:55:00.000Z' },
      },
    });
    expect(deps.internalClient.bulk).not.toHaveBeenCalled();
    expect(deps.updateProgress).toHaveBeenCalledWith(expect.any(String), expect.any(Number), {
      checkpoint: '2026-12-11T11:50:00.000Z',
    });
  });

  const rowLimitResult = () =>
    result(
      Array.from({ length: ESQL_ROLLUP_ROW_LIMIT }, () => [1, 1, '2026-12-11T08:00:00.000Z', 'h'])
    );

  it('halves the chunk and retries when the query returns the row limit', async () => {
    const deps = createDeps();
    deps.esClient.esql.query
      .mockResolvedValueOnce(rowLimitResult())
      .mockResolvedValue(result([[1, 2, '2026-12-11T08:00:00.000Z', 'host-a']]));
    deps.internalClient.bulk.mockResolvedValue({ errors: false, items: [], took: 1 });
    const slo = createEsqlSLO();

    const res = await run(deps, slo, '2026-12-11T08:00:00.000Z');

    expect(res).toEqual({ chunks: 4, queries: 5, docs: 4, checkpoint: '2026-12-11T11:59:00.000Z' });
    expect(
      deps.esClient.esql.query.mock.calls.map(([params]) => {
        const { gte, lt } = (
          params.filter as { range: Record<string, { gte: string; lt: string }> }
        ).range['@timestamp'];
        return [gte, lt];
      })
    ).toEqual([
      ['2026-12-11T08:00:00.000Z', '2026-12-11T10:00:00.000Z'],
      ['2026-12-11T08:00:00.000Z', '2026-12-11T09:00:00.000Z'],
      ['2026-12-11T09:00:00.000Z', '2026-12-11T10:00:00.000Z'],
      ['2026-12-11T10:00:00.000Z', '2026-12-11T11:00:00.000Z'],
      ['2026-12-11T11:00:00.000Z', '2026-12-11T11:59:00.000Z'],
    ]);
    expect(deps.updateProgress.mock.calls[0]).toEqual([
      slo.id,
      slo.revision,
      { checkpoint: '2026-12-11T09:00:00.000Z' },
    ]);
  });

  it('throws when a single bucket returns the row limit', async () => {
    const deps = createDeps();
    deps.esClient.esql.query.mockResolvedValue(rowLimitResult());

    await expect(run(deps, createEsqlSLO(), '2026-12-11T08:00:00.000Z')).rejects.toThrow(
      /more than 10000 rows for \[2026-12-11T08:00:00.000Z, 2026-12-11T08:01:00.000Z\): this is not supported/
    );
    expect(deps.esClient.esql.query).toHaveBeenCalledTimes(7);
    expect(deps.updateProgress).not.toHaveBeenCalled();
  });

  it('does not advance the checkpoint when the query fails', async () => {
    const deps = createDeps();
    deps.esClient.esql.query.mockRejectedValue(new Error('index not found'));

    await expect(run(deps, createEsqlSLO(), '2026-12-11T11:50:00.000Z')).rejects.toThrow(
      'index not found'
    );
    expect(deps.updateProgress).not.toHaveBeenCalled();
  });

  it('keeps the checkpoint of the completed chunks when a bulk fails', async () => {
    const deps = createDeps();
    deps.esClient.esql.query.mockResolvedValue(
      result([[1, 2, '2026-12-11T09:00:00.000Z', 'host-a']])
    );
    deps.internalClient.bulk
      .mockResolvedValueOnce({ errors: false, items: [], took: 1 })
      .mockResolvedValueOnce({
        errors: true,
        took: 1,
        items: [{ index: { _index: 'x', status: 400, error: { type: 'x', reason: 'mapping' } } }],
      });

    await expect(run(deps, createEsqlSLO(), '2026-12-11T08:00:00.000Z')).rejects.toThrow(
      'Failed to index ES|QL rollup documents: mapping'
    );
    expect(deps.updateProgress.mock.calls.map(([, , progress]) => progress.checkpoint)).toEqual([
      '2026-12-11T10:00:00.000Z',
    ]);
  });
});

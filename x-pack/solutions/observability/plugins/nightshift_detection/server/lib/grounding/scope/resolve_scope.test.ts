/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createEsqlClient, tableOf } from '../../../test_utils/esql_client';
import { attachmentsOf, detectionBatchData } from '../../../test_utils/triager_case';
import type { DetectionCaseData } from '../../judge_case/detection_case_builder';
import type { DetectionCaseBuilder } from '../../judge_case/detection_case_builder';
import { resolveScope } from './resolve_scope';
import type { GroundingScope } from './scope_schema';

const request = {} as KibanaRequest;
const TIME_RANGE =
  'WHERE @timestamp >= "2026-12-01T10:00:00.000Z" AND @timestamp < "2026-12-01T10:30:00.000Z"';
const LINES_QUERY = `FROM logs-* | WHERE MATCH_PHRASE(message, "boom") | ${TIME_RANGE} | KEEP @timestamp, message`;
const SERIES_QUERY = `FROM logs-* | ${TIME_RANGE} | STATS errors = COUNT(*) BY bucket = BUCKET(@timestamp, 1 minute)`;

const caseData = (overrides: Partial<DetectionCaseData> = {}): DetectionCaseData =>
  ({
    source_id: 'source-1',
    detection_id: 'detection-1',
    case: {
      kind: 'join',
      signal: {},
      candidates: [
        {
          event: {
            id: 'event-1',
            members: [{ source_id: 'source-2' }],
          },
        },
      ],
      closed_event: { id: 'event-2', members: [{ source_id: 'source-3' }] },
      evidence: [
        { id: 'E1', query: LINES_QUERY, result: 'found' },
        { id: 'E2', query: SERIES_QUERY, result: 'found' },
        { id: 'E3', query: 'FROM logs-* | LIMIT 5', result: 'found' },
        { id: 'E4', result: 'skipped', reason: 'case_budget' },
      ],
    },
    rows: {},
    ...overrides,
  }) as unknown as DetectionCaseData;

const COLUMNS = {
  ...tableOf([]),
  all_columns: [
    { name: 'service.name', type: 'keyword' },
    { name: 'cloud-region', type: 'keyword' },
    { name: 'labels.app/name', type: 'text' },
    { name: 'client.ip', type: 'ip' },
    { name: 'http.status', type: 'long' },
  ],
};

const setup = ({
  view = { view_name: '$.nightshift-view', cps_enabled: false },
  columns = COLUMNS,
}: {
  view?: { view_name: string; cps_enabled: boolean } | null;
  columns?: Record<string, unknown> | Error;
} = {}) => {
  const viewOf = jest.fn().mockResolvedValue(view ?? undefined);
  const { esClient, queries } = createEsqlClient(() => columns);
  const getBuilder = () => ({ viewOf }) as unknown as DetectionCaseBuilder;
  const resolve = (scope: GroundingScope, cases: DetectionCaseData[] = [caseData()]) =>
    resolveScope(scope, {
      attachments: attachmentsOf(detectionBatchData(cases)),
      request,
      spaceId: 'space-1',
      getBuilder,
      esClient,
      logger: loggingSystemMock.createLogger(),
    });
  return { resolve, viewOf, queries };
};

const source = (overrides: Partial<Extract<GroundingScope, { type: 'source' }>> = {}) =>
  ({
    type: 'source',
    source_id: 'source-2',
    from: '2026-12-01T10:00:00.000Z',
    to: '2026-12-01T10:30:00.000Z',
    where: [{ field: 'service.name', value: 'checkout' }],
    ...overrides,
  }) as GroundingScope;

describe('resolveScope, evidence scope', () => {
  it('cuts the item to its population and names the item as the origin', async () => {
    const { resolve } = setup();

    expect(await resolve({ type: 'evidence', evidence_id: 'E1' })).toEqual({
      origin: { type: 'evidence', detection_id: 'detection-1', evidence_id: 'E1' },
      kind: 'lines',
      population: `FROM logs-* | WHERE MATCH_PHRASE(message, "boom") | ${TIME_RANGE}`,
      settings: {},
      projection: ['KEEP @timestamp, message'],
      textFilterField: 'message',
    });
  });

  it('keeps a series item whole, so its digest can run the query as written', async () => {
    const { resolve } = setup();

    expect(await resolve({ type: 'evidence', evidence_id: 'E2' })).toMatchObject({
      kind: 'series',
      seriesQuery: SERIES_QUERY,
    });
  });

  it('reads the lines of an item planned with its series, and its series for the digest', async () => {
    const { resolve } = setup();
    const withSeries = caseData();
    withSeries.case.evidence[0] = {
      ...withSeries.case.evidence[0],
      series: { query: SERIES_QUERY, split_at: '2026-12-01T10:25:00.000Z' },
    };

    expect(await resolve({ type: 'evidence', evidence_id: 'E1' }, [withSeries])).toMatchObject({
      kind: 'lines',
      population: `FROM logs-* | WHERE MATCH_PHRASE(message, "boom") | ${TIME_RANGE}`,
      seriesQuery: SERIES_QUERY,
      seriesSplitAt: '2026-12-01T10:25:00.000Z',
    });
  });

  it('hands on the history and the data start queries of an item planned with them', async () => {
    const { resolve } = setup();
    const withHistory = caseData();
    withHistory.case.evidence[0] = {
      ...withHistory.case.evidence[0],
      history: { query: SERIES_QUERY, data_start_query: 'FROM logs-* | LIMIT 1' },
    };

    expect(await resolve({ type: 'evidence', evidence_id: 'E1' }, [withHistory])).toMatchObject({
      history: { query: SERIES_QUERY, dataStartQuery: 'FROM logs-* | LIMIT 1' },
    });
  });

  it('keeps the planned series and history of E1 when its evidence is a count query', async () => {
    const { resolve } = setup();
    const plannedSeries =
      'FROM logs-* | STATS errors = COUNT(*) BY bucket = BUCKET(@timestamp, 1 minute)';
    const counted = caseData();
    counted.case.evidence[0] = {
      ...counted.case.evidence[0],
      query: SERIES_QUERY,
      series: { query: plannedSeries, split_at: '2026-12-01T10:25:00.000Z' },
      history: { query: SERIES_QUERY, data_start_query: 'FROM logs-* | LIMIT 1' },
    };

    expect(await resolve({ type: 'evidence', evidence_id: 'E1' }, [counted])).toMatchObject({
      kind: 'series',
      seriesQuery: plannedSeries,
      seriesSplitAt: '2026-12-01T10:25:00.000Z',
      history: { query: SERIES_QUERY, dataStartQuery: 'FROM logs-* | LIMIT 1' },
    });
  });

  it.each([
    ['an item the case does not have', { type: 'evidence', evidence_id: 'E9' }, 'unknown_evidence'],
    [
      'an item whose query has no time range',
      { type: 'evidence', evidence_id: 'E3' },
      'not_readable',
    ],
    [
      'an item that lost its query to the case budget',
      { type: 'evidence', evidence_id: 'E4' },
      'not_readable',
    ],
    [
      'a detection the batch does not hold',
      { type: 'evidence', evidence_id: 'E1', detection_id: 'other' },
      'no_case',
    ],
  ] as const)('refuses %s', async (_name, scope, status) => {
    const { resolve } = setup();

    expect(await resolve(scope)).toMatchObject({ status });
  });
});

describe('resolveScope, source scope', () => {
  it('reads the source through its view, filtered by the pairs and the window', async () => {
    const { resolve, viewOf } = setup();

    const resolved = await resolve(source());

    expect(viewOf).toHaveBeenCalledWith({
      request,
      spaceId: 'space-1',
      sourceId: 'source-2',
    });
    expect(resolved).toEqual({
      origin: { type: 'source', source_id: 'source-2' },
      kind: 'lines',
      population: expect.stringMatching(/^FROM \$\.nightshift-view\b/),
      settings: {},
      projection: [],
    });
    const { population } = resolved as { population: string };
    expect(population).toContain('MV_CONTAINS(service.name, "checkout")');
    expect(population).toContain('"2026-12-01T10:00:00.000Z"');
    expect(population).toContain('"2026-12-01T10:30:00.000Z"');
  });

  it('makes a column of a field name with a hyphen or a slash, never an arithmetic expression', async () => {
    const { resolve } = setup();

    const resolved = await resolve(
      source({
        where: [
          { field: 'cloud-region', value: 'eu' },
          { field: 'labels.app/name', value: 'cart' },
        ],
      })
    );

    const { population } = resolved as { population: string };
    expect(population).toContain('MV_CONTAINS(`cloud-region`, "eu")');
    expect(population).toContain('MV_CONTAINS(labels.`app/name`, "cart")');
  });

  it('resolves the failing pairs as the where pairs match, by the types of the view', async () => {
    const { resolve } = setup();

    const resolved = await resolve(
      source({
        failing: [
          { field: 'labels.app/name', value: 'cart' },
          { field: 'client.ip', value: '10.0.0.1' },
          { field: 'http.status', value: 500 },
        ],
      })
    );

    expect(resolved).toMatchObject({
      reachPopulation: {
        source_id: 'source-2',
        from: '2026-12-01T10:00:00.000Z',
        to: '2026-12-01T10:30:00.000Z',
        where: [{ field: 'service.name', value: 'checkout', match: 'value' }],
      },
      failing: [
        { field: 'labels.app/name', value: 'cart', match: 'value' },
        { field: 'client.ip', value: '10.0.0.1', match: 'equals' },
        { field: 'http.status', value: 500, match: 'equals' },
      ],
    });
  });

  it('uses the requested phrase and substring match modes', async () => {
    const { resolve } = setup();

    const resolved = await resolve(
      source({
        where: [{ field: 'labels.app/name', value: 'POST /checkout', match: 'phrase' }],
        failing: [
          { field: 'labels.app/name', value: 500, match: 'phrase' },
          { field: 'service.name', value: 'check', match: 'substring' },
        ],
      })
    );

    expect(resolved).toMatchObject({
      population: expect.stringContaining('MATCH_PHRASE(labels.`app/name`, "POST /checkout")'),
      failing: [
        { field: 'labels.app/name', value: '500', match: 'phrase' },
        { field: 'service.name', value: 'check', match: 'substring' },
      ],
    });
  });

  it.each([
    ['a keyword column', 'service.name', { status: 'not_readable' }],
    ['a column that is not text', 'client.ip', { status: 'not_readable' }],
    ['a name that is not a column', 'nope', { status: 'unknown_field', field: 'nope' }],
  ])('refuses a phrase on %s', async (_name, field, refusal) => {
    const { resolve } = setup();

    expect(
      await resolve(source({ where: [{ field, value: 'x', match: 'phrase' }] }))
    ).toMatchObject(refusal);
  });

  it('keeps `==` for a string on a column that is not text, and reads the types of the view', async () => {
    const { resolve, queries } = setup();

    const resolved = await resolve(source({ where: [{ field: 'client.ip', value: '10.0.0.1' }] }));

    expect((resolved as { population: string }).population).toContain('client.ip == "10.0.0.1"');
    expect(queries).toEqual([
      expect.stringMatching(
        /^FROM \$\.nightshift-view \| WHERE @timestamp >= "[^"]+" AND @timestamp < "[^"]+" \| LIMIT 0$/
      ),
    ]);
  });

  it('returns an error when the column types cannot be read', async () => {
    const { resolve } = setup({ columns: new Error('shards failed') });

    expect(await resolve(source())).toEqual({
      status: 'error',
      reason: expect.stringContaining('shards failed'),
    });
  });

  it('refuses a string filter on a field an incomplete column read does not list', async () => {
    const { resolve } = setup({ columns: { ...COLUMNS, is_partial: true } });

    expect(await resolve(source({ where: [{ field: 'remote.only', value: 'x' }] }))).toEqual({
      status: 'error',
      reason: expect.stringContaining('remote.only'),
    });
    expect(await resolve(source())).toMatchObject({ kind: 'lines' });
  });

  it('matches a boolean within a multi-value column, and a number by equality', async () => {
    const { resolve } = setup();

    const resolved = await resolve(
      source({
        where: [
          { field: 'retried', value: true },
          { field: 'http.status', value: 503 },
        ],
      })
    );

    const { population } = resolved as { population: string };
    expect(population).toContain('MV_CONTAINS(retried, TRUE)');
    expect(population).toContain('http.status == 503');
  });

  it('keeps a value with quotes and pipes a string, not a command', async () => {
    const { resolve } = setup();

    const resolved = await resolve(
      source({ where: [{ field: 'service.name', value: 'x" | DROP y | WHERE "1' }] })
    );

    expect((resolved as { population: string }).population).toContain(
      'MV_CONTAINS(service.name, "x\\" | DROP y | WHERE \\"1")'
    );
  });

  it('refuses a field that is not a column name instead of throwing', async () => {
    const { resolve } = setup();

    expect(await resolve(source({ where: [{ field: 'a..b', value: 'x' }] }))).toMatchObject({
      status: 'not_readable',
    });
  });

  it('keeps the project routing as a setting, apart from the population', async () => {
    const { resolve } = setup({ view: { view_name: '$.nightshift-view', cps_enabled: true } });

    const resolved = await resolve(source());

    expect(resolved).toMatchObject({ settings: { project_routing: expect.any(String) } });
    expect((resolved as { population: string }).population).not.toContain('SET ');
  });

  it('accepts a source that a candidate member or the closed event names', async () => {
    const { resolve } = setup();

    expect(await resolve(source({ source_id: 'source-3' }))).toMatchObject({ kind: 'lines' });
  });

  it('suggests a bounded window ending at the requested time without reading the source', async () => {
    const { resolve, viewOf } = setup();
    const to = '2026-12-01T11:30:00.000Z';
    expect(await resolve(source({ to }))).toMatchObject({
      status: 'window_too_wide',
      suggested_window: { from: '2026-12-01T10:30:00.000Z', to },
    });
    expect(viewOf).not.toHaveBeenCalled();
  });

  it.each([
    ['a source no case names', source({ source_id: 'elsewhere' }), 'unknown_source'],
    [
      'a window that ends before it starts',
      source({ to: '2026-12-01T09:00:00.000Z' }),
      'not_readable',
    ],
    ['no where pair', source({ where: [] }), 'where_required'],
  ])('refuses %s', async (_name, scope, status) => {
    const { resolve, viewOf } = setup();

    expect(await resolve(scope)).toMatchObject({ status });
    expect(viewOf).not.toHaveBeenCalled();
  });

  it('refuses a source whose view is not there', async () => {
    const { resolve } = setup({ view: null });

    expect(await resolve(source())).toEqual({ status: 'unknown_source', source_id: 'source-2' });
  });
});

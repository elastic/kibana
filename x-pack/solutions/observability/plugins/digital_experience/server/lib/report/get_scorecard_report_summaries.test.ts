/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors, type estypes } from '@elastic/elasticsearch';
import { CORE_WEB_VITALS } from '../../../common/core_web_vitals';
import { LOCAL_INDICES } from '../../../common/indices';
import { getSessionPickers } from '../../routes/overview/otel/session_pickers';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../create_digital_experience_traced_es_client.test_helpers';
import { toFilterOptions } from '../otel/overview_filters';
import { getScorecardReport } from './get_scorecard_report';

jest.mock('../../routes/overview/otel/session_pickers');

const DAY = 86_400_000;
const period = { start: 4 * DAY, end: 5 * DAY };
const summaries = { until: period.end, lagThresholdMs: 300_000, from: 6 * DAY, summarizedFrom: 0 };
const filters = { browser: [{ value: 'Firefox', exclude: false }] };

const vitals = (value: number, crossing: number) => ({
  hits: { total: { value: 100 } },
  aggregations: {
    ...Object.fromEntries(
      CORE_WEB_VITALS.map((vital) => [
        vital,
        {
          samples: { value: 100 },
          good: { value: 90 },
          needsImprovement: { value: 5 },
          p75: { values: [{ key: 75, value }] },
        },
      ])
    ),
    crossing: Object.fromEntries(CORE_WEB_VITALS.map((vital) => [vital, { value: crossing }])),
  },
});

const dayOf = (filter: estypes.QueryDslQueryContainer | undefined) =>
  [0, 1, 2, 3, 4].find((day) =>
    JSON.stringify(filter).includes(`"gte":"${new Date(day * DAY).toISOString()}"`)
  );

const setup = ({
  missingDay = -1,
  missingDays = [] as number[],
  kpiEdgeDay = -1,
  vitalEdgeDay = -1,
  oldestEventDay = -1,
} = {}) => {
  const { client, esClient } = createTracedEsClientMock();
  const kpiDays: number[] = [];
  client.esql.query.mockImplementation(((request: estypes.EsqlQueryRequest) => {
    if (!request.query.includes(LOCAL_INDICES.browserSessions)) {
      return Promise.resolve(esqlResponse([{ session_rate: 1, sessions: 7 }]));
    }
    const day = dayOf(request.filter) ?? -1;
    kpiDays.push(day);
    if (day === missingDay || missingDays.includes(day)) {
      return Promise.resolve(esqlResponse([{ recorded_sessions: 0 }]));
    }
    return Promise.resolve(
      esqlResponse([
        {
          recorded_sessions: 100,
          sessions: 100 + day,
          crossing_sessions: day === kpiEdgeDay ? 3 : 0,
          timed_http_requests: 2,
          request_duration_ms: 500,
        },
      ])
    );
  }) as never);
  client.search.mockImplementation((async (request: estypes.SearchRequest) => {
    if (request.size === 1) {
      return { hits: { hits: oldestEventDay < 0 ? [] : [{ sort: [oldestEventDay * DAY] }] } };
    }
    if (request.index === LOCAL_INDICES.browserSessions) {
      const day = dayOf(request.query) ?? -1;
      if (day === missingDay && day === 3) {
        return { hits: { total: { value: 0 } } };
      }
      return vitals(1000 + day, day === vitalEdgeDay ? 3 : 0);
    }
    return request.aggs?.pageUrlOptions && request.aggs.inEnvironment.aggs?.pages
      ? {
          aggregations: {
            ...(request.aggs.browserOptions && {
              browserOptions: { values: { buckets: [{ key: 'Firefox', doc_count: 5 }] } },
              environments: { buckets: [{ key: 'staging' }] },
              environmentNames: { buckets: [] },
              environmentNotDefined: { doc_count: 0 },
            }),
            pageUrlOptions: { values: { buckets: [{ key: '/cart', doc_count: 5 }] } },
          },
        }
      : {};
  }) as never);
  const run = (overrides: Partial<Parameters<typeof getScorecardReport>[0]> = {}) =>
    getScorecardReport({
      esClient,
      indices: LOCAL_INDICES,
      serviceName: 'shop',
      ...period,
      filters,
      summaries,
      ...overrides,
    });
  return { run, client, esClient, kpiDays };
};

describe('scorecard from retained session summaries', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getSessionPickers).mockResolvedValue({
      environments: ['production'],
      filters: { ...toFilterOptions(), browser: [{ key: 'Firefox', count: 100 }] },
    });
  });

  it('reuses the previous period in the baseline and reads only worst pages and page options from events', async () => {
    const { run, client, esClient, kpiDays } = setup();
    const report = await run({ includeFilterOptions: true });
    const measures = report.sections.flatMap((section) => section.measures);
    expect(measures.find(({ id }) => id === 'sessions')).toMatchObject({
      value: 104,
      previous: 103,
      baseline: 101.5,
    });
    expect(measures.find(({ id }) => id === 'requestLatency')?.value).toBe(250);
    expect(measures.find(({ id }) => id === 'lcp')).toMatchObject({
      value: 1004,
      previous: 1003,
      baseline: 1000,
      sampleCount: 100,
    });
    expect(kpiDays.sort()).toEqual([0, 1, 2, 3, 4]);
    expect(client.esql.query).toHaveBeenCalledTimes(5);
    const requests = client.search.mock.calls.map(([request]) => request);
    expect(
      requests.filter((request) => request?.index === LOCAL_INDICES.browserSessions)
    ).toHaveLength(3);
    const events = requests.filter((request) => request?.index === LOCAL_INDICES.logs);
    expect(events).toHaveLength(1);
    expect(Object.keys(events[0]?.aggs ?? {}).sort()).toEqual(['inEnvironment', 'pageUrlOptions']);
    expect(events[0]?.aggs?.inEnvironment.aggs).toHaveProperty('pages');
    expect(getSessionPickers).toHaveBeenCalledWith(
      esClient,
      expect.objectContaining({
        start: period.start,
        end: period.end - 1,
        filters,
        environmentStart: 0,
      }),
      true,
      undefined
    );
    expect(report.environments).toEqual(['production']);
    expect(report.filterOptions).toMatchObject({
      browser: [{ key: 'Firefox', count: 100 }],
      pageUrl: [{ key: '/cart', count: 5 }],
    });
  });

  it.each([
    [4, 0, 7],
    [3, 0, 7],
    [4, 3, null],
  ])(
    'uses events for comparable history (summaries since day %i, events since day %i)',
    async (firstDay, oldestEventDay, baseline) => {
      const { run, kpiDays } = setup({ oldestEventDay });
      const report = await run({ summaries: { ...summaries, summarizedFrom: firstDay * DAY } });
      expect(report.sections[0].measures[0]).toMatchObject({ value: 7, previous: 7, baseline });
      expect(kpiDays).toHaveLength(0);
    }
  );

  it.each([4, 3])('does not zero-fill history before day %i', async (firstDay) => {
    const { run, client, kpiDays } = setup();
    const report = await run({ summaries: { ...summaries, summarizedFrom: firstDay * DAY } });
    const measures = report.sections.flatMap((section) => section.measures);
    expect(measures[0]).toMatchObject({ value: 104, previous: firstDay === 4 ? null : 103 });
    expect(measures.every(({ baseline }) => baseline === null)).toBe(true);
    if (firstDay === 4) {
      expect(measures.every(({ previous, change }) => previous === null && change === null)).toBe(
        true
      );
      expect(report.coreWebVitals.previous.status).toBe('notAssessed');
    }
    expect(kpiDays.sort()).toEqual(firstDay === 4 ? [4] : [3, 4]);
    expect(client.esql.query).toHaveBeenCalledTimes(kpiDays.length);
    expect(client.search).toHaveBeenCalledTimes(kpiDays.length + 2);
    expect(report.filterOptions).toBeUndefined();
  });

  it.each([1, 3])('skips empty covered day %i in the baseline', async (missingDay) => {
    const { run } = setup({ missingDay });
    const report = await run();
    const sessions = report.sections[0].measures[0];
    expect(sessions.previous).toBe(missingDay === 3 ? null : 103);
    expect(sessions.baseline).toBeCloseTo((406 - (100 + missingDay)) / 3);
    expect(report.sections[1].measures[0].baseline).toBe(1000);
  });

  it('keeps the summaries when the current period had no sessions after earlier traffic', async () => {
    const { run, client } = setup({ missingDays: [4] });
    const report = await run();
    const [sessions] = report.sections[0].measures;
    // 0 from the summaries, not the events' 7: the drop is what the report is for.
    expect(sessions).toMatchObject({ value: 0, previous: 103 });
    expect(sessions.baseline).toBeCloseTo((100 + 101 + 102 + 103) / 4);
    const queries = client.esql.query.mock.calls.map(([request]) => request.query);
    expect(queries.every((query) => query.includes(LOCAL_INDICES.browserSessions))).toBe(true);
  });

  it('reads the events when no period had any session', async () => {
    const { run } = setup({ missingDays: [0, 1, 2, 3, 4] });
    const report = await run();
    expect(report.sections[0].measures[0].value).toBe(7);
  });

  it.each([{ kpiEdgeDay: 3 }, { vitalEdgeDay: 3 }])(
    'keeps current summaries and drops unusable history: %j',
    async (options) => {
      const { run, client } = setup(options);
      const report = await run();
      const measures = report.sections.flatMap((section) => section.measures);
      expect(measures[0].value).toBe(104);
      expect(
        measures.every(({ previous, baseline }) => previous === null && baseline === null)
      ).toBe(true);
      expect(client.esql.query).toHaveBeenCalledTimes(5);
    }
  );

  it.each([{ kpiEdgeDay: 2 }, { vitalEdgeDay: 0 }])(
    'keeps the previous period without a partial baseline: %j',
    async (options) => {
      const { run } = setup(options);
      const report = await run();
      expect(report.sections[0].measures[0]).toMatchObject({ value: 104, previous: 103 });
      expect(report.sections[1].measures[0]).toMatchObject({ value: 1004, previous: 1003 });
      for (const section of report.sections) {
        expect(section.measures.every(({ baseline }) => baseline === null)).toBe(true);
      }
    }
  );

  it('falls back to event pickers without discarding valid summary metrics', async () => {
    const { run } = setup();
    jest.mocked(getSessionPickers).mockResolvedValueOnce(undefined);
    const report = await run({ includeFilterOptions: true });
    expect(report.sections[0].measures[0].value).toBe(104);
    expect(report.environments).toEqual(['staging']);
    expect(report.filterOptions).toEqual({
      ...toFilterOptions(),
      browser: [{ key: 'Firefox', count: 5 }],
      pageUrl: [{ key: '/cart', count: 5 }],
    });
  });

  it.each([
    { filters: { pageUrl: [{ value: '/cart', exclude: false }] } },
    { kuery: { match_all: {} } },
    { summaries: { ...summaries, until: 4 * DAY } },
    { summaries: { ...summaries, summarizedFrom: null } },
  ])('stays on events for unsupported searches: %j', async (overrides) => {
    const { run, kpiDays } = setup();
    const report = await run(overrides);
    expect(report.sections[0].measures[0].value).toBe(7);
    expect(kpiDays).toEqual([]);
    expect(getSessionPickers).not.toHaveBeenCalled();
  });

  it.each([{ kpiEdgeDay: 4 }, { vitalEdgeDay: 4 }])(
    'falls back to events for the whole report if current summaries fail: %j',
    async (options) => {
      const { run } = setup(options);
      const report = await run();
      expect(report.sections[0].measures[0]).toMatchObject({ value: 7, previous: 7, baseline: 7 });
      expect(report.sections[1].measures[0].value).toBeNull();
    }
  );

  it('falls back to events when summary reads are forbidden', async () => {
    const { run, client } = setup();
    client.search.mockRejectedValueOnce(
      new errors.ResponseError({
        statusCode: 403,
        body: { error: { type: 'security_exception', reason: 'unauthorized' } },
        headers: {},
        meta: {} as never,
        warnings: [],
      })
    );
    const report = await run();
    expect(report.sections[0].measures[0].value).toBe(7);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import { MOBILE_SESSIONS_READ_PATTERN } from '../../../common/sessions';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getMobileKpis } from './get_mobile_kpis';
import { LOCAL_INDICES } from '../../../common/indices';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-09T12:00:00Z');

const filtersOf = (query: estypes.QueryDslQueryContainer | undefined) =>
  [query && 'bool' in query ? (query.bool?.filter ?? []) : []].flat();

const kpisOf = async (
  days: number,
  responses: Array<ReturnType<typeof esqlResponse>> = [],
  filters: MobilePanelFilters = { serviceName: 'shop-mobile' },
  environment?: string,
  summariesFrom: number | null = NOW - 30 * DAY,
  scoredFrom: number | null = summariesFrom
) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockResolvedValue(esqlResponse([]));
  responses.forEach((response) => client.esql.query.mockResolvedValueOnce(response));
  const kpis = await getMobileKpis({
    esClient,
    indices: LOCAL_INDICES,
    filters,
    start: NOW - days * DAY,
    end: NOW,
    environment,
    summariesFrom,
    scoredFrom,
  });
  return { kpis, requests: client.esql.query.mock.calls.map(([request]) => request) };
};

describe('getMobileKpis', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('has no data, and no values, without sessions', async () => {
    const { kpis } = await kpisOf(1, [esqlResponse([{ docs: 0, sessions: 0, users: 0 }])]);

    expect(kpis.hasData).toBe(false);
    expect(kpis.crashRate).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.crashFreeSessions).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.crashFreeUsers).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.experienceScore).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.errorRate.value).toBeNull();
    expect(kpis.failedHttpRequests).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.requestLatency).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.coldStart).toEqual({
      value: null,
      previous: null,
      delta: null,
      count: 0,
      previousCount: 0,
    });
  });

  it('scores 1,000 sessions with 80 frustrated and 100 tolerating as (820 + 50) / 1,000', async () => {
    const { kpis } = await kpisOf(1, [
      esqlResponse([
        {
          docs: 1000,
          sessions: 1000,
          users: 500,
          exceptions: 0,
          frustrated_sessions: 80,
          tolerating_sessions: 100,
        },
      ]),
    ]);

    expect(kpis.experienceScore.value).toBeCloseTo(0.87);
    expect(kpis.experienceCounts).toEqual({ good: 820, tolerating: 100, frustrated: 80 });
  });

  it('gives no score for a range starting before the summaries cover it', async () => {
    const { kpis } = await kpisOf(
      10,
      [esqlResponse([{ docs: 10, sessions: 10, users: 5, frustrated_sessions: 1 }])],
      { serviceName: 'shop-mobile' },
      undefined,
      NOW - 5 * DAY
    );

    expect(kpis.experienceScore.value).toBeNull();
    // No partial counts under a score that shows none.
    expect(kpis.experienceCounts).toEqual({ good: 0, tolerating: 0, frustrated: 0 });
    expect(kpis.sessions.value).toBe(10);
  });

  it('scores the current period without a comparison, as with remote clusters or a lagging checkpoint', async () => {
    const { kpis } = await kpisOf(
      1,
      [esqlResponse([{ docs: 10, sessions: 10, users: 5, frustrated_sessions: 1 }])],
      { serviceName: 'shop-mobile' },
      undefined,
      null,
      NOW - 30 * DAY
    );

    expect(kpis.experienceScore).toEqual({ value: 0.9, previous: null, delta: null });
  });

  it('gives no score when where the summaries start is unknown', async () => {
    const { kpis } = await kpisOf(
      1,
      [esqlResponse([{ docs: 10, sessions: 10, users: 5, frustrated_sessions: 1 }])],
      { serviceName: 'shop-mobile' },
      undefined,
      null,
      null
    );

    expect(kpis.experienceScore.value).toBeNull();
    // No partial counts under a score that shows none.
    expect(kpis.experienceCounts).toEqual({ good: 0, tolerating: 0, frustrated: 0 });
    expect(kpis.sessions.value).toBe(10);
  });

  it('reads the session summaries in every query', async () => {
    const { requests } = await kpisOf(1);

    expect(requests).toHaveLength(4);
    requests.forEach(({ query }) => {
      expect(query).toMatch(
        new RegExp(`^SET unmapped_fields = "nullify"; FROM ${MOBILE_SESSIONS_READ_PATTERN}\\b`)
      );
    });
  });

  it('compares the last 24 hours with the 24 hours before, and lists the platforms and environments', async () => {
    const { kpis, requests } = await kpisOf(
      1,
      [
        esqlResponse([
          {
            docs: 4,
            sessions: 4,
            users: 2,
            exceptions: 2,
            crashed_sessions: 1,
            frustrated_sessions: 2,
            crashed_users: 1,
            cold_start: 2000,
            cold_starts: 3,
            warm_start: 400,
            warm_starts: 2,
            failed_http_requests: 0.25,
            request_latency: 300,
          },
        ]),
        // No warm start in the previous period: ES|QL drops the columns that are null in every row
        esqlResponse([
          {
            docs: 2,
            sessions: 2,
            users: 2,
            exceptions: 0,
            cold_start: 1500,
            cold_starts: 2,
            failed_http_requests: 0.1,
            request_latency: 200,
          },
        ]),
        esqlResponse([{ platforms: ['ios', 'android'], frameworks: 'react-native' }]),
        esqlResponse([{ docs: 4, 'service.environment': 'production' }]),
      ],
      { serviceName: 'shop-mobile', filters: { os: [{ value: 'iOS', exclude: false }] } },
      'production'
    );

    expect(kpis).toEqual({
      hasData: true,
      sessions: { value: 4, previous: 2, delta: 2 },
      users: { value: 2, previous: 2, delta: 0 },
      crashRate: { value: 0.25, previous: 0, delta: 0.25 },
      crashFreeSessions: { value: 0.75, previous: 1, delta: -0.25 },
      crashFreeUsers: { value: 0.5, previous: 1, delta: -0.5 },
      experienceScore: { value: 0.5, previous: 1, delta: -0.5 },
      experienceCounts: { good: 2, tolerating: 0, frustrated: 2 },
      errorRate: { value: 0.5, previous: 0, delta: 0.5 },
      failedHttpRequests: { value: 0.25, previous: 0.1, delta: 0.15 },
      requestLatency: { value: 300, previous: 200, delta: 100 },
      coldStart: { value: 2000, previous: 1500, delta: 500, count: 3, previousCount: 2 },
      warmStart: { value: 400, previous: null, delta: null, count: 2, previousCount: 0 },
      platforms: ['android', 'ios'],
      framework: 'react-native',
      environments: ['production'],
    });
    const [current, previous, platforms, environments] = requests;
    expect(filtersOf(current.filter)).toEqual(
      expect.arrayContaining([
        { term: { 'service.name': 'shop-mobile' } },
        { terms: { 'os.name': ['iOS'] } },
        { range: { start_time: { lte: new Date(NOW).toISOString() } } },
        { range: { end_time: { gte: new Date(NOW - DAY).toISOString() } } },
      ])
    );
    expect(JSON.stringify(previous.filter)).toContain(new Date(NOW - 2 * DAY).toISOString());
    expect(JSON.stringify(previous.filter)).toContain(new Date(NOW - DAY).toISOString());
    // The platforms and environments are the application's, whatever the filters.
    [platforms, environments].forEach(({ filter }) => {
      expect(JSON.stringify(filter)).not.toContain('iOS');
      expect(JSON.stringify(filter)).not.toContain('production');
    });
    // The page builds its Discover query from its URL, so the response has none.
    expect(kpis).not.toHaveProperty('esql');
  });

  it('filters both periods by the included and excluded values of the session', async () => {
    const { requests } = await kpisOf(1, [], {
      serviceName: 'shop-mobile',
      filters: {
        release: [{ value: '1.2.3', exclude: false }],
        network: [{ value: 'cell', exclude: true }],
      },
    });

    const [current, previous] = requests;
    [current, previous].forEach(({ filter }) => {
      expect(filtersOf(filter)).toEqual(
        expect.arrayContaining([
          { terms: { 'app.version': ['1.2.3'] } },
          { bool: { must_not: [{ terms: { 'network.connection_type': ['cell'] } }] } },
        ])
      );
    });
  });

  it('has no comparison for 20 days, whose previous period starts before the retention', async () => {
    const { kpis, requests } = await kpisOf(20, [
      esqlResponse([
        {
          docs: 4,
          sessions: 4,
          users: 2,
          exceptions: 0,
          crashed_sessions: 1,
          crashed_users: 1,
          cold_start: 2000,
          cold_starts: 3,
        },
      ]),
    ]);

    expect(requests).toHaveLength(3);
    expect(kpis.sessions).toEqual({ value: 4, previous: null, delta: null });
    expect(kpis.crashRate).toEqual({ value: 0.25, previous: null, delta: null });
    expect(kpis.coldStart).toEqual({
      value: 2000,
      previous: null,
      delta: null,
      count: 3,
      previousCount: 0,
    });
  });

  it('has no comparison for 7 days when the summaries hold only 8, rather than a zero baseline', async () => {
    const { kpis, requests } = await kpisOf(
      7,
      [esqlResponse([{ docs: 4, sessions: 4, users: 2 }])],
      undefined,
      undefined,
      NOW - 8 * DAY
    );

    expect(requests).toHaveLength(3);
    expect(kpis.sessions).toEqual({ value: 4, previous: null, delta: null });
    expect(kpis.users).toEqual({ value: 2, previous: null, delta: null });
  });

  it('still reads the summaries for 60 days, with no comparison', async () => {
    const { kpis, requests } = await kpisOf(60, [
      esqlResponse([{ docs: 9, sessions: 9, users: 3, exceptions: 0 }]),
    ]);

    expect(requests).toHaveLength(3);
    requests.forEach(({ query }) => expect(query).toContain(MOBILE_SESSIONS_READ_PATTERN));
    expect(kpis.sessions).toEqual({ value: 9, previous: null, delta: null });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { MOBILE_SESSIONS_READ_PATTERN } from '../../../../common/sessions';
import { mobileSummariesScopeQuery } from '../../../lib/mobile/summary_queries';
import { MOBILE_FRUSTRATED_CONDITION } from '../../../lib/helpers/experience_rating';
import { getMobileApplications } from './get_mobile_applications';
import {
  applicationsQuery,
  environmentsQuery,
  latestReleasesQuery,
  previousApplicationsCrashQuery,
} from './queries';
import { toApplication } from './to_application';
import type { MobileApplicationRow } from './to_application';
import { LOCAL_INDICES } from '../../../../common/indices';

const SUMMARIES = `SET unmapped_fields = "nullify"; FROM ${MOBILE_SESSIONS_READ_PATTERN}`;

describe('applicationsQuery', () => {
  const { query } = applicationsQuery(LOCAL_INDICES).toRequest();

  it('reads the session summaries, not the raw events', () => {
    expect(query.startsWith(SUMMARIES)).toBe(true);
    expect(query).not.toContain('otel');
  });

  it('has a row per application, with the platforms and environments it reported on', () => {
    expect(query).toContain('sessions = COUNT(*)');
    expect(query).toContain('users = COUNT_DISTINCT(app.installation_id)');
    expect(query).toContain('exceptions = SUM(exception_count)');
    expect(query).toContain('crashed_sessions = COUNT(*) WHERE native_crash_count > 0');
    expect(query).toContain(
      'tolerating_sessions = COUNT(*) WHERE (exception_count > native_crash_count'
    );
    // The printer drops the conditions' redundant outer parentheses.
    const frustrated = 'native_crash_count > 0 OR perceived_anr_count > 0 OR hang_count > 0';
    expect(MOBILE_FRUSTRATED_CONDITION).toContain(frustrated);
    expect(query).toContain(`frustrated_sessions = COUNT(*) WHERE ${frustrated}`);
    expect(query).toContain('last_seen = MAX(end_time)');
    expect(query).toContain('platforms = VALUES(platform)');
    expect(query).toContain('environments = VALUES(environment)');
    expect(query).toMatch(/BY service\.name \| SORT/);
  });

  it('leaves out summaries without a service name, which name no application', () => {
    expect(query).toContain('WHERE service.name IS NOT NULL');
  });
});

describe('latestReleasesQuery', () => {
  const { query } = latestReleasesQuery(LOCAL_INDICES).toRequest();

  it('picks one release per application from the summaries, up to the applications cap', () => {
    expect(query.startsWith(SUMMARIES)).toBe(true);
    expect(query).toMatch(/\| STATS numeric_release = [^|]+ BY `service.name`/);
    expect(query).toMatch(/\| KEEP `service\.name`, latest_release \| LIMIT 1000$/);
  });

  it('dates each release at the start of its first session', () => {
    expect(query).toContain('first_seen = MIN(start_time)');
  });

  it('names no application, which the filter narrows to, so the query text never changes', () => {
    expect(query).not.toContain('`service.name` IN');
  });
});

describe('environmentsQuery and previousApplicationsCrashQuery', () => {
  it('read the session summaries', () => {
    expect(environmentsQuery(LOCAL_INDICES).toRequest().query.startsWith(SUMMARIES)).toBe(true);
    const { query } = previousApplicationsCrashQuery(LOCAL_INDICES).toRequest();
    expect(query.startsWith(SUMMARIES)).toBe(true);
    expect(query).toContain('crashed_sessions = COUNT(*) WHERE native_crash_count > 0');
    expect(query).toContain(
      'tolerating_sessions = COUNT(*) WHERE (exception_count > native_crash_count'
    );
  });
});

describe('toApplication', () => {
  const row: MobileApplicationRow = {
    'service.name': 'shop-mobile',
    sessions: 10,
    users: 4,
    exceptions: 5,
    crashed_sessions: 1,
    frustrated_sessions: 1,
    tolerating_sessions: 2,
    platforms: ['ios', 'android'],
    last_seen: '2021-01-18T12:00:00.000Z',
  };

  it('maps the row metrics and compares against the previous period', () => {
    expect(toApplication(row, '2.0.0', 0.8, 0.9)).toEqual({
      serviceName: 'shop-mobile',
      source: 'otel',
      applicationType: 'mobile',
      platforms: ['android', 'ios'],
      framework: null,
      environments: [],
      latestRelease: '2.0.0',
      sessions: { count: 10 },
      users: { count: 4 },
      crashFreeSessions: { value: 0.9, previous: 0.8, delta: expect.closeTo(0.1) },
      experienceScore: { value: 0.8, previous: 0.9, delta: expect.closeTo(-0.1) },
      experienceCounts: { good: 7, tolerating: 2, frustrated: 1 },
      errorRate: 0.5,
      lastSeen: '2021-01-18T12:00:00.000Z',
    });
  });

  it('scores 1,000 sessions with 80 frustrated and 100 tolerating as (820 + 50) / 1,000', () => {
    const application = toApplication(
      { ...row, sessions: 1000, frustrated_sessions: 80, tolerating_sessions: 100 },
      null
    );

    expect(application.experienceScore.value).toBeCloseTo(0.87);
  });

  it('has no Session Apdex, nor counts, for a range it cannot score', () => {
    const application = toApplication(row, null, null, 0.9, false);

    expect(application.experienceScore).toEqual({ value: null, previous: 0.9, delta: null });
    expect(application.experienceCounts).toEqual({ good: 0, tolerating: 0, frustrated: 0 });
  });

  it('has no Session Apdex without sessions', () => {
    expect(
      toApplication({ ...row, sessions: 0, frustrated_sessions: 0, tolerating_sessions: 0 }, null)
        .experienceScore.value
    ).toBeNull();
  });

  it('has no latest release longer than the KPI route accepts, so its link never fails', () => {
    expect(toApplication(row, 'x'.repeat(1025)).latestRelease).toBeNull();
  });

  it('reads the framework, null for a native app', () => {
    expect(toApplication({ ...row, frameworks: 'react-native' }, null).framework).toBe(
      'react-native'
    );
    expect(toApplication({ ...row, frameworks: null }, null).framework).toBeNull();
  });

  it('reads a single platform, which VALUES returns as a value, not a list', () => {
    expect(toApplication({ ...row, platforms: 'android' }, null).platforms).toEqual(['android']);
    expect(toApplication({ ...row, platforms: null }, null).platforms).toEqual([]);
  });

  it('has no error rate without sessions, and not enough data for crash-free sessions', () => {
    const application = toApplication({ ...row, sessions: 0, exceptions: 0 }, null);

    expect(application.errorRate).toBeNull();
    expect(application.crashFreeSessions.value).toBeNull();
  });

  it('lists the environments once each, up to 10', () => {
    expect(
      toApplication({ ...row, environments: ['production', 'staging', 'production'] }, null)
        .environments
    ).toEqual(['production', 'staging']);
    expect(
      toApplication(
        { ...row, environments: Array.from({ length: 12 }, (_, index) => `env-${index}`) },
        null
      ).environments
    ).toHaveLength(10);
  });
});

describe('getMobileApplications', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const end = Math.floor(Date.now() / 1000) * 1000;
  const range = {
    start: end - 3 * DAY_MS,
    end,
    summariesFrom: end - 30 * DAY_MS,
    scoredFrom: end - 30 * DAY_MS,
  };

  it('has no applications, without a release query, when there is no mobile data', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));

    const result = await getMobileApplications({ esClient, indices: LOCAL_INDICES, ...range });

    expect(result).toEqual({ applications: [], environments: [] });
    expect(client.esql.query).toHaveBeenCalledTimes(2);
  });

  it('fails on a query error, so the source is reported unavailable', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockRejectedValue(new Error('security_exception'));

    await expect(
      getMobileApplications({ esClient, indices: LOCAL_INDICES, ...range })
    ).rejects.toThrow('security_exception');
  });

  it('merges the application, environment, latest release and previous crash-free queries', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          {
            'service.name': 'trailmap-android',
            sessions: 4,
            users: 2,
            exceptions: 1,
            crashed_sessions: 1,
            platforms: 'android',
            last_seen: '2021-01-18T12:00:00.000Z',
          },
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([
          { docs: 5, 'service.environment': 'production' },
          { docs: 4, 'service.environment': null },
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([{ 'service.name': 'trailmap-android', latest_release: '1.0.0' }])
      )
      .mockResolvedValueOnce(
        esqlResponse([{ 'service.name': 'trailmap-android', sessions: 2, crashed_sessions: 0 }])
      );

    const result = await getMobileApplications({ esClient, indices: LOCAL_INDICES, ...range });

    expect(result.environments).toEqual(['production', 'ENVIRONMENT_NOT_DEFINED']);
    expect(result.applications).toEqual([
      expect.objectContaining({
        serviceName: 'trailmap-android',
        latestRelease: '1.0.0',
        platforms: ['android'],
        crashFreeSessions: { value: 0.75, previous: 1, delta: -0.25 },
        errorRate: 0.25,
      }),
    ]);
    // The latest release is of the listed applications, over the last 24 hours of the range, the
    // names in the Query DSL filter rather than in the query text.
    const [[request]] = client.esql.query.mock.calls.slice(2);
    const lastDayStart = range.end - DAY_MS;
    expect(request.query).not.toContain('trailmap-android');
    expect(request.query.startsWith(SUMMARIES)).toBe(true);
    expect(request.filter).toEqual({
      bool: {
        filter: [
          mobileSummariesScopeQuery({ start: lastDayStart, end: range.end, overlap: true }),
          { terms: { 'service.name': ['trailmap-android'] } },
        ],
      },
    });
    // The previous crash-free share is of the period of equal length before the range.
    const [, [previousRequest]] = client.esql.query.mock.calls.slice(2);
    expect(previousRequest.query.startsWith(SUMMARIES)).toBe(true);
    expect(previousRequest.filter).toEqual({
      bool: {
        filter: [
          mobileSummariesScopeQuery({
            start: range.start - (range.end - range.start),
            end: range.start,
            overlap: true,
          }),
          { terms: { 'service.name': ['trailmap-android'] } },
        ],
      },
    });
  });

  it('has no previous crash-free share when the summaries start after the previous period does, without querying it', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          {
            'service.name': 'trailmap-android',
            sessions: 4,
            users: 2,
            exceptions: 1,
            crashed_sessions: 1,
            platforms: 'android',
            last_seen: '2021-01-18T12:00:00.000Z',
          },
        ])
      )
      .mockResolvedValue(esqlResponse([]));

    const result = await getMobileApplications({
      esClient,
      indices: LOCAL_INDICES,
      start: Date.parse('2021-01-18T00:00:00.000Z'),
      end: Date.parse('2021-01-19T00:00:00.000Z'),
      // The previous period starts on January 17, before the summaries do.
      summariesFrom: Date.parse('2021-01-17T12:00:00.000Z'),
      scoredFrom: Date.parse('2021-01-17T12:00:00.000Z'),
    });

    expect(client.esql.query).toHaveBeenCalledTimes(3);
    expect(result.applications[0]).toEqual(
      expect.objectContaining({ crashFreeSessions: { value: 0.75, previous: null, delta: null } })
    );
  });

  it('sends the release query the same text whatever the applications, the names in its filter', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const applicationRow = (serviceName: string) => ({
      'service.name': serviceName,
      sessions: 1,
      users: 1,
      exceptions: 0,
      platforms: 'android',
      last_seen: '2021-01-18T12:00:00.000Z',
    });
    const releaseQueryFor = async (serviceNames: string[]) => {
      client.esql.query.mockReset();
      client.esql.query
        .mockResolvedValueOnce(esqlResponse(serviceNames.map(applicationRow)))
        .mockResolvedValueOnce(esqlResponse([]))
        .mockResolvedValueOnce(esqlResponse([]))
        .mockResolvedValueOnce(esqlResponse([]));
      await getMobileApplications({ esClient, indices: LOCAL_INDICES, ...range });
      const [[request]] = client.esql.query.mock.calls.slice(2);
      return request;
    };

    const one = await releaseQueryFor(['shop-mobile']);
    const many = await releaseQueryFor(['shop-mobile', 'a"b', 'x'.repeat(1024)]);

    expect(many.query).toBe(one.query);
    expect(many.filter).toEqual({
      bool: {
        filter: [
          expect.anything(),
          { terms: { 'service.name': ['shop-mobile', 'a"b', 'x'.repeat(1024)] } },
        ],
      },
    });
  });
});

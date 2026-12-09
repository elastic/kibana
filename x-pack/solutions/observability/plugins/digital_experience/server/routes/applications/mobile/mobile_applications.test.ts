/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { mobileTimeFilter } from '../../../lib/esql';
import { getMobileApplications } from './get_mobile_applications';
import { applicationsQuery, latestReleasesQuery } from './queries';
import { toApplication } from './to_application';
import type { MobileApplicationRow } from './to_application';

describe('applicationsQuery', () => {
  const { query } = applicationsQuery(
    {
      start: Date.parse('2021-01-18T00:00:00.000Z'),
      end: Date.parse('2021-01-19T00:00:00.000Z'),
    },
    LOCAL_INDICES
  ).toRequest();

  it('reads unmapped fields as null, so a field no app sent counts 0 instead of failing', () => {
    expect(query).toMatch(/^SET unmapped_fields = "nullify";/);
    expect(query).toContain('exceptions = COUNT(`attributes.exception.type`)');
  });

  it('has a row per application, with the platforms and environments it reported on', () => {
    expect(query).toContain('platforms = VALUES(platform)');
    expect(query).toContain('environments = VALUES(`service.environment`)');
    expect(query).toContain(
      'environment_names = VALUES(`resource.attributes.deployment.environment.name`)'
    );
    expect(query).toMatch(/BY `service.name` \| SORT/);
  });

  it('leaves out documents without a service name, which name no application', () => {
    expect(query).toContain('WHERE `service.name` IS NOT NULL');
  });
});

describe('latestReleasesQuery', () => {
  const range = {
    start: Date.parse('2021-01-18T00:00:00.000Z'),
    end: Date.parse('2021-01-19T00:00:00.000Z'),
  };

  it('picks one release per application, any platform, up to the applications cap', () => {
    const { query } = latestReleasesQuery(range, LOCAL_INDICES).toRequest();

    expect(query).toMatch(/\| STATS numeric_release = [^|]+ BY `service.name`/);
    expect(query).toMatch(/\| KEEP `service\.name`, latest_release \| LIMIT 1000$/);
  });

  it('counts a delayed iOS crash for the release in its report, when it crashed', () => {
    const { query, params } = latestReleasesQuery(range, LOCAL_INDICES).toRequest();

    expect(query.indexOf('LIKE "Incident Identifier:*"')).toBeLessThan(
      query.indexOf('numeric_release')
    );
    expect(params).toEqual([
      { range_start: '2021-01-18T00:00:00.000Z' },
      { range_end: '2021-01-19T00:00:00.000Z' },
    ]);
  });

  it('counts an iOS report without a release on no release, as its resource is the next launch', () => {
    const { query } = latestReleasesQuery(range, LOCAL_INDICES).toRequest();

    expect(query).toContain(
      '| EVAL `service.version` = CASE(crash_release IS NULL, TO_STRING(`service.version`), CASE(crash_release != "", crash_release, NULL))'
    );
  });

  it('names no application, which the filter narrows to, so the query text never changes', () => {
    const { query } = latestReleasesQuery(range, LOCAL_INDICES).toRequest();

    expect(query).not.toContain('`service.name` IN');
  });
});

describe('toApplication', () => {
  const row: MobileApplicationRow = {
    'service.name': 'shop-mobile',
    sessions: 10,
    users: 4,
    exceptions: 5,
    crashed_sessions: 1,
    platforms: ['ios', 'android'],
    last_seen: '2021-01-18T12:00:00.000Z',
  };

  it('maps the row metrics and compares crash-free sessions against the previous period', () => {
    expect(toApplication(row, '2.0.0', 0.8)).toEqual({
      serviceName: 'shop-mobile',
      source: 'otel',
      applicationType: 'mobile',
      platforms: ['android', 'ios'],
      environments: [],
      latestRelease: '2.0.0',
      sessions: { count: 10 },
      users: { count: 4 },
      crashFreeSessions: { value: 0.9, previous: 0.8, delta: expect.closeTo(0.1) },
      errorRate: 0.5,
      lastSeen: '2021-01-18T12:00:00.000Z',
    });
  });

  it('has no latest release longer than the KPI route accepts, so its link never fails', () => {
    expect(toApplication(row, 'x'.repeat(1025)).latestRelease).toBeNull();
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

  it('lists the environments of both fields, once each, up to 10', () => {
    expect(
      toApplication(
        { ...row, environments: ['production', 'staging'], environment_names: 'production' },
        null
      ).environments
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
  const range = {
    start: Date.parse('2021-01-18T00:00:00.000Z'),
    end: Date.parse('2021-01-19T00:00:00.000Z'),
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
    // The latest release is of the listed applications, over the last 24 hours of the range and
    // the crashes sent after it, the names in the Query DSL filter rather than in the query text.
    const [[request]] = client.esql.query.mock.calls.slice(2);
    const lastDayStart = range.end - 24 * 60 * 60 * 1000;
    expect(request.query).not.toContain('trailmap-android');
    expect(request.filter).toEqual({
      bool: {
        filter: [
          mobileTimeFilter(lastDayStart, range.end, undefined),
          { terms: { 'service.name': ['trailmap-android'] } },
        ],
      },
    });
    expect(request.params).toEqual([
      { range_start: new Date(lastDayStart).toISOString() },
      { range_end: new Date(range.end).toISOString() },
    ]);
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

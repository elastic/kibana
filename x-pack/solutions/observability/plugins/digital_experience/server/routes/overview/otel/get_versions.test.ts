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
import { getVersionComparison, getVersionTrends, getVersions } from './get_versions';
import { MAX_VERSIONS } from './versions_query';

const DAY = 24 * 60 * 60 * 1000;
const START = 40 * DAY;
const END = 41 * DAY;

type Rows = Record<string, unknown>[];

interface VersionRows {
  firstSeen?: Rows;
  counts?: Rows;
  vitals?: Rows;
  newErrorGroups?: Rows;
}

interface EsqlRequest {
  query: string;
}

const isoOf = (time: number) => new Date(time).toISOString();

/** Answers each query the route runs with its own rows, whatever order they run in. */
const mockVersionRows = (
  client: ReturnType<typeof createTracedEsClientMock>['client'],
  rows: VersionRows | ((request: EsqlRequest) => VersionRows)
) => {
  // The environments of the application, for the picker of the dashboard
  client.search.mockResolvedValue({
    aggregations: {
      environments: { buckets: [{ key: 'production', doc_count: 3 }] },
      environmentNames: { buckets: [{ key: 'staging', doc_count: 1 }] },
      environmentNotDefined: { doc_count: 0 },
    },
  } as never);
  client.esql.query.mockImplementation(((request: EsqlRequest) => {
    const answers = typeof rows === 'function' ? rows(request) : rows;
    const { query } = request;
    if (query.includes('earlier = COUNT')) {
      return Promise.resolve(esqlResponse(answers.newErrorGroups ?? []));
    }
    if (query.includes('PERCENTILE(vital_value')) {
      return Promise.resolve(esqlResponse(answers.vitals ?? []));
    }
    if (query.includes('page_loads = COUNT')) {
      return Promise.resolve(esqlResponse(answers.counts ?? []));
    }
    return Promise.resolve(esqlResponse(answers.firstSeen ?? []));
  }) as never);
};

const queriesOf = (client: ReturnType<typeof createTracedEsClientMock>['client']) =>
  client.esql.query.mock.calls.map(([request]) => request as EsqlRequest & { filter: unknown });

const search = (esClient: ReturnType<typeof createTracedEsClientMock>['esClient']) => ({
  esClient,
  indices: LOCAL_INDICES,
  serviceName: 'storefront-web',
  start: START,
  end: END,
});

const COUNTS = (version: string, overrides: Record<string, unknown> = {}) => ({
  app_version: version,
  session_rate: 1,
  page_loads: 200,
  js_errors: 10,
  http_requests: 1000,
  failed_http_requests: 20,
  sessions: 100,
  last_seen: isoOf(END - 1000),
  ...overrides,
});

describe('getVersions', () => {
  it('lists each version with its counts, vitals and first and last sighting, newest first', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, {
      firstSeen: [
        { app_version: '10.0.0', first_seen: isoOf(START + DAY / 2) },
        { app_version: '9.0.0', first_seen: isoOf(START - 5 * DAY) },
      ],
      counts: [COUNTS('9.0.0'), COUNTS('10.0.0', { sessions: 20, js_errors: 40 })],
      vitals: [
        { app_version: '9.0.0', lcp: 2400, inp: 180, cls: 0.05 },
        { app_version: '10.0.0', lcp: 3100, inp: 220 },
      ],
    });

    const { versions, totalVersions, environments, serviceName } = await getVersions(
      search(esClient),
      { includeEnvironments: true }
    );

    expect(totalVersions).toBe(2);
    expect(serviceName).toBe('storefront-web');
    expect(environments).toEqual(['production', 'staging']);
    // By first seen, not by name: 10.0.0 is the newer one, and a text sort would put it first anyway
    expect(versions.map(({ version }) => version)).toEqual(['10.0.0', '9.0.0']);
    expect(versions[0]).toEqual({
      version: '10.0.0',
      firstSeen: START + DAY / 2,
      lastSeen: END - 1000,
      isBaseline: false,
      sessions: 20,
      recordedSessions: 20,
      pageLoads: 200,
      lcp: 3100,
      inp: 220,
      cls: null,
      jsErrors: 40,
      httpRequests: 1000,
      failedHttpRequests: 20,
    });
    expect(versions[1]).toMatchObject({ version: '9.0.0', firstSeen: START - 5 * DAY, cls: 0.05 });
  });

  it('leaves the environments search to the versions page, which has a picker for them', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, {});

    const response = await getVersions(search(esClient));

    expect(response.environments).toBeUndefined();
    expect(client.search).not.toHaveBeenCalled();
  });

  it('marks the versions that were already running when the data starts', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, {
      firstSeen: [
        { app_version: '2.0.0', first_seen: isoOf(START - 5 * DAY) },
        { app_version: '1.0.0', first_seen: isoOf(START - 30 * DAY + 60 * 1000) },
      ],
      counts: [COUNTS('1.0.0'), COUNTS('2.0.0')],
    });

    const { versions } = await getVersions(search(esClient));

    expect(versions.map(({ version, isBaseline }) => [version, isBaseline])).toEqual([
      ['2.0.0', false],
      ['1.0.0', true],
    ]);
  });

  it('puts a version first seen before the time range after the newer ones whatever its name', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, {
      firstSeen: [
        { app_version: '1.9.0', first_seen: isoOf(START + DAY / 2) },
        { app_version: '2.0.0', first_seen: isoOf(START - DAY) },
      ],
      counts: [COUNTS('2.0.0'), COUNTS('1.9.0')],
    });

    const { versions } = await getVersions(search(esClient));

    // 1.9.0 rolled out after 2.0.0, e.g. a rollback
    expect(versions.map(({ version }) => version)).toEqual(['1.9.0', '2.0.0']);
  });

  it('lists a version that a full first-seen list leaves out as the oldest, not the newest', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const listed = Array.from({ length: MAX_VERSIONS }, (_, index) => ({
      app_version: `1.${index}.0`,
      first_seen: isoOf(START - 20 * DAY + index * 1000),
    }));
    mockVersionRows(client, {
      firstSeen: listed,
      counts: [COUNTS('old-and-active'), COUNTS('1.199.0')],
    });

    const { versions } = await getVersions(search(esClient));

    expect(versions.map(({ version }) => version)).toEqual(['1.199.0', 'old-and-active']);
    expect(versions[1].firstSeen).toBe(START - 20 * DAY - 1);
  });

  it('scales the counts up by the sessions’ sampling rates but not the percentiles', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, {
      firstSeen: [{ app_version: '1.0.0', first_seen: isoOf(START) }],
      counts: [
        COUNTS('1.0.0', { session_rate: 0.5, sessions: 10, page_loads: 30 }),
        COUNTS('1.0.0', { session_rate: 1, sessions: 5, page_loads: 5 }),
      ],
      vitals: [{ app_version: '1.0.0', lcp: 2000 }],
    });

    const [row] = (await getVersions(search(esClient))).versions;

    // 10 / 0.5 + 5 and 30 / 0.5 + 5, from 10 + 5 recorded sessions
    expect(row).toMatchObject({ sessions: 25, recordedSessions: 15, pageLoads: 65, lcp: 2000 });
  });

  it('orders versions that were already running when the lookback began by their names', async () => {
    const { client, esClient } = createTracedEsClientMock();
    // The window cut both, and 1.10.0 logged first in it though 1.9.0 is the older release
    mockVersionRows(client, {
      firstSeen: [
        { app_version: '1.10.0', first_seen: isoOf(START - 30 * DAY + 1 * 60 * 1000) },
        { app_version: '1.9.0', first_seen: isoOf(START - 30 * DAY + 5 * 60 * 1000) },
        { app_version: '2.0.0', first_seen: isoOf(START - DAY) },
      ],
      counts: [COUNTS('1.9.0'), COUNTS('1.10.0'), COUNTS('2.0.0')],
    });

    const { versions } = await getVersions(search(esClient));

    expect(versions.map(({ version }) => version)).toEqual(['2.0.0', '1.10.0', '1.9.0']);
  });

  it('keeps a canary that few sessions run next to the busiest versions', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const busy = Array.from({ length: 12 }, (_, index) => `1.${index}.0`);
    mockVersionRows(client, {
      firstSeen: [
        ...busy.map((version, index) => ({
          app_version: version,
          first_seen: isoOf(START - (30 - index) * DAY),
        })),
        { app_version: '2.0.0-canary', first_seen: isoOf(END - 1000) },
      ],
      counts: [
        ...busy.map((version) => COUNTS(version, { sessions: 5000 })),
        COUNTS('2.0.0-canary', { sessions: 2 }),
      ],
    });

    const { versions, totalVersions } = await getVersions(search(esClient));

    expect(totalVersions).toBe(13);
    expect(versions[0].version).toBe('2.0.0-canary');
  });

  it('does not narrow the versions by the selected app version', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, {});

    await getVersions({
      ...search(esClient),
      filters: {
        appVersion: [{ value: '1.0.0', exclude: false }],
        browser: [{ value: 'Chrome', exclude: false }],
      },
    });

    const queries = queriesOf(client).map(({ query }) => query);
    expect(queries.some((query) => query.includes('filter_app_version'))).toBe(false);
    expect(queries.filter((query) => query.includes('page_loads = COUNT'))[0]).toContain(
      'filter_browser'
    );
  });

  it('finds first sightings before the time range but ignores the filters and query for them', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, {});

    await getVersions({
      ...search(esClient),
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
      kuery: { term: { 'page.query.marker': 'only-in-kql' } },
    });

    const [firstSeenRequest] = queriesOf(client).filter(({ query }) =>
      query.includes('first_seen = MIN')
    );
    expect(firstSeenRequest.query).not.toContain('filter_browser');
    expect(JSON.stringify(firstSeenRequest.filter)).not.toContain('only-in-kql');
    expect(JSON.stringify(firstSeenRequest.filter)).toContain(`"gte":${START - 30 * DAY}`);
  });

  it('has no versions without data', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, {});

    expect(await getVersions(search(esClient))).toMatchObject({ versions: [], totalVersions: 0 });
  });
});

describe('getVersionComparison', () => {
  const FIRST_SEEN = [
    { app_version: '3.0.0', first_seen: isoOf(START + DAY / 2) },
    { app_version: '2.0.0', first_seen: isoOf(START - 3 * DAY) },
    { app_version: '1.0.0', first_seen: isoOf(START - 10 * DAY) },
  ];

  /** Rows by the versions a stats query is about. */
  const byVersions = (request: EsqlRequest): VersionRows => {
    if (request.query.includes('earlier = COUNT')) {
      return {
        newErrorGroups: [
          { fingerprint: 'abc', events: 14, type: 'TypeError', message: 'x is undefined' },
        ],
      };
    }
    const pooled =
      request.query.includes('IN ("2.0.0", "1.0.0")') ||
      request.query.includes('IN ("1.0.0", "2.0.0")');
    if (pooled) {
      return {
        counts: [
          {
            session_rate: 1,
            page_loads: 900,
            js_errors: 9,
            http_requests: 5000,
            failed_http_requests: 50,
            sessions: 400,
            last_seen: isoOf(END),
          },
        ],
        vitals: [{ lcp: 2200, inp: 190, cls: 0.08 }],
      };
    }
    if (request.query.includes('IN ("2.0.0")')) {
      return {
        counts: [COUNTS('2.0.0', { sessions: 300 })],
        vitals: [{ app_version: '2.0.0', lcp: 2300 }],
      };
    }
    return {
      firstSeen: FIRST_SEEN,
      counts: [COUNTS('3.0.0', { sessions: 120, js_errors: 60 })],
      vitals: [{ app_version: '3.0.0', lcp: 3000 }],
    };
  };

  it('compares the version with the one before it, all the ones before, and lists its new error groups', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, byVersions);

    const comparison = await getVersionComparison(search(esClient), '3.0.0');

    expect(comparison.version).toMatchObject({ version: '3.0.0', sessions: 120, lcp: 3000 });
    expect(comparison.previous).toMatchObject({ version: '2.0.0', sessions: 300, lcp: 2300 });
    expect(comparison.allPrevious).toMatchObject({
      versions: 2,
      metrics: { sessions: 400, lcp: 2200 },
    });
    expect(comparison.newErrorGroups).toEqual([
      { fingerprint: 'abc', type: 'TypeError', message: 'x is undefined', events: 14 },
    ]);
    expect(comparison.hasMoreNewErrorGroups).toBe(false);
    expect(comparison.earlierVersions).toBe(2);
  });

  it('asks for the groups that the earlier versions do not have, and only the version’s errors in the range', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, byVersions);

    await getVersionComparison(search(esClient), '3.0.0');

    const request = queriesOf(client).find(({ query }) => query.includes('earlier = COUNT'));
    expect(request?.query).toContain('"1.0.0"');
    expect(request?.query).toContain('"2.0.0"');
    expect(request?.query).not.toContain('"3.0.0", "');
    expect(request?.query).toContain(`TO_DATETIME(${START})`);
    expect(JSON.stringify(request?.filter)).toContain(`"gte":${START - 30 * DAY}`);
  });

  it('says that there are more new groups than it lists', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, (request) => ({
      ...byVersions(request),
      newErrorGroups: Array.from({ length: 11 }, (_, index) => ({
        fingerprint: `fp${index}`,
        events: 11 - index,
      })),
    }));

    const comparison = await getVersionComparison(search(esClient), '3.0.0');

    expect(comparison.newErrorGroups).toHaveLength(10);
    expect(comparison.hasMoreNewErrorGroups).toBe(true);
  });

  it('has nothing to compare the first version with', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, (request) =>
      request.query.includes('IN ("1.0.0")')
        ? { counts: [COUNTS('1.0.0')] }
        : {
            firstSeen: FIRST_SEEN,
            newErrorGroups: [{ fingerprint: 'abc', events: 3, type: 'TypeError', message: 'x' }],
          }
    );

    const comparison = await getVersionComparison(search(esClient), '1.0.0');

    expect(comparison.version).toMatchObject({ version: '1.0.0' });
    expect(comparison.previous).toBeNull();
    expect(comparison.allPrevious).toBeNull();
    // Every group of the first version is new to it, which is no news: none are asked for
    expect(comparison.newErrorGroups).toEqual([]);
    expect(queriesOf(client).some(({ query }) => query.includes('earlier = COUNT'))).toBe(false);
  });

  it('tells that earlier versions exist when none of them has data in the range', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, (request) =>
      request.query.includes('IN ("3.0.0")')
        ? { counts: [COUNTS('3.0.0')] }
        : { firstSeen: FIRST_SEEN, newErrorGroups: [] }
    );

    const comparison = await getVersionComparison(search(esClient), '3.0.0');

    expect(comparison.previous).toBeNull();
    expect(comparison.allPrevious).toBeNull();
    // Not the first version: the ones before it have no traffic in the time range
    expect(comparison.earlierVersions).toBe(2);
  });

  it('compares a version that the first-seen query does not list, placed by its last sighting', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, (request) =>
      request.query.includes('IN ("0.5.0")')
        ? { counts: [COUNTS('0.5.0')] }
        : { firstSeen: FIRST_SEEN, newErrorGroups: [] }
    );

    const comparison = await getVersionComparison(search(esClient), '0.5.0');

    // It has data, so the flyout does not say there is none; the versions it lists are older
    expect(comparison.version).toMatchObject({ version: '0.5.0', isBaseline: false });
    expect(comparison.earlierVersions).toBe(3);
  });

  it('places a version that a full first-seen list leaves out before all the listed ones', async () => {
    const { client, esClient } = createTracedEsClientMock();
    // The newest MAX_VERSIONS first seen, all after 'old-and-active', which is still running
    const listed = Array.from({ length: MAX_VERSIONS }, (_, index) => ({
      app_version: `1.${index}.0`,
      first_seen: isoOf(START - 20 * DAY + index * 1000),
    }));
    mockVersionRows(client, (request) =>
      request.query.includes('IN ("old-and-active")')
        ? { counts: [COUNTS('old-and-active')] }
        : { firstSeen: listed, newErrorGroups: [] }
    );

    const comparison = await getVersionComparison(search(esClient), 'old-and-active');

    // Its last sighting is the end of the range, which would put it after every listed release
    expect(comparison.version).toMatchObject({ version: 'old-and-active' });
    expect(comparison.earlierVersions).toBe(0);
    expect(comparison.previous).toBeNull();
    expect(queriesOf(client).some(({ query }) => query.includes('earlier = COUNT'))).toBe(false);
  });

  it('has nothing for a version that was never seen', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockVersionRows(client, { firstSeen: FIRST_SEEN });

    expect(await getVersionComparison(search(esClient), '9.9.9')).toEqual({
      version: null,
      previous: null,
      earlierVersions: 0,
      allPrevious: null,
      newErrorGroups: [],
      hasMoreNewErrorGroups: false,
    });
  });
});

describe('getVersionTrends', () => {
  const answer = (client: ReturnType<typeof createTracedEsClientMock>['client']) =>
    client.esql.query.mockImplementation(((request: EsqlRequest) =>
      Promise.resolve(
        esqlResponse(
          request.query.includes('p75 = PERCENTILE')
            ? [
                { bucket: isoOf(START), app_version: '1.0.0', p75: 2400 },
                { bucket: isoOf(START + 600_000), app_version: '1.1.0', p75: null },
              ]
            : [
                { bucket: isoOf(START), app_version: '1.0.0', page_loads: 20, js_errors: 1 },
                { bucket: isoOf(START), app_version: '1.1.0', page_loads: 0, js_errors: 3 },
              ]
        )
      )) as never);

  it('returns each version per bucket, leaving out the buckets with nothing to show', async () => {
    const { client, esClient } = createTracedEsClientMock();
    answer(client);

    const trends = await getVersionTrends(search(esClient), ['1.0.0', '1.1.0'], 'Europe/Berlin');

    expect(trends.histogram).toMatchObject({ start: START, end: END });
    expect(trends.lcp).toEqual([{ time: START, version: '1.0.0', value: 2400 }]);
    // Errors without a page load have no rate
    expect(trends.jsErrorsPerLoad).toEqual([{ time: START, version: '1.0.0', value: 0.05 }]);
  });

  it('asks for the given versions only, bucketed in the time zone', async () => {
    const { client, esClient } = createTracedEsClientMock();
    answer(client);

    await getVersionTrends(search(esClient), ['1.0.0', '1.1.0'], 'Europe/Berlin');

    const requests = client.esql.query.mock.calls.map(
      ([request]) => request as EsqlRequest & { time_zone?: string }
    );
    expect(requests).toHaveLength(2);
    requests.forEach((request) => {
      expect(request.query).toContain('IN ("1.0.0", "1.1.0")');
      expect(request.query).toContain('TBUCKET(');
      expect(request.time_zone).toBe('Europe/Berlin');
    });
  });
});

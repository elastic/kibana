/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { encode } from '@kbn/rison';
import { LOCAL_INDICES } from '../../../common/indices';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import type {
  ApplicationOverviewResponse,
  ApplicationTrendSourceResponse,
} from '../../../common/types/overview';
import { getApdexThreshold } from '../../lib/apdex/apdex_thresholds';
import { getSummariesReach } from '../../services/sessions/summaries_reach';
import { getRemoteSummariesSpan } from '../../services/sessions/remote_summaries_span';
import { getOtelOverview } from './otel/get_otel_overview';
import { getOtelOverviewKpis } from './otel/get_otel_overview_kpis';
import {
  APPLICATION_OVERVIEW_ENDPOINT,
  APPLICATION_OVERVIEW_KPIS_ENDPOINT,
  APPLICATION_TREND_SOURCE_ENDPOINT,
  overviewRouteRepository,
} from './route';

jest.mock('../../lib/apdex/apdex_thresholds', () => ({
  getApdexThreshold: jest.fn().mockResolvedValue({ thresholdMs: 3000, isDefault: true }),
}));
jest.mock('./otel/get_otel_overview');
jest.mock('./otel/get_otel_overview_kpis');
jest.mock('../../services/sessions/summaries_reach');
jest.mock('../../services/sessions/remote_summaries_span', () => ({
  ...jest.requireActual('../../services/sessions/remote_summaries_span'),
  getRemoteSummariesSpan: jest.fn(),
}));

const mockedOtel = jest.mocked(getOtelOverview);

const START = '2021-01-18T12:00:00.000Z';
const END = '2021-01-18T13:00:00.000Z';

const RESPONSE = {
  overview: { serviceName: 'shop' },
  environments: ['production'],
} as unknown as ApplicationOverviewResponse;

const esClient = { search: jest.fn() };
const SO_CLIENT = { get: jest.fn() };

const REACH = {
  until: Date.parse(END),
  lagThresholdMs: 300_000,
  from: Date.parse(START),
  summarizedFrom: null,
};

/** A request context of a space whose settings select every remote cluster. */
const remoteClustersCore = () => ({
  elasticsearch: {
    client: {
      asCurrentUser: esClient,
      asInternalUser: { cluster: { remoteInfo: jest.fn().mockResolvedValue({}) } },
    },
  },
  savedObjects: {
    client: {
      get: jest.fn().mockResolvedValue({
        attributes: { useAllRemoteClusters: true, selectedRemoteClusters: [] },
      }),
    },
  },
  featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
});

const withSummaries = { getSessionsServices: async () => ({ taskManager: {} }) };

const include = (...values: string[]) => values.map((value) => ({ value, exclude: false }));
const exclude = (...values: string[]) => values.map((value) => ({ value, exclude: true }));

const runHandler = ({
  endpoint = APPLICATION_OVERVIEW_ENDPOINT,
  serviceName = 'shop',
  query = { start: START, end: END },
  core = {
    elasticsearch: { client: { asCurrentUser: esClient } },
    savedObjects: { client: SO_CLIENT },
    featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
  },
  sessionsServices = { getSessionsServices: async () => ({ taskManager: undefined }) },
}: {
  endpoint?: typeof APPLICATION_OVERVIEW_ENDPOINT | typeof APPLICATION_TREND_SOURCE_ENDPOINT;
  core?: object;
  sessionsServices?: { getSessionsServices: () => Promise<{ taskManager: unknown }> };
  serviceName?: string;
  // As the schema parses it: the percentile is a number by now, and the time zone defaults to UTC.
  query?: { start: string; end: string; environment?: string; percentile?: number } & Partial<
    Record<'filters' | 'kuery' | 'timeZone', string>
  >;
} = {}) => {
  const handler = overviewRouteRepository[endpoint].handler as unknown as (
    resources: unknown
  ) => Promise<ApplicationOverviewResponse | ApplicationTrendSourceResponse>;
  return handler({
    params: { path: { serviceName }, query: { timeZone: 'UTC', ...query } },
    context: { core: Promise.resolve(core) },
    request: { events: { aborted$: NEVER } },
    plugins: {},
    isServerless: false,
    isUxEnabled: true,
    logger: loggingSystemMock.createLogger(),
    isCrossProjectSearch: () => false,
    ...sessionsServices,
  });
};

const querySchema = () => {
  const { params } = overviewRouteRepository[APPLICATION_OVERVIEW_ENDPOINT];
  return (
    params as unknown as {
      shape: {
        query: {
          safeParse: (query: unknown) => { success: boolean; data?: { percentile?: number } };
        };
      };
    }
  ).shape.query;
};

const pathSchema = () => {
  const { params } = overviewRouteRepository[APPLICATION_OVERVIEW_ENDPOINT];
  return (
    params as unknown as {
      shape: { path: { safeParse: (path: unknown) => { success: boolean } } };
    }
  ).shape.path;
};

describe('GET /internal/digital_experience/applications/{serviceName}/overview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedOtel.mockResolvedValue(RESPONSE);
    jest.mocked(getSummariesReach).mockResolvedValue(null);
  });

  it('searches the requested application with the current user and returns its Overview', async () => {
    await expect(runHandler()).resolves.toBe(RESPONSE);

    expect(mockedOtel).toHaveBeenCalledWith(
      expect.objectContaining({ serviceName: 'shop', esClient })
    );
  });

  it('computes the trend with the target read on this request', async () => {
    const saved = { thresholdMs: 2000, isDefault: false };
    jest.mocked(getApdexThreshold).mockResolvedValueOnce(saved);

    await runHandler();

    expect(getApdexThreshold).toHaveBeenCalledWith(SO_CLIENT, 'shop');
    expect(mockedOtel).toHaveBeenCalledWith(expect.objectContaining({ apdexThreshold: saved }));
  });

  it('reads the events alone when Task Manager is not there to tell how far the summaries reach', async () => {
    await runHandler();

    expect(mockedOtel).toHaveBeenCalledWith(expect.objectContaining({ summaries: null }));
  });

  it('reads the summaries as far as this cluster summaries task reaches', async () => {
    jest.mocked(getSummariesReach).mockResolvedValue(REACH);

    await runHandler({ sessionsServices: withSummaries });

    expect(mockedOtel).toHaveBeenCalledWith(expect.objectContaining({ summaries: REACH }));
  });

  it("reads the events when remote clusters are searched, as this cluster's task says nothing of theirs, and scores where every cluster holds the summaries", async () => {
    jest.mocked(getSummariesReach).mockResolvedValue(REACH);
    const remote = { from: REACH.from + 1, until: REACH.until - 1 };
    jest.mocked(getRemoteSummariesSpan).mockResolvedValue(remote);

    await runHandler({ core: remoteClustersCore(), sessionsServices: withSummaries });

    expect(mockedOtel).toHaveBeenCalledWith(
      expect.objectContaining({
        summaries: null,
        scoredSummaries: expect.objectContaining({ from: remote.from, until: remote.until }),
        indices: expect.objectContaining({ remoteClusters: ['*'] }),
      })
    );
  });

  it('converts the ISO range to epoch milliseconds and passes an abort signal', async () => {
    await runHandler();

    expect(mockedOtel).toHaveBeenCalledWith(
      expect.objectContaining({
        start: Date.parse(START),
        end: Date.parse(END),
        signal: expect.any(AbortSignal),
      })
    );
  });

  it('passes the time zone', async () => {
    await runHandler({ query: { start: START, end: END, timeZone: 'America/New_York' } });

    expect(mockedOtel).toHaveBeenCalledWith(
      expect.objectContaining({
        histogram: expect.objectContaining({ timeZone: 'America/New_York' }),
      })
    );
  });

  it('filters by the selected environment, and by none when it is left out', async () => {
    await runHandler({
      query: { start: START, end: END, environment: 'production', timeZone: 'UTC' },
    });

    expect(mockedOtel).toHaveBeenCalledWith(expect.objectContaining({ environment: 'production' }));

    await runHandler();

    expect(mockedOtel).toHaveBeenLastCalledWith(
      expect.objectContaining({ environment: undefined })
    );
  });

  it('passes the selected filters as values, included or excluded, and none when left out', async () => {
    await runHandler({
      query: {
        start: START,
        end: END,
        filters: encodeOverviewFilters({
          browser: [...include('Chrome'), ...exclude('Safari')],
          os: include('macOS'),
          device: include('iPhone'),
          country: include('DE'),
          pageUrl: include('https://shop.example.com/a,b'),
        }),
      },
    });

    expect(mockedOtel).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: {
          browser: [
            { value: 'Chrome', exclude: false },
            { value: 'Safari', exclude: true },
          ],
          os: [{ value: 'macOS', exclude: false }],
          device: [{ value: 'iPhone', exclude: false }],
          country: [{ value: 'DE', exclude: false }],
          pageUrl: [{ value: 'https://shop.example.com/a,b', exclude: false }],
        },
      })
    );

    await runHandler();

    expect(mockedOtel).toHaveBeenLastCalledWith(expect.objectContaining({ filters: {} }));
  });

  it('passes the percentile, and none when it is left out', async () => {
    await runHandler({ query: { start: START, end: END, percentile: 95 } });

    expect(mockedOtel).toHaveBeenCalledWith(expect.objectContaining({ percentile: 95 }));

    await runHandler();

    expect(mockedOtel).toHaveBeenLastCalledWith(expect.objectContaining({ percentile: undefined }));
  });

  it('passes the KQL query as a query, and none when it is left out', async () => {
    await runHandler({ query: { start: START, end: END, kuery: 'user_agent.name: Chrome' } });

    expect(mockedOtel).toHaveBeenCalledWith(
      expect.objectContaining({
        kuery: expect.objectContaining({ bool: expect.anything() }),
      })
    );

    await runHandler();

    expect(mockedOtel).toHaveBeenLastCalledWith(expect.objectContaining({ kuery: undefined }));
  });

  it('answers a KQL query that does not parse with a 400 and searches nothing', async () => {
    await expect(
      runHandler({ query: { start: START, end: END, kuery: 'user_agent.name: (Chrome' } })
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } });

    expect(mockedOtel).not.toHaveBeenCalled();
  });

  it('answers a failed search without the Elasticsearch details', async () => {
    mockedOtel.mockRejectedValue(new Error('no such index [logs-generic.otel-default]'));

    await expect(runHandler()).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode: 500 },
      message: 'Could not load the data. Check the Kibana server logs for details.',
    });
  });

  it('requires the Digital Experience and APM privileges, like the Applications list', () => {
    const { security } = overviewRouteRepository[APPLICATION_OVERVIEW_ENDPOINT];

    expect(security).toEqual({
      authz: { requiredPrivileges: ['read_digital_experience', 'apm'] },
    });
  });

  it('validates that the range starts before it ends', () => {
    const schema = querySchema();

    expect(schema.safeParse({ start: START, end: END }).success).toBe(true);
    expect(schema.safeParse({ start: END, end: END }).success).toBe(false);
    expect(schema.safeParse({ start: END, end: START }).success).toBe(false);
    expect(schema.safeParse({ start: 'foo', end: END }).success).toBe(false);
    expect(schema.safeParse({ end: END }).success).toBe(false);
  });

  it('accepts every environment the picker lists, up to 1024 characters', () => {
    const withEnvironment = (length: number) =>
      querySchema().safeParse({ start: START, end: END, environment: 'x'.repeat(length) });

    expect(withEnvironment(1024).success).toBe(true);
    expect(withEnvironment(1025).success).toBe(false);
    expect(withEnvironment(0).success).toBe(false);
  });

  it('accepts each filter value up to its length, and rejects an empty or longer one', () => {
    const withFilter = (name: string, value: string) =>
      querySchema().safeParse({
        start: START,
        end: END,
        filters: encodeOverviewFilters({ [name]: include(value) }),
      }).success;
    const lengths = {
      browser: 256,
      os: 256,
      device: 256,
      country: 16,
      appVersion: 256,
      pageUrl: 1024,
      pageContains: 256,
    };

    Object.entries(lengths).forEach(([name, length]) => {
      expect(withFilter(name, 'x'.repeat(length))).toBe(true);
      expect(withFilter(name, 'x'.repeat(length + 1))).toBe(false);
      expect(withFilter(name, '')).toBe(false);
    });
  });

  it('accepts several values of a filter, included and excluded', () => {
    const withFilters = (filters: string | undefined) =>
      querySchema().safeParse({ start: START, end: END, filters }).success;

    expect(
      withFilters(
        encodeOverviewFilters({
          browser: [...include('Chrome', 'Firefox'), ...exclude('Safari')],
          os: exclude('Linux'),
        })
      )
    ).toBe(true);
    expect(withFilters(undefined)).toBe(true);
  });

  it('rejects a filters param that would be repaired instead of answering with other filters', () => {
    const withFilters = (filters: string) =>
      querySchema().safeParse({ start: START, end: END, filters }).success;
    const phrases = (...params: string[]) => ({
      meta: { key: 'browser', type: 'phrases', params, negate: false },
    });
    const ten = Array.from({ length: 10 }, (_, index) => `b${index}`);

    expect(withFilters(encode([phrases(...ten)]))).toBe(true);
    expect(withFilters(encode([phrases(...ten, 'b10')]))).toBe(false);
    expect(withFilters(encode([phrases('Chrome', 'Chrome')]))).toBe(false);
    expect(withFilters('')).toBe(false);
    expect(withFilters('not rison ((')).toBe(false);
    expect(withFilters(encode([{ meta: { key: 'user.email', type: 'phrase' } }]))).toBe(false);
  });

  it('accepts the percentiles the Overview offers only, and reads them as numbers', () => {
    const parse = (raw: string) =>
      querySchema().safeParse({ start: START, end: END, percentile: raw });

    ['50', '75', '90', '95', '99'].forEach((raw) => {
      const { success, data } = parse(raw);
      expect(success).toBe(true);
      expect(data?.percentile).toBe(Number(raw));
    });
    ['', '0', '100', '75.5', 'p95', '9'.repeat(1_000_000)].forEach((raw) =>
      expect(parse(raw).success).toBe(false)
    );
    expect(querySchema().safeParse({ start: START, end: END }).data?.percentile).toBeUndefined();
  });

  it('bounds the KQL query to 2048 characters', () => {
    const withKuery = (raw: string) =>
      querySchema().safeParse({ start: START, end: END, kuery: raw }).success;

    expect(withKuery('a: b')).toBe(true);
    expect(withKuery('x'.repeat(2048))).toBe(true);
    expect(withKuery('x'.repeat(2049))).toBe(false);
    expect(withKuery('')).toBe(false);
  });

  it('requires an application name of up to 1024 characters', () => {
    const schema = pathSchema();

    expect(schema.safeParse({ serviceName: 'shop' }).success).toBe(true);
    expect(schema.safeParse({ serviceName: 'x'.repeat(1024) }).success).toBe(true);
    expect(schema.safeParse({ serviceName: 'x'.repeat(1025) }).success).toBe(false);
    expect(schema.safeParse({ serviceName: '' }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
  });
});

describe('GET /internal/digital_experience/applications/{serviceName}/overview/trend-source', () => {
  const start = '2020-10-20T13:00:00.000Z';
  const range = { start, end: END };
  const reach = { ...REACH, summarizedFrom: Date.parse(start) };
  const checkSource = (query = range, core?: object) =>
    runHandler({
      endpoint: APPLICATION_TREND_SOURCE_ENDPOINT,
      query,
      core,
      sessionsServices: withSummaries,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getSummariesReach).mockResolvedValue(reach);
    esClient.search.mockResolvedValue({ hits: { hits: [{}] } });
  });

  it('requires the same privileges as the Overview', () => {
    expect(overviewRouteRepository[APPLICATION_TREND_SOURCE_ENDPOINT].security).toEqual(
      overviewRouteRepository[APPLICATION_OVERVIEW_ENDPOINT].security
    );
  });

  it('checks one matching session in retained history and gives Lens the scope without the range', async () => {
    const query = {
      ...range,
      environment: 'staging',
      filters: encodeOverviewFilters({ browser: include('Firefox'), os: exclude('Linux') }),
    };
    const scope = {
      bool: {
        filter: [
          { term: { 'service.name': 'shop' } },
          { bool: { should: [{ term: { environment: 'staging' } }], minimum_should_match: 1 } },
          { terms: { 'user_agent.browser': ['Firefox'] } },
          { bool: { must_not: [{ terms: { 'user_agent.os': ['Linux'] } }] } },
        ],
      },
    };
    await expect(checkSource(query)).resolves.toEqual({ summariesQuery: scope });
    expect(esClient.search).toHaveBeenCalledTimes(1);
    const [[request, options]] = esClient.search.mock.calls;
    expect(request).toMatchObject({
      index: LOCAL_INDICES.browserSessions,
      size: 1,
      terminate_after: 1,
      _source: false,
      track_total_hits: false,
      allow_partial_search_results: false,
      query: {
        bool: {
          filter: [
            scope,
            { range: { start_time: { gte: Date.parse(start), lte: Date.parse(END) } } },
          ],
        },
      },
    });
    expect(request.aggs).toBeUndefined();
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    { start: START, end: END },
    { ...range, kuery: 'user.id: test' },
    { ...range, filters: encodeOverviewFilters({ pageUrl: include('/') }) },
    { ...range, filters: encodeOverviewFilters({ pageContains: exclude('/shop') }) },
  ])('skips summaries for event-only queries %j', async (query) => {
    await expect(checkSource(query)).resolves.toEqual({ summariesQuery: null });
    expect(getSummariesReach).not.toHaveBeenCalled();
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('skips local summaries for remote searches', async () => {
    await expect(checkSource(range, remoteClustersCore())).resolves.toEqual({
      summariesQuery: null,
    });
    expect(getSummariesReach).not.toHaveBeenCalled();
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it.each([null, REACH, { ...reach, until: Date.parse(START) - 2 * 86400000 }])(
    'skips summaries when retention or the checkpoint does not cover the range: %j',
    async (summaries) => {
      jest.mocked(getSummariesReach).mockResolvedValue(summaries);
      await expect(checkSource()).resolves.toEqual({ summariesQuery: null });
      expect(esClient.search).not.toHaveBeenCalled();
    }
  );

  it('uses events if the scope has no summaries or the current user cannot read them', async () => {
    esClient.search.mockResolvedValueOnce({ hits: { hits: [] } });
    await expect(checkSource()).resolves.toEqual({ summariesQuery: null });
    esClient.search.mockRejectedValueOnce(
      new errors.ResponseError({
        statusCode: 403,
        body: { error: { type: 'security_exception', reason: 'unauthorized' } },
        headers: {},
        meta: {} as never,
        warnings: [],
      })
    );
    await expect(checkSource()).resolves.toEqual({ summariesQuery: null });
  });

  it('does not mistake a failed lookup for missing summaries', async () => {
    esClient.search.mockRejectedValueOnce(new Error('search failed'));
    await expect(checkSource()).rejects.toMatchObject({ output: { statusCode: 500 } });
    esClient.search.mockResolvedValueOnce({ hits: { hits: [] }, timed_out: true });
    await expect(checkSource()).rejects.toMatchObject({ output: { statusCode: 500 } });
  });
});

describe('GET /internal/digital_experience/applications/{serviceName}/overview/kpis', () => {
  const route = overviewRouteRepository[APPLICATION_OVERVIEW_KPIS_ENDPOINT];
  const kpisQuerySchema = () =>
    (
      route.params as unknown as {
        shape: {
          query: {
            safeParse: (query: unknown) => { success: boolean; data?: { percentile?: number } };
          };
        };
      }
    ).shape.query;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getOtelOverviewKpis).mockResolvedValue({} as never);
    jest.mocked(getSummariesReach).mockResolvedValue(null);
  });

  it('searches with the filters, the KQL and the percentile of the Overview', async () => {
    const handler = route.handler as unknown as (resources: unknown) => Promise<unknown>;
    const filters = encodeOverviewFilters({ browser: include('Chrome'), pageUrl: exclude('/a') });

    await handler({
      params: {
        path: { serviceName: 'shop' },
        query: {
          start: START,
          end: END,
          environment: 'production',
          filters,
          kuery: 'user.id : "u-1"',
          percentile: 95,
        },
      },
      context: {
        core: Promise.resolve({
          elasticsearch: { client: { asCurrentUser: esClient } },
          featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
          savedObjects: { client: SO_CLIENT },
        }),
      },
      request: { events: { aborted$: NEVER } },
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => false,
      getSessionsServices: async () => ({ taskManager: undefined }),
    });

    expect(getOtelOverviewKpis).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'shop',
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
        filters: { browser: include('Chrome'), pageUrl: exclude('/a') },
        kuery: expect.objectContaining({ bool: expect.anything() }),
        percentile: 95,
        // Without Task Manager there are no summaries.
        summaries: null,
      })
    );
  });

  const runKpis = (core: object, getSessionsServices: () => Promise<{ taskManager: unknown }>) =>
    (route.handler as unknown as (resources: unknown) => Promise<unknown>)({
      params: { path: { serviceName: 'shop' }, query: { start: START, end: END } },
      context: { core: Promise.resolve({ savedObjects: { client: SO_CLIENT }, ...core }) },
      request: { events: { aborted$: NEVER } },
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => false,
      getSessionsServices,
    });

  it('reads the summaries as far as this cluster summaries task reaches', async () => {
    jest.mocked(getSummariesReach).mockResolvedValue(REACH);
    const { elasticsearch, featureFlags } = remoteClustersCore();

    await runKpis({ elasticsearch, featureFlags }, async () => ({ taskManager: {} }));

    expect(getOtelOverviewKpis).toHaveBeenCalledWith(expect.objectContaining({ summaries: REACH }));
  });

  it('reads the events when remote clusters are searched, and scores only where every cluster holds the summaries', async () => {
    jest.mocked(getSummariesReach).mockResolvedValue(REACH);
    jest.mocked(getRemoteSummariesSpan).mockResolvedValue(null);

    await runKpis(remoteClustersCore(), async () => ({ taskManager: {} }));

    // The remotes' summaries can't be read: no score.
    expect(getOtelOverviewKpis).toHaveBeenCalledWith(
      expect.objectContaining({ summaries: null, scoredSummaries: null })
    );
  });

  it('takes the percentiles the Overview offers, and the page filters', () => {
    const schema = kpisQuerySchema();

    expect(schema.safeParse({ start: START, end: END, percentile: '95' }).data?.percentile).toBe(
      95
    );
    expect(schema.safeParse({ start: START, end: END, percentile: '42' }).success).toBe(false);
    expect(
      schema.safeParse({
        start: START,
        end: END,
        filters: encodeOverviewFilters({ pageContains: include('/checkout') }),
      }).success
    ).toBe(true);
    expect(schema.safeParse({ start: END, end: START }).success).toBe(false);
  });

  it('requires the Digital Experience and APM privileges, like the Overview', () => {
    expect(route.security).toEqual({
      authz: { requiredPrivileges: ['read_digital_experience', 'apm'] },
    });
  });
});

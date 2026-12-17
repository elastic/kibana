/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  MAX_STREAMS_UNIT_STATS_COMPONENTS,
  streamsUnitStatsResponseSchema,
  type StreamsUnit,
} from '@kbn/streams-schema';
import { UnitStatsClient } from './client';
import {
  NEW_UNIT_COME_UP_PERIOD_MS,
  UNIT_HEARTBEAT_DOWN_THRESHOLD_MS,
  UNIT_HEARTBEAT_LOOKBACK_MS,
} from './constants';

const unit: StreamsUnit.Configuration = {
  sources: [{ id: 'otlp-input', type: 'otlp', supported_telemetry: ['logs'] }],
  destinations: [
    { id: 'es-prod', type: 'elasticsearch', supported_telemetry: ['logs'] },
    { id: 'es-dev', type: 'elasticsearch', supported_telemetry: ['logs'] },
    { id: 'dbg', type: 'debug', supported_telemetry: ['logs'] },
  ],
  processors: [{ id: 'uppercase-message', type: 'add_fields', supported_telemetry: ['logs'] }],
  pipelines: [],
};

const now = new Date('2026-10-19T12:00:00.000Z');

const sourceRequestRate = (value: number | null) => ({ value, unit: '{request}', time_unit: 's' });
const sourcePercent = (value: number | null) => ({ value, unit: '%' });
const noRequestFailure = { rate: sourceRequestRate(null), percentage: sourcePercent(null) };
const NO_SOURCE_REQUESTS = {
  rate: sourceRequestRate(null),
  failed: {
    ...noRequestFailure,
    authentication: noRequestFailure,
    authorization: noRequestFailure,
    throttled: noRequestFailure,
  },
};
const twoSources: StreamsUnit.Configuration = {
  ...unit,
  sources: [...unit.sources, { id: 'otlp-second', type: 'otlp', supported_telemetry: ['logs'] }],
};

interface EsqlResponse {
  columns: Array<{ name: string; type: string }>;
  values: unknown[][];
}

const responses = {
  probe: { columns: [{ name: '@timestamp', type: 'date' }], values: [] },
  destinationRate: {
    columns: [
      { name: 'incoming_rate', type: 'double' },
      { name: 'failed_rate', type: 'double' },
      { name: 'avg_latency', type: 'double' },
      { name: 'id', type: 'keyword' },
    ],
    values: [
      [4.6, 0, 0.18, 'es-prod'],
      [4.2, 2.4, 0.17, 'es-dev'],
    ],
  },
  destinationAuthRates: {
    columns: [
      { name: 'id', type: 'keyword' },
      { name: 'authentication_rate', type: 'double' },
      { name: 'authorization_rate', type: 'double' },
    ],
    // Only `es-dev` fails in the totals, so it is the only destination the query is asked about.
    values: [['es-dev', 0.5, 1.9]],
  },
  destinationAuthBreakdown: {
    columns: [
      { name: 'id', type: 'keyword' },
      { name: 'collection', type: 'keyword' },
      { name: 'reason', type: 'keyword' },
      { name: 'authentication_rate', type: 'double' },
      { name: 'authorization_rate', type: 'double' },
    ],
    values: [['es-dev', 'logs-generic.otel-default', 'security_exception', null, 1.9]],
  },
  destinationDeliverySeries: {
    columns: [
      { name: 'total_items', type: 'double' },
      { name: 'failed_items', type: 'double' },
      { name: 'authentication_items', type: 'double' },
      { name: 'authorization_items', type: 'double' },
      { name: 'id', type: 'keyword' },
      { name: 'bucket', type: 'date' },
    ],
    values: [
      [100, 0, null, null, 'es-dev', '2026-10-19T11:46:00.000Z'],
      [90, 40, 10, 25, 'es-dev', '2026-10-19T11:47:00.000Z'],
    ],
  },
  s3FailedUploadRates: {
    columns: [
      { name: 'id', type: 'keyword' },
      { name: 'reason', type: 'keyword' },
      { name: 'failed_rate', type: 'double' },
      { name: 'attempts_rate', type: 'double' },
    ],
    values: [
      ['s3-test', null, 0, 1],
      ['s3-test', 'SignatureDoesNotMatch', 0.146, 1],
      ['s3-test', 'InvalidAccessKeyId', 0.061, 1],
      ['s3-test', 'NoSuchBucket', 0.3, 1],
    ],
  },
  destinationSums: {
    columns: [
      { name: 'sum_items', type: 'double' },
      { name: 'id', type: 'keyword' },
      { name: 'bucket', type: 'date' },
    ],
    values: [
      [270, 'es-prod', '2026-10-19T11:46:00.000Z'],
      [90, 'es-dev', '2026-10-19T11:46:00.000Z'],
      [240, 'es-prod', '2026-10-19T11:47:00.000Z'],
    ],
  },
  processor: {
    columns: [
      { name: 'step', type: 'keyword' },
      { name: 'pipeline', type: 'keyword' },
      { name: 'route_index', type: 'integer' },
      { name: 'incoming_rate', type: 'double' },
      { name: 'avg_duration_per_item', type: 'double' },
    ],
    values: [
      ['uppercase-message', 'main', 0, 4.6, 5.2e-6],
      ['uppercase-message', 'main', null, 1.2, 4.1e-6],
    ],
  },
  sourceRate: {
    columns: [
      { name: 'id', type: 'keyword' },
      { name: 'accepted_rate', type: 'double' },
    ],
    values: [['otlp-input', 1.2]],
  },
  sourceRequests: {
    columns: [
      { name: 'requests', type: 'double' },
      { name: 'covered_from', type: 'date' },
      { name: 'id', type: 'keyword' },
      { name: 'status_code', type: 'integer' },
      { name: 'outcome', type: 'keyword' },
    ],
    values: [
      [90, '2026-10-19T11:45:00.000Z', 'otlp-input', 200, 'success'],
      [6, '2026-10-19T11:46:00.000Z', 'otlp-input', 401, 'failure'],
      [3, '2026-10-19T11:47:00.000Z', 'otlp-input', 429, 'failure'],
      [1, '2026-10-19T11:48:00.000Z', 'otlp-input', 400, 'failure'],
    ],
  },
  sourceRequestSeries: {
    columns: [
      { name: 'total_requests', type: 'double' },
      { name: 'failed_requests', type: 'double' },
      { name: 'authentication_requests', type: 'double' },
      { name: 'authorization_requests', type: 'double' },
      { name: 'throttled_requests', type: 'double' },
      { name: 'id', type: 'keyword' },
      { name: 'bucket', type: 'date' },
    ],
    values: [
      [50, null, null, null, null, 'otlp-input', '2026-10-19T11:45:00.000Z'],
      [50, 10, 6, null, 3, 'otlp-input', '2026-10-19T11:50:00.000Z'],
    ],
  },
};

type QueryName = keyof typeof responses;

const isProbe = (query: string) => query.endsWith('| LIMIT 0');
/** The per-destination totals are the only destination query with the incoming rate. */
const isDestinationRateQuery = (query: string) =>
  query.includes('incoming_rate') && query.includes('scope.attributes.streams.destination.id');

/** The series query is the only one that buckets by time. */
const isDestinationSumsQuery = (query: string) =>
  query.includes('BUCKET(') && query.includes('scope.attributes.streams.destination.id');

const queryName = (query: string): QueryName => {
  if (query.includes('metrics.streams.source.requests')) {
    // The series query is the only source query that buckets by time.
    return query.includes('BUCKET(') ? 'sourceRequestSeries' : 'sourceRequests';
  }
  if (query.includes('metrics.streams.source.items')) return 'sourceRate';
  if (!query.includes('scope.attributes.streams.destination.id')) return 'processor';
  // The delivery series query is the only one with the total, and it buckets like the sums query.
  if (query.includes('total_items')) return 'destinationDeliverySeries';
  // The S3 query is the only one with a failed rate and no incoming rate or class rates.
  if (
    query.includes('failed_rate') &&
    !query.includes('incoming_rate') &&
    !query.includes('authentication_rate')
  ) {
    return 's3FailedUploadRates';
  }
  // The breakdown query is the only other one with `INLINE STATS`.
  if (query.includes('INLINE STATS')) return 'destinationAuthBreakdown';
  if (isDestinationRateQuery(query)) return 'destinationRate';
  if (query.includes('authentication_rate')) return 'destinationAuthRates';

  return 'destinationSums';
};

/**
 * Answers each `esql.query` by what the query asks for: the probe, or the stats query of
 * destinations (rates, or the series), of processors or of sources. An override replaces the
 * answer, and can throw.
 */
const makeEsql = (overrides: Partial<Record<QueryName, () => EsqlResponse>> = {}) =>
  jest.fn(async ({ query }: { query: string }) => {
    if (isProbe(query)) return (overrides.probe ?? (() => responses.probe))();

    const name = queryName(query);

    return (overrides[name] ?? (() => responses[name]))();
  });

const responseError = (statusCode: number, body: object = {}) =>
  new errors.ResponseError({
    statusCode,
    body,
    headers: {},
    warnings: [],
    meta: {} as never,
  });

/** How ES|QL reports a stream that does not exist. */
const unknownIndexError = () =>
  responseError(400, {
    error: {
      type: 'verification_exception',
      reason: 'Found 1 problem\nline 1:6: Unknown index [metrics-streams.otel-default]',
    },
  });

const failWith = (error: Error) => () => {
  throw error;
};

/** The stats queries an esql mock was called with, not the probe. */
const statsQueries = (esql: jest.Mock): string[] =>
  esql.mock.calls.map(([{ query }]) => query).filter((query) => !isProbe(query));

/** The privilege check of the client, allowed unless a test says otherwise. */
const hasPrivileges = jest.fn();

const run = (
  esql: jest.Mock,
  request: StreamsUnit.StatsRequest = {},
  statsUnit: StreamsUnit.Configuration = unit,
  logger = loggingSystemMock.createLogger()
) =>
  new UnitStatsClient({
    esClient: {
      esql: { query: esql },
      security: { hasPrivileges },
    } as unknown as ElasticsearchClient,
    logger,
  }).getStats({ unitId: 'default', unit: statsUnit, request, now });

describe('UnitStatsClient.getStats', () => {
  beforeEach(() => {
    hasPrivileges.mockReset().mockResolvedValue({ has_all_requested: true });
  });

  it('places a destination and a processor with their values', async () => {
    const response = await run(makeEsql());

    expect(response.components.destinations['es-prod']).toEqual({
      latency: { average: { value: 0.18, unit: 's' } },
      events: {
        incoming: {
          total: { value: 510, unit: '{item}' },
          rate: { value: 4.6, unit: '{item}', time_unit: 's' },
          series: {
            bucket_ms: 30_000,
            points: [
              { start: '2026-10-19T11:46:00.000Z', value: 270 },
              { start: '2026-10-19T11:47:00.000Z', value: 240 },
            ],
          },
        },
        failed: {
          rate: { value: 0, unit: '{item}', time_unit: 's' },
          percentage: { value: 0, unit: '%' },
          authentication: {
            rate: { value: 0, unit: '{item}', time_unit: 's' },
            percentage: { value: 0, unit: '%' },
          },
          authorization: {
            rate: { value: 0, unit: '{item}', time_unit: 's' },
            percentage: { value: 0, unit: '%' },
          },
        },
      },
    });
    // `es-dev` has 4.2 items a second coming in, and its failures are shares of them.
    const { failed } = response.components.destinations['es-dev'].events;
    expect(failed.rate.value).toBe(2.4);
    expect(failed.percentage).toEqual({ value: (2.4 / 4.2) * 100, unit: '%' });
    expect(failed.authentication.rate.value).toBe(0.5);
    expect(failed.authentication.percentage).toEqual({ value: (0.5 / 4.2) * 100, unit: '%' });
    expect(failed.authorization.rate.value).toBe(1.9);
    expect(failed.authorization.percentage).toEqual({ value: (1.9 / 4.2) * 100, unit: '%' });
    expect(response.components.processors['uppercase-message']).toEqual({
      instances: [
        {
          pipeline_id: 'main',
          route_index: 0,
          processing_duration: { average: { value: 5.2e-6, unit: 's' } },
          events: {
            incoming: { rate: { value: 4.6, unit: '{item}', time_unit: 's' } },
            failed: { rate: { value: null, unit: '{item}', time_unit: 's' } },
          },
        },
        {
          pipeline_id: 'main',
          route_index: null,
          processing_duration: { average: { value: 4.1e-6, unit: 's' } },
          events: {
            incoming: { rate: { value: 1.2, unit: '{item}', time_unit: 's' } },
            failed: { rate: { value: null, unit: '{item}', time_unit: 's' } },
          },
        },
      ],
    });
    expect(streamsUnitStatsResponseSchema.parse(response)).toEqual(response);
  });

  describe('components', () => {
    it('answers for every component, keyed by kind and id, when components is omitted', async () => {
      const response = await run(makeEsql(), {});

      expect(Object.keys(response.components.destinations)).toEqual(['es-prod', 'es-dev', 'dbg']);
      expect(Object.keys(response.components.processors)).toEqual(['uppercase-message']);
      expect(Object.keys(response.components.sources)).toEqual(['otlp-input']);
      expect(streamsUnitStatsResponseSchema.parse(response)).toEqual(response);
    });

    it('answers for no component, and makes no ES call, when components is an empty list', async () => {
      const esql = makeEsql();

      const response = await run(esql, { components: [] });

      expect(response.components).toEqual({ destinations: {}, processors: {}, sources: {} });
      expect(esql).not.toHaveBeenCalled();
      expect(streamsUnitStatsResponseSchema.parse(response)).toEqual(response);
    });

    it('answers only for the kind that is named, and does not fall back to the rest of the unit', async () => {
      const destinationsOnly = makeEsql();
      const processorsOnly = makeEsql();

      const destinationResponse = await run(destinationsOnly, {
        components: [{ kind: 'destination', id: 'es-prod' }],
      });
      const processorResponse = await run(processorsOnly, {
        components: [{ kind: 'processor', id: 'uppercase-message' }],
      });

      expect(Object.keys(destinationResponse.components.destinations)).toEqual(['es-prod']);
      expect(destinationResponse.components.processors).toEqual({});
      statsQueries(destinationsOnly).forEach((query) =>
        expect(query).toContain('scope.attributes.streams.destination.id')
      );
      expect(processorResponse.components.destinations).toEqual({});
      expect(Object.keys(processorResponse.components.processors)).toEqual(['uppercase-message']);
      statsQueries(processorsOnly).forEach((query) =>
        expect(query).toContain('scope.attributes.streams.step.id')
      );
    });

    it('answers a source of the unit with its accepted rate, and nothing for the other kinds', async () => {
      const esql = makeEsql();

      const response = await run(esql, { components: [{ kind: 'source', id: 'otlp-input' }] });

      expect(response.components.destinations).toEqual({});
      expect(response.components.processors).toEqual({});
      expect(response.components.sources['otlp-input'].events).toEqual({
        accepted: { rate: { value: 1.2, unit: '{item}', time_unit: 's' } },
      });
      expect(response.components.sources['otlp-input'].requests?.rate).toEqual(
        sourceRequestRate(100 / 900)
      );
      statsQueries(esql).forEach((query) => expect(query).toContain('attributes.source.id'));
      statsQueries(esql).forEach((query) => expect(query).not.toContain('BUCKET('));
      expect(streamsUnitStatsResponseSchema.parse(response)).toEqual(response);
    });

    it('answers a source with no row as no data', async () => {
      const noRows = (name: 'sourceRate' | 'sourceRequests') => () => ({
        ...responses[name],
        values: [],
      });

      const response = await run(
        makeEsql({ sourceRate: noRows('sourceRate'), sourceRequests: noRows('sourceRequests') }),
        { components: [{ kind: 'source', id: 'otlp-input' }] }
      );

      expect(response.components.sources['otlp-input']).toEqual({
        events: { accepted: { rate: { value: null, unit: '{item}', time_unit: 's' } } },
        requests: NO_SOURCE_REQUESTS,
      });
    });

    it('answers not_found from the config without querying', async () => {
      const esql = makeEsql();

      const response = await run(esql, {
        components: [
          { kind: 'destination', id: 'nope' },
          { kind: 'processor', id: 'nope' },
          { kind: 'source', id: 'nope' },
        ],
      });

      expect(esql).not.toHaveBeenCalled();
      expect(response.components.destinations.nope.error?.code).toBe('not_found');
      expect(response.components.processors.nope.error?.code).toBe('not_found');
      expect(response.components.sources.nope.error?.code).toBe('not_found');
    });
  });

  describe('window and filters', () => {
    const timeRange = { start: '2026-10-19T10:00:00.000Z', end: '2026-10-19T11:00:00.000Z' };

    it('reports the last 15 minutes by default, and no config hash', async () => {
      const response = await run(makeEsql());

      expect(response.meta).toEqual({
        window: { start: '2026-10-19T11:45:00.000Z', end: '2026-10-19T12:00:00.000Z' },
      });
    });

    it('reports the requested window and the pinned config hash', async () => {
      const response = await run(makeEsql(), {
        filter: { time_range: timeRange, config_hash: 'h1' },
      });

      expect(response.meta).toEqual({ window: timeRange, config_hash: 'h1' });
    });

    it('filters every query by the unit and the window, and by the hash only when pinned', async () => {
      const unpinned = makeEsql();
      const pinned = makeEsql();

      await run(unpinned, { filter: { time_range: timeRange } });
      await run(pinned, { filter: { time_range: timeRange, config_hash: 'h1' } });

      const unpinnedQueries = statsQueries(unpinned);
      const pinnedQueries = statsQueries(pinned);
      const isSourceQuery = (query: string) => query.includes('attributes.source.id');
      // Rates, sums, the auth failure rates and the collections of the destinations that have
      // failures, then processors, then the accepted rate and the requests of the sources.
      expect(unpinnedQueries).toHaveLength(7);
      unpinnedQueries.forEach((query) => {
        expect(query).toContain('resource.attributes.unit.id == "default"');
        expect(query).toContain(`@timestamp >= "${timeRange.start}"`);
        expect(query).toContain(`@timestamp < "${timeRange.end}"`);
        expect(query).not.toContain('config.hash');
      });
      pinnedQueries
        .filter((query) => !isSourceQuery(query))
        .forEach((query) =>
          expect(query).toContain('resource.attributes.streams.config.hash == "h1"')
        );
      // The ingest collector's source metrics have no config hash, so a pinned one does not apply.
      pinnedQueries
        .filter(isSourceQuery)
        .forEach((query) => expect(query).not.toContain('config.hash'));
    });

    describe('with the most destinations one request allows', () => {
      const destinationsOf = (count: number): StreamsUnit.Configuration => ({
        ...unit,
        sources: [],
        processors: [],
        destinations: Array.from({ length: count }, (_, index) => ({
          id: `destination-${index}`,
          type: 'elasticsearch',
          supported_telemetry: ['logs' as const],
        })),
      });
      const maxDestinations = destinationsOf(MAX_STREAMS_UNIT_STATS_COMPONENTS);
      const sumsQueries = (esql: jest.Mock) => statsQueries(esql).filter(isDestinationSumsQuery);

      it('asks for the sums once and the rates once', async () => {
        const esql = makeEsql();

        await run(esql, {}, maxDestinations);

        expect(sumsQueries(esql)).toHaveLength(1);
        const rateQueries = statsQueries(esql).filter(
          (query) => isDestinationRateQuery(query) && query.includes('destination')
        );
        expect(rateQueries).toHaveLength(1);
      });

      it('asks for the sums once, whatever the window', async () => {
        const esql = makeEsql();

        await run(
          esql,
          { filter: { time_range: { start: '2021-10-19T12:00:00.000Z', end: now.toISOString() } } },
          maxDestinations
        );

        expect(sumsQueries(esql)).toHaveLength(1);
      });

      it('rejects an omitted components list when the unit has more components than a request can name', async () => {
        const esql = makeEsql();

        await expect(
          run(esql, {}, destinationsOf(MAX_STREAMS_UNIT_STATS_COMPONENTS + 1))
        ).rejects.toMatchObject({ statusCode: 400 });
        expect(esql).not.toHaveBeenCalled();
      });

      it('counts the sources toward that limit', async () => {
        const esql = makeEsql();

        await expect(
          run(esql, {}, { ...maxDestinations, sources: unit.sources })
        ).rejects.toMatchObject({ statusCode: 400 });
        expect(esql).not.toHaveBeenCalled();
      });
    });

    it('returns no data and no error, with one probe and no stats query, when the stream does not exist yet and the user can read it', async () => {
      const esql = makeEsql({ probe: failWith(unknownIndexError()) });

      const response = await run(esql);

      expect(esql).toHaveBeenCalledTimes(1);
      expect(hasPrivileges).toHaveBeenCalledTimes(1);
      expect(hasPrivileges).toHaveBeenCalledWith({
        index: [{ names: ['metrics-streams.otel-default'], privileges: ['read'] }],
      });
      expect(response.components.destinations['es-prod'].events.incoming.rate.value).toBeNull();
      expect(response.components.processors['uppercase-message'].instances).toEqual([]);
      expect(response.components.destinations['es-prod'].error).toBeUndefined();
      expect(response.components.destinations.dbg.error).toBeUndefined();
      expect(streamsUnitStatsResponseSchema.parse(response)).toEqual(response);
    });

    it('fails the request as forbidden, with no stats query, when the stream does not exist and the user cannot read it', async () => {
      hasPrivileges.mockResolvedValue({ has_all_requested: false });
      const esql = makeEsql({ probe: failWith(unknownIndexError()) });

      await expect(run(esql)).rejects.toMatchObject({ code: 'forbidden', statusCode: 403 });
      expect(statsQueries(esql)).toHaveLength(0);
    });

    it('runs no stats query and fails the request with the probe error when the probe fails', async () => {
      const esql = makeEsql({ probe: failWith(responseError(429)) });

      await expect(run(esql)).rejects.toMatchObject({ code: 'unavailable', statusCode: 503 });
      expect(statsQueries(esql)).toHaveLength(0);
    });

    it('returns no data and no error when the queries return no rows', async () => {
      const empty = () => ({ columns: [], values: [] });
      const esql = makeEsql({
        destinationRate: empty,
        destinationSums: empty,
        processor: empty,
      });

      const response = await run(esql, { filter: { config_hash: 'nope' } });

      expect(response.components.destinations['es-prod'].events.incoming.rate.value).toBeNull();
      expect(response.components.destinations['es-prod'].events.incoming.total.value).toBeNull();
      expect(response.components.destinations['es-prod'].events.incoming.series.points).toEqual([]);
      expect(response.components.processors['uppercase-message'].instances).toEqual([]);
      expect(response.components.destinations['es-prod'].error).toBeUndefined();
      expect(response.meta.config_hash).toBe('nope');
    });
  });

  describe('authentication and authorization failures', () => {
    const rate = (value: number | null) => ({ value, unit: '{item}', time_unit: 's' });
    /** The share of the 4.2 items a second that `es-dev` receives. */
    const share = (part: number) => ({ value: (part / 4.2) * 100, unit: '%' });
    const percentage = (value: number | null) => ({ value, unit: '%' });
    const breakdownQueries = (esql: jest.Mock) =>
      statsQueries(esql).filter((query) => query.includes('INLINE STATS'));
    const authRatesQueries = (esql: jest.Mock) =>
      statsQueries(esql).filter(
        (query) =>
          query.includes('authentication_rate') &&
          !query.includes('INLINE STATS') &&
          !isDestinationRateQuery(query)
      );

    it('puts the failures of each destination in its result, with the breakdown of one that has failures', async () => {
      const response = await run(makeEsql());

      expect(response.components.destinations['es-dev'].events.failed).toEqual({
        rate: rate(2.4),
        percentage: share(2.4),
        authentication: { rate: rate(0.5), percentage: share(0.5) },
        authorization: {
          rate: rate(1.9),
          percentage: share(1.9),
          breakdown: [
            {
              collection: 'logs-generic.otel-default',
              reason: 'security_exception',
              rate: rate(1.9),
              percentage: share(1.9),
            },
          ],
        },
      });
      expect(response.components.destinations['es-prod'].events.failed.authentication).toEqual({
        rate: rate(0),
        percentage: percentage(0),
      });
      expect(response.components.destinations['es-prod'].events.failed.authorization).toEqual({
        rate: rate(0),
        percentage: percentage(0),
      });
      expect(streamsUnitStatsResponseSchema.safeParse(response).success).toBe(true);
    });

    it('asks for the breakdown of the destinations that have failures only', async () => {
      const esql = makeEsql();

      await run(esql);

      const [breakdownQuery] = breakdownQueries(esql);
      expect(breakdownQueries(esql)).toHaveLength(1);
      expect(breakdownQuery).toContain('destination.id IN ("es-dev")');
      expect(breakdownQuery).not.toContain('"es-prod"');
    });

    it('asks for no failure queries when no destination fails, and gives them no failures', async () => {
      const esql = makeEsql({
        destinationRate: () => ({
          columns: responses.destinationRate.columns,
          values: [
            [4.6, 0, 0.18, 'es-prod'],
            [4.2, 0, 0.17, 'es-dev'],
          ],
        }),
      });

      const response = await run(esql);

      expect(authRatesQueries(esql)).toHaveLength(0);
      expect(breakdownQueries(esql)).toHaveLength(0);
      ['es-prod', 'es-dev'].forEach((id) => {
        const { failed } = response.components.destinations[id].events;
        expect(failed.authentication).toEqual({ rate: rate(0), percentage: percentage(0) });
        expect(failed.authorization).toEqual({ rate: rate(0), percentage: percentage(0) });
      });
    });

    it('leaves a destination of a type with no failure queries without failure rates', async () => {
      const esql = makeEsql();

      const response = await run(esql);

      const { failed } = response.components.destinations.dbg.events;
      expect(failed.authentication).toEqual({ rate: rate(null), percentage: percentage(null) });
      expect(failed.authorization).toEqual({ rate: rate(null), percentage: percentage(null) });
      [...authRatesQueries(esql), ...breakdownQueries(esql)].forEach((query) =>
        expect(query).not.toContain('"dbg"')
      );
    });

    it('asks the Elasticsearch failure queries for a remote Elasticsearch destination that fails', async () => {
      const esql = makeEsql({
        destinationRate: () => ({
          columns: responses.destinationRate.columns,
          values: [[1.5, 1.5, 0.1, 'remote']],
        }),
        // The provider only asks about a destination whose result has a failed rate above zero. The
        // totals row above gives it one, and this sums row is what puts the destination in the
        // results at all.
        destinationSums: () => ({
          columns: responses.destinationSums.columns,
          values: [[90, 'remote', '2026-10-19T11:46:00.000Z']],
        }),
      });
      const remoteUnit: StreamsUnit.Configuration = {
        ...unit,
        destinations: [
          { id: 'remote', type: 'remote_elasticsearch', supported_telemetry: ['logs'] },
        ],
      };

      await run(esql, {}, remoteUnit);

      expect(authRatesQueries(esql)).toHaveLength(1);
      expect(authRatesQueries(esql)[0]).toContain('destination.id IN ("remote")');
    });

    it('keeps the other stats, puts the error on the destinations of the type, and logs once, when the breakdown query fails', async () => {
      const logger = loggingSystemMock.createLogger();

      const response = await run(
        makeEsql({ destinationAuthBreakdown: failWith(responseError(500)) }),
        {},
        unit,
        logger
      );

      const { 'es-dev': esDev, 'es-prod': esProd, dbg } = response.components.destinations;
      // The totals and the series are still there.
      expect(esDev.events.incoming.rate.value).toBe(4.2);
      expect(esDev.events.failed.rate).toEqual(rate(2.4));
      expect(esDev.events.incoming.series.points).not.toHaveLength(0);
      // The failure rates are no data, beside the error.
      expect(esDev.error).toEqual({ code: 'error', reason: expect.any(String) });
      expect(esDev.events.failed.authorization).toEqual({
        rate: rate(null),
        percentage: percentage(null),
      });
      // `es-prod` needed no failure query, and shares the failed provider, so it has the error too.
      expect(esProd.error).toEqual(esDev.error);
      // A destination of a type with no failure queries is not affected.
      expect(dbg.error).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('destination elasticsearch authentication and authorization')
      );
      expect(streamsUnitStatsResponseSchema.safeParse(response).success).toBe(true);
    });

    it('keeps the other stats, puts the error on the destinations of the type, and logs once, when the failure rates query fails', async () => {
      const logger = loggingSystemMock.createLogger();
      const esql = makeEsql({ destinationAuthRates: failWith(responseError(500)) });

      const response = await run(esql, {}, unit, logger);

      const esDev = response.components.destinations['es-dev'];
      expect(esDev.error).toEqual({ code: 'error', reason: expect.any(String) });
      expect(esDev.events.incoming.rate.value).toBe(4.2);
      expect(esDev.events.failed.rate).toEqual(rate(2.4));
      expect(esDev.events.failed.authentication).toEqual({
        rate: rate(null),
        percentage: percentage(null),
      });
      expect(esDev.events.failed.authorization).toEqual({
        rate: rate(null),
        percentage: percentage(null),
      });
      expect(breakdownQueries(esql)).toHaveLength(0);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('destination elasticsearch authentication and authorization')
      );
    });

    it('reports an expected cluster state of the failure query like the other queries, at debug', async () => {
      const logger = loggingSystemMock.createLogger();

      const response = await run(
        makeEsql({ destinationAuthRates: failWith(responseError(429)) }),
        {},
        unit,
        logger
      );

      expect(response.components.destinations['es-dev'].error?.code).toBe('unavailable');
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledWith(
        expect.stringContaining('destination elasticsearch authentication and authorization')
      );
    });

    it('keeps a destination type that works when another type fails', async () => {
      const mixedUnit: StreamsUnit.Configuration = {
        ...unit,
        destinations: [
          ...unit.destinations,
          { id: 's3-test', type: 's3', supported_telemetry: ['logs'] },
        ],
      };
      const esql = makeEsql({
        destinationRate: () => ({
          columns: responses.destinationRate.columns,
          values: [
            [4.6, 0, 0.18, 'es-prod'],
            [4.2, 2.4, 0.17, 'es-dev'],
            [1.0, 0, 0.2, 's3-test'],
          ],
        }),
        destinationSums: () => ({
          columns: responses.destinationSums.columns,
          values: [
            ...responses.destinationSums.values,
            [60, 's3-test', '2026-10-19T11:46:00.000Z'],
          ],
        }),
        s3FailedUploadRates: failWith(responseError(500)),
      });

      const response = await run(esql, {}, mixedUnit);

      const { 'es-dev': esDev, 's3-test': s3 } = response.components.destinations;
      expect(s3.error).toEqual({ code: 'error', reason: expect.any(String) });
      expect(esDev.error).toBeUndefined();
      expect(esDev.events.failed.authorization.rate).toEqual(rate(1.9));
    });
  });

  describe('the delivery series', () => {
    const asks = (id: string) => ({
      kind: 'destination' as const,
      id,
      include: { delivery_series: true },
    });
    const seriesQueries = (esql: jest.Mock) =>
      statsQueries(esql).filter((query) => query.includes('total_items'));

    it('is not in the result, and is not queried, unless the request asks for it', async () => {
      const esql = makeEsql();

      const response = await run(esql);

      expect(seriesQueries(esql)).toHaveLength(0);
      expect(response.components.destinations['es-dev'].events.delivery).toBeUndefined();
    });

    it('is in the result of the destination that asks, with its counts per bucket, and not in the others', async () => {
      const esql = makeEsql();

      const response = await run(esql, {
        components: [asks('es-dev'), { kind: 'destination', id: 'es-prod' }],
      });

      const { 'es-dev': esDev, 'es-prod': esProd } = response.components.destinations;
      expect(esDev.events.delivery).toEqual({
        series: {
          bucket_ms: expect.any(Number),
          unit: '{item}',
          points: [
            {
              start: '2026-10-19T11:46:00.000Z',
              total: 100,
              failed: 0,
              authentication: 0,
              authorization: 0,
            },
            {
              start: '2026-10-19T11:47:00.000Z',
              total: 90,
              failed: 40,
              authentication: 10,
              authorization: 25,
            },
          ],
        },
      });
      expect(esProd.events.delivery).toBeUndefined();
      expect(streamsUnitStatsResponseSchema.safeParse(response).success).toBe(true);
    });

    it('asks one query, for the destinations that ask only, with the bucket of the series of the incoming items', async () => {
      const esql = makeEsql();

      const response = await run(esql, {
        components: [asks('es-dev'), asks('es-prod'), { kind: 'destination', id: 'dbg' }],
      });

      const queries = seriesQueries(esql);
      expect(queries).toHaveLength(1);
      expect(queries[0]).toContain(
        'scope.attributes.streams.destination.id IN ("es-dev", "es-prod")'
      );
      expect(response.components.destinations['es-dev'].events.delivery?.series.bucket_ms).toBe(
        response.components.destinations['es-dev'].events.incoming.series.bucket_ms
      );
    });

    it('has no points for a destination that asks and has no rows', async () => {
      const response = await run(
        makeEsql({
          destinationDeliverySeries: () => ({
            ...responses.destinationDeliverySeries,
            values: [],
          }),
        }),
        { components: [asks('es-dev')] }
      );

      expect(response.components.destinations['es-dev'].events.delivery?.series.points).toEqual([]);
    });

    it('is not in the result of a type that has no way to report one, and is no error', async () => {
      const esql = makeEsql();

      const response = await run(esql, { components: [asks('dbg')] });

      expect(response.components.destinations.dbg.events.delivery).toBeUndefined();
      expect(response.components.destinations.dbg.error).toBeUndefined();
      expect(seriesQueries(esql)).toHaveLength(0);
    });

    it('keeps the other stats, puts the error on the destinations that asked, and logs once, when its query fails', async () => {
      const logger = loggingSystemMock.createLogger();

      const response = await run(
        makeEsql({ destinationDeliverySeries: failWith(responseError(500)) }),
        { components: [asks('es-dev'), { kind: 'destination', id: 'es-prod' }] },
        unit,
        logger
      );

      const { 'es-dev': esDev, 'es-prod': esProd } = response.components.destinations;
      // Everything else of the destination is still there, with the failure rates.
      expect(esDev.events.incoming.rate.value).toBe(4.2);
      expect(esDev.events.failed.authorization.rate.value).toBe(1.9);
      expect(esDev.events.delivery).toBeUndefined();
      expect(esDev.error).toEqual({ code: 'error', reason: expect.any(String) });
      // A destination that did not ask has no error.
      expect(esProd.error).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('destination elasticsearch delivery series')
      );
      expect(streamsUnitStatsResponseSchema.safeParse(response).success).toBe(true);
    });

    it('keeps the series of a destination when the failure queries fail, with their error', async () => {
      const response = await run(makeEsql({ destinationAuthRates: failWith(responseError(500)) }), {
        components: [asks('es-dev')],
      });

      const { 'es-dev': esDev } = response.components.destinations;
      expect(esDev.events.delivery?.series.points).toHaveLength(2);
      expect(esDev.error).toEqual({ code: 'error', reason: expect.any(String) });
    });
  });

  describe('authentication and authorization failures of an S3 destination', () => {
    const requestRate = (value: number | null) => ({ value, unit: '{request}', time_unit: 's' });
    const noS3Failed = {
      rate: requestRate(null),
      percentage: { value: null, unit: '%' },
      authentication: { rate: requestRate(null), percentage: { value: null, unit: '%' } },
      authorization: { rate: requestRate(null), percentage: { value: null, unit: '%' } },
    };
    const s3Unit: StreamsUnit.Configuration = {
      ...unit,
      destinations: [
        ...unit.destinations,
        { id: 's3-test', type: 's3', supported_telemetry: ['logs'] },
      ],
    };
    // The items of S3 have no failed rate yet, which the Elasticsearch gate would read as no failures.
    const s3Esql = (overrides: Partial<Record<QueryName, () => EsqlResponse>> = {}) =>
      makeEsql({
        destinationRate: () => ({
          columns: responses.destinationRate.columns,
          values: [
            [4.6, 0, 0.18, 'es-prod'],
            [4.2, 2.4, 0.17, 'es-dev'],
            [1.0, 0, 0.2, 's3-test'],
          ],
        }),
        destinationSums: () => ({
          columns: responses.destinationSums.columns,
          values: [
            ...responses.destinationSums.values,
            [60, 's3-test', '2026-10-19T11:46:00.000Z'],
          ],
        }),
        ...overrides,
      });
    const s3Queries = (esql: jest.Mock) =>
      statsQueries(esql).filter(
        (query) =>
          query.includes('metrics.streams.destination.duration') &&
          query.includes('failed = COUNT(')
      );

    it('puts the class rates of the upload attempts in its result, in requests', async () => {
      const response = await run(s3Esql(), {}, s3Unit);

      // The attempts rate is 1 a second, so a share is the rate times 100.
      const { failed, incoming } = response.components.destinations['s3-test'].events;
      expect(failed.authentication).toEqual({
        rate: requestRate(0.146 + 0.061),
        percentage: { value: (0.146 + 0.061) * 100, unit: '%' },
        breakdown: [
          {
            collection: null,
            reason: 'SignatureDoesNotMatch',
            rate: requestRate(0.146),
            percentage: { value: 0.146 * 100, unit: '%' },
          },
          {
            collection: null,
            reason: 'InvalidAccessKeyId',
            rate: requestRate(0.061),
            percentage: { value: 0.061 * 100, unit: '%' },
          },
        ],
      });
      expect(failed.authorization).toEqual({
        rate: requestRate(0),
        percentage: { value: 0, unit: '%' },
      });
      // The total of failures is the upload attempts too, with the codes that have no class, so it
      // agrees with its percentage and the classes. The incoming rate stays in items.
      expect(failed.rate).toEqual(requestRate(0.146 + 0.061 + 0.3));
      expect(failed.percentage).toEqual({ value: (0.146 + 0.061 + 0.3) * 100, unit: '%' });
      expect(incoming.rate.unit).toBe('{item}');
      expect(streamsUnitStatsResponseSchema.safeParse(response).success).toBe(true);
    });

    it('asks once for the S3 destinations only, whatever their failed rate, and the Elasticsearch ones keep theirs', async () => {
      const esql = s3Esql();

      const response = await run(esql, {}, s3Unit);

      expect(s3Queries(esql)).toHaveLength(1);
      expect(s3Queries(esql)[0]).toContain('destination.id IN ("s3-test")');
      expect(response.components.destinations['es-dev'].events.failed.authorization.rate).toEqual({
        value: 1.9,
        unit: '{item}',
        time_unit: 's',
      });
    });

    it('adds a series of upload attempts, in requests, to an S3 destination that asks for one', async () => {
      const esql = s3Esql({
        destinationDeliverySeries: () => ({
          columns: responses.destinationDeliverySeries.columns,
          values: [[12, 12, 12, 0, 's3-test', '2026-10-19T11:46:00.000Z']],
        }),
      });

      const response = await run(
        esql,
        {
          components: [{ kind: 'destination', id: 's3-test', include: { delivery_series: true } }],
        },
        s3Unit
      );

      expect(response.components.destinations['s3-test'].events.delivery?.series).toEqual({
        bucket_ms: expect.any(Number),
        unit: '{request}',
        points: [
          {
            start: '2026-10-19T11:46:00.000Z',
            total: 12,
            failed: 12,
            authentication: 12,
            authorization: 0,
          },
        ],
      });
      const seriesQueries = statsQueries(esql).filter((query) => query.includes('total_items'));
      expect(seriesQueries).toHaveLength(1);
      expect(seriesQueries[0]).toContain('COUNT(metrics.streams.destination.duration)');
      expect(streamsUnitStatsResponseSchema.safeParse(response).success).toBe(true);
    });

    it('keeps the latency of an S3 destination that has no items in the window', async () => {
      const response = await run(
        s3Esql({
          destinationRate: () => ({
            columns: responses.destinationRate.columns,
            values: [[null, null, 0.2, 's3-test']],
          }),
          destinationSums: () => ({ columns: responses.destinationSums.columns, values: [] }),
        }),
        {},
        s3Unit
      );

      const s3 = response.components.destinations['s3-test'];
      expect(s3.error).toBeUndefined();
      expect(s3.latency.average.value).toBe(0.2);
      expect(s3.events.incoming.rate.value).toBeNull();
      expect(s3.events.incoming.total.value).toBeNull();
      expect(s3.events.incoming.series.points).toEqual([]);
      expect(s3.events.failed.authentication.rate.value).toBe(0.146 + 0.061);
    });

    it('leaves an S3 destination with no rows without failure rates', async () => {
      const response = await run(
        s3Esql({
          s3FailedUploadRates: () => ({
            columns: responses.s3FailedUploadRates.columns,
            values: [],
          }),
        }),
        {},
        s3Unit
      );

      // The totals query has an items-based failed rate for it, and it must not stand in for the
      // upload attempts that were not found.
      expect(response.components.destinations['s3-test'].events.failed).toEqual(noS3Failed);
    });

    it('keeps the other stats, puts the error on the destination, and logs a warn, when the S3 query fails', async () => {
      const logger = loggingSystemMock.createLogger();

      const response = await run(
        s3Esql({ s3FailedUploadRates: failWith(responseError(500)) }),
        {},
        s3Unit,
        logger
      );

      const s3 = response.components.destinations['s3-test'];
      expect(s3.error).toEqual({ code: 'error', reason: expect.any(String) });
      expect(s3.events.incoming.rate.value).toBe(1);
      expect(s3.latency.average.value).toBe(0.2);
      // Its failures are no data in requests, not the late items-based rate of the totals query.
      expect(s3.events.failed).toEqual(noS3Failed);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('destination s3 authentication and authorization')
      );
    });
  });

  describe('failures', () => {
    it('puts the same error on every destination when a destination query fails', async () => {
      const response = await run(makeEsql({ destinationRate: failWith(responseError(429)) }));

      expect(response.components.destinations['es-prod'].error?.code).toBe('unavailable');
      expect(response.components.destinations['es-dev'].error?.code).toBe('unavailable');
      expect(response.components.destinations.dbg.error?.code).toBe('unavailable');
      expect(response.components.processors['uppercase-message'].error).toBeUndefined();
      expect(
        response.components.processors['uppercase-message'].instances[0].events.incoming.rate.value
      ).toBe(4.6);
    });

    it('puts the same error on every processor when a processor query fails', async () => {
      const response = await run(makeEsql({ processor: failWith(responseError(500)) }));

      expect(response.components.processors['uppercase-message'].error?.code).toBe('error');
      expect(response.components.destinations['es-prod'].error).toBeUndefined();
      expect(response.components.destinations['es-prod'].events.incoming.rate.value).toBe(4.6);
    });

    it('puts the same error on every source when a source query fails', async () => {
      const response = await run(makeEsql({ sourceRate: failWith(responseError(500)) }));

      expect(response.components.sources['otlp-input'].error?.code).toBe('error');
      expect(response.components.destinations['es-prod'].error).toBeUndefined();
      expect(response.components.processors['uppercase-message'].error).toBeUndefined();
    });

    it('adds the requests series only to a source that asks for it, and queries only that one', async () => {
      const esql = makeEsql();

      const response = await run(
        esql,
        {
          components: [
            { kind: 'source', id: 'otlp-input', include: { requests_series: true } },
            { kind: 'source', id: 'otlp-second' },
          ],
        },
        twoSources
      );

      expect(response.components.sources['otlp-input'].requests?.series).toEqual({
        bucket_ms: 30_000,
        unit: '{request}',
        points: [
          {
            start: '2026-10-19T11:45:00.000Z',
            total: 50,
            failed: 0,
            authentication: 0,
            authorization: 0,
            throttled: 0,
          },
          {
            start: '2026-10-19T11:50:00.000Z',
            total: 50,
            failed: 10,
            authentication: 6,
            authorization: 0,
            throttled: 3,
          },
        ],
      });
      expect(response.components.sources['otlp-second'].requests?.series).toBeUndefined();
      const seriesQueries = statsQueries(esql).filter((query) => query.includes('BUCKET('));
      expect(seriesQueries).toHaveLength(1);
      expect(seriesQueries[0]).toContain('attributes.source.id IN ("otlp-input")');
    });

    it('keeps the accepted rate when the requests query fails, with the error beside it', async () => {
      const response = await run(makeEsql({ sourceRequests: failWith(responseError(500)) }), {
        components: [{ kind: 'source', id: 'otlp-input' }],
      });
      const result = response.components.sources['otlp-input'];

      expect(result.error?.code).toBe('error');
      expect(result.events.accepted.rate.value).toBe(1.2);
      expect(result.requests).toEqual(NO_SOURCE_REQUESTS);
    });

    it('keeps the rates when the series query fails, and puts the error only on the source that asked', async () => {
      const response = await run(
        makeEsql({ sourceRequestSeries: failWith(responseError(500)) }),
        {
          components: [
            { kind: 'source', id: 'otlp-input', include: { requests_series: true } },
            { kind: 'source', id: 'otlp-second' },
          ],
        },
        twoSources
      );
      const asked = response.components.sources['otlp-input'];

      expect(asked.error?.code).toBe('error');
      expect(asked.requests?.rate).toEqual(sourceRequestRate(100 / 900));
      expect(asked.requests?.series).toBeUndefined();
      expect(response.components.sources['otlp-second'].error).toBeUndefined();
    });

    it('fails the request when both rate queries of the only kind that ran fail', async () => {
      await expect(
        run(
          makeEsql({
            sourceRate: failWith(responseError(429)),
            sourceRequests: failWith(responseError(403)),
          }),
          { components: [{ kind: 'source', id: 'otlp-input' }] }
        )
      ).rejects.toMatchObject({ code: 'forbidden', statusCode: 403 });
    });

    it('logs a query that fails or times out at warn, and an expected cluster state at debug', async () => {
      const logsFor = async (error: Error) => {
        const logger = loggingSystemMock.createLogger();
        await run(makeEsql({ destinationRate: failWith(error) }), {}, unit, logger);
        return logger;
      };

      const failed = await logsFor(responseError(500));
      const timedOut = await logsFor(new errors.TimeoutError('timeout', {} as never));
      const busy = await logsFor(responseError(429));
      const forbidden = await logsFor(responseError(403));

      expect(failed.warn).toHaveBeenCalledTimes(1);
      expect(timedOut.warn).toHaveBeenCalledTimes(1);
      expect(busy.warn).not.toHaveBeenCalled();
      expect(busy.debug).toHaveBeenCalledTimes(1);
      expect(forbidden.warn).not.toHaveBeenCalled();
    });

    it('gives a failed kind no data from the query that did succeed', async () => {
      const response = await run(makeEsql({ destinationSums: failWith(responseError(429)) }));

      expect(response.components.destinations['es-prod'].events.incoming.rate.value).toBeNull();
      expect(response.components.destinations['es-prod'].events.incoming.total.value).toBeNull();
    });

    it('fails the request when every kind that ran failed with the same code', async () => {
      await expect(
        run(
          makeEsql({
            destinationSums: failWith(responseError(429)),
            processor: failWith(responseError(429)),
            sourceRate: failWith(responseError(429)),
            sourceRequests: failWith(responseError(429)),
          })
        )
      ).rejects.toMatchObject({ code: 'unavailable', statusCode: 503 });
    });

    it('returns the kinds that worked when only some kinds failed', async () => {
      const response = await run(
        makeEsql({
          destinationSums: failWith(responseError(429)),
          processor: failWith(responseError(429)),
        })
      );

      expect(response.components.destinations['es-prod'].error?.code).toBe('unavailable');
      expect(response.components.sources['otlp-input'].error).toBeUndefined();
      expect(response.components.sources['otlp-input'].events.accepted.rate.value).toBe(1.2);
    });

    it('fails the request with the most actionable error when every kind failed with a different code', async () => {
      await expect(
        run(
          makeEsql({
            destinationRate: failWith(responseError(429)),
            processor: failWith(responseError(403)),
            sourceRate: failWith(responseError(429)),
            sourceRequests: failWith(responseError(429)),
          })
        )
      ).rejects.toMatchObject({ code: 'forbidden', statusCode: 403 });
      await expect(
        run(
          makeEsql({
            destinationRate: failWith(responseError(429)),
            processor: failWith(new errors.TimeoutError('timeout', {} as never)),
            sourceRate: failWith(responseError(429)),
            sourceRequests: failWith(responseError(429)),
          })
        )
      ).rejects.toMatchObject({ code: 'timeout', statusCode: 503 });
    });

    it('fails the request when the only kind that ran failed', async () => {
      await expect(
        run(makeEsql({ destinationRate: failWith(responseError(403)) }), {
          components: [{ kind: 'destination', id: 'es-prod' }],
        })
      ).rejects.toMatchObject({ code: 'forbidden', statusCode: 403 });
      await expect(
        run(
          makeEsql({
            sourceRate: failWith(responseError(403)),
            sourceRequests: failWith(responseError(403)),
          }),
          {
            components: [{ kind: 'source', id: 'otlp-input' }],
          }
        )
      ).rejects.toMatchObject({ code: 'forbidden', statusCode: 403 });
    });

    it('fails the request with a 500 when every kind failed with an unexpected error', async () => {
      await expect(
        run(
          makeEsql({
            destinationRate: failWith(responseError(500)),
            processor: failWith(responseError(500)),
            sourceRate: failWith(responseError(500)),
            sourceRequests: failWith(responseError(500)),
          })
        )
      ).rejects.toMatchObject({ code: 'error', statusCode: 500 });
    });
  });
});

describe('UnitStatsClient.getDestinationCollections', () => {
  const window = { start: '2026-10-19T11:45:00.000Z', end: '2026-10-19T12:00:00.000Z' };
  const collectionsResponse: EsqlResponse = {
    columns: [
      { name: 'id', type: 'keyword' },
      { name: 'collection', type: 'keyword' },
      { name: 'documents', type: 'double' },
    ],
    values: [
      ['es-prod', 'logs-nginx.otel-default', 120],
      ['es-prod', 'logs-app.otel-default', 30],
      ['es-dev', 'logs-dev.otel-default', 4],
      ['es-unknown', 'logs-other.otel-default', 9],
    ],
  };

  const collectionsEsql = (respond: () => EsqlResponse = () => collectionsResponse) =>
    jest.fn(async ({ query }: { query: string }) => (isProbe(query) ? responses.probe : respond()));

  const getCollections = (
    esql: jest.Mock,
    destinationIds: string[] = ['es-prod', 'es-dev', 'es-idle'],
    logger = loggingSystemMock.createLogger()
  ) =>
    new UnitStatsClient({
      esClient: {
        esql: { query: esql },
        security: { hasPrivileges },
      } as unknown as ElasticsearchClient,
      logger,
    }).getDestinationCollections({ unitId: 'default', destinationIds, window });

  beforeEach(() => {
    hasPrivileges.mockReset().mockResolvedValue({ has_all_requested: true });
  });

  it('lists the collections of each named destination with their documents, and none for one that wrote nothing', async () => {
    await expect(getCollections(collectionsEsql())).resolves.toEqual({
      'es-prod': [
        { name: 'logs-nginx.otel-default', documents: 120 },
        { name: 'logs-app.otel-default', documents: 30 },
      ],
      'es-dev': [{ name: 'logs-dev.otel-default', documents: 4 }],
      'es-idle': [],
    });
  });

  it('queries the window of the request', async () => {
    const esql = collectionsEsql();
    await getCollections(esql);

    const [query] = statsQueries(esql);
    expect(query).toContain(`@timestamp >= "${window.start}" AND @timestamp < "${window.end}"`);
    expect(query).toContain('attributes.db.collection.name');
  });

  it('runs no query for no destinations', async () => {
    const esql = collectionsEsql();

    await expect(getCollections(esql, [])).resolves.toEqual({});
    expect(esql).not.toHaveBeenCalled();
  });

  it('gives every destination an empty list while the stats stream does not exist', async () => {
    const esql = jest.fn(async () => {
      throw unknownIndexError();
    });

    await expect(getCollections(esql, ['es-prod'])).resolves.toEqual({ 'es-prod': [] });
    expect(esql).toHaveBeenCalledTimes(1);
  });

  it('splits the destinations into requests of at most the component limit', async () => {
    const esql = collectionsEsql(() => ({ ...collectionsResponse, values: [] }));
    const ids = Array.from({ length: MAX_STREAMS_UNIT_STATS_COMPONENTS + 1 }, (_, i) => `es-${i}`);

    await getCollections(esql, ids);

    expect(statsQueries(esql)).toHaveLength(2);
  });

  it('throws a forbidden error when the user cannot read the stats stream', async () => {
    await expect(
      getCollections(collectionsEsql(failWith(responseError(403))))
    ).rejects.toMatchObject({ code: 'forbidden', statusCode: 403 });
  });
});

describe('UnitStatsClient.getUnitLiveness', () => {
  /** The row of the heartbeat query for a heartbeat this long before now, or none when null. */
  const heartbeatAgo = (ms: number | null): EsqlResponse => ({
    columns: [{ name: 'last_seen', type: 'date' }],
    values: [[ms === null ? null : new Date(now.getTime() - ms).toISOString()]],
  });

  const heartbeatEsql = (respond: () => EsqlResponse = () => heartbeatAgo(30_000)) =>
    jest.fn(async ({ query }: { query: string }) => (isProbe(query) ? responses.probe : respond()));

  const oldFirstPublishedAt = new Date(
    now.getTime() - UNIT_HEARTBEAT_LOOKBACK_MS * 2
  ).toISOString();

  const getLiveness = (
    esql: jest.Mock,
    logger = loggingSystemMock.createLogger(),
    { firstPublishedAt = oldFirstPublishedAt } = {}
  ) =>
    new UnitStatsClient({
      esClient: {
        esql: { query: esql },
        security: { hasPrivileges },
      } as unknown as ElasticsearchClient,
      logger,
    }).getUnitLiveness({ unitId: 'default', firstPublishedAt, now });

  beforeEach(() => {
    hasPrivileges.mockReset().mockResolvedValue({ has_all_requested: true });
  });

  it('is up, with the time it was last seen, for a recent heartbeat', async () => {
    await expect(getLiveness(heartbeatEsql())).resolves.toEqual({
      state: 'up',
      last_seen: new Date(now.getTime() - 30_000).toISOString(),
    });
  });

  it('is down for a heartbeat older than the down threshold', async () => {
    const esql = heartbeatEsql(() => heartbeatAgo(UNIT_HEARTBEAT_DOWN_THRESHOLD_MS + 1));

    await expect(getLiveness(esql)).resolves.toMatchObject({ state: 'down' });
  });

  it('is no heartbeat when the unit has none in the lookback', async () => {
    await expect(getLiveness(heartbeatEsql(() => heartbeatAgo(null)))).resolves.toEqual({
      state: 'no_heartbeat',
      last_seen: null,
    });
  });

  it('asks for the heartbeat of the unit up to the time it is read', async () => {
    const esql = heartbeatEsql();
    await getLiveness(esql);

    const [query] = statsQueries(esql);
    expect(statsQueries(esql)).toHaveLength(1);
    expect(query).toContain('resource.attributes.unit.id == "default"');
    expect(query).toContain('metrics.streams.unit.uptime IS NOT NULL');
    expect(query).toContain(`@timestamp < "${now.toISOString()}"`);
  });

  it('is no heartbeat, keeping the heartbeat time, for a stale unit first published within the come-up period', async () => {
    const stale = UNIT_HEARTBEAT_DOWN_THRESHOLD_MS + 1;
    const firstPublishedAt = new Date(now.getTime() - 1_000).toISOString();

    await expect(
      getLiveness(
        heartbeatEsql(() => heartbeatAgo(stale)),
        undefined,
        { firstPublishedAt }
      )
    ).resolves.toEqual({
      state: 'no_heartbeat',
      last_seen: new Date(now.getTime() - stale).toISOString(),
    });
  });

  it('is down, with no last seen, for a unit with no heartbeat that was first published after the come-up period', async () => {
    const firstPublishedAt = new Date(
      now.getTime() - (NEW_UNIT_COME_UP_PERIOD_MS + 1_000)
    ).toISOString();

    await expect(
      getLiveness(
        heartbeatEsql(() => heartbeatAgo(null)),
        undefined,
        { firstPublishedAt }
      )
    ).resolves.toEqual({ state: 'down', last_seen: null });
  });

  it('is no heartbeat, with no heartbeat query, while the stats stream does not exist', async () => {
    const esql = jest.fn(async () => {
      throw unknownIndexError();
    });

    await expect(getLiveness(esql)).resolves.toEqual({ state: 'no_heartbeat', last_seen: null });
    expect(esql).toHaveBeenCalledTimes(1);
  });

  it('is down, with no heartbeat query, while the stats stream does not exist for a unit that never came up', async () => {
    const esql = jest.fn(async () => {
      throw unknownIndexError();
    });
    const firstPublishedAt = new Date(
      now.getTime() - (NEW_UNIT_COME_UP_PERIOD_MS + 1_000)
    ).toISOString();

    await expect(getLiveness(esql, undefined, { firstPublishedAt })).resolves.toEqual({
      state: 'down',
      last_seen: null,
    });
    expect(esql).toHaveBeenCalledTimes(1);
  });

  it('throws forbidden when the stream does not exist and the user cannot read it', async () => {
    hasPrivileges.mockResolvedValue({ has_all_requested: false });
    const esql = jest.fn(async () => {
      throw unknownIndexError();
    });

    await expect(getLiveness(esql)).rejects.toMatchObject({ code: 'forbidden', statusCode: 403 });
  });

  it('throws the mapped error, and logs it once at warn, when the heartbeat query fails', async () => {
    const logger = loggingSystemMock.createLogger();

    await expect(
      getLiveness(heartbeatEsql(failWith(responseError(500))), logger)
    ).rejects.toMatchObject({ code: 'error', statusCode: 500 });
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});

describe('UnitStatsClient.getDestinationFailureCauses', () => {
  const window = { start: '2026-10-19T11:45:00.000Z', end: '2026-10-19T12:00:00.000Z' };
  const causesResponse: EsqlResponse = {
    columns: [
      { name: 'id', type: 'keyword' },
      { name: 'collection', type: 'keyword' },
      { name: 'reason', type: 'keyword' },
      { name: 'status_code', type: 'long' },
      { name: 'outcome', type: 'keyword' },
      { name: 'failed_rate', type: 'double' },
    ],
    values: [
      ['es-prod', 'logs-app.otel-default', null, null, 'failure_store', 2.5],
      ['es-prod', null, null, 500, 'internal_server_error', 0.5],
      ['es-unknown', null, null, 500, 'internal_server_error', 9],
    ],
  };

  beforeEach(() => {
    hasPrivileges.mockReset().mockResolvedValue({ has_all_requested: true });
  });

  it('lists what the failed items of each named destination have in common, and none for one that does not fail', async () => {
    const esql = jest.fn(async ({ query }: { query: string }) =>
      isProbe(query) ? responses.probe : causesResponse
    );
    const causes = await new UnitStatsClient({
      esClient: {
        esql: { query: esql },
        security: { hasPrivileges },
      } as unknown as ElasticsearchClient,
      logger: loggingSystemMock.createLogger(),
    }).getDestinationFailureCauses({
      unitId: 'default',
      destinationIds: ['es-prod', 'es-idle'],
      window,
    });

    expect(causes).toEqual({
      'es-prod': [
        {
          collection: 'logs-app.otel-default',
          reason: null,
          status_code: null,
          outcome: 'failure_store',
          kept_in_failure_store: true,
          rate: { value: 2.5, unit: '{item}', time_unit: 's' },
        },
        {
          collection: null,
          reason: null,
          status_code: 500,
          outcome: 'internal_server_error',
          kept_in_failure_store: false,
          rate: { value: 0.5, unit: '{item}', time_unit: 's' },
        },
      ],
      'es-idle': [],
    });
  });
});

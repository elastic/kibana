/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  collectUnitComponentIds,
  findDuplicateUnitComponentIds,
  MAX_STREAMS_UNIT_STATS_COMPONENTS,
  streamsUnitSchema,
  streamsUnitSecretsSchema,
  streamsUnitStatsRequestSchema,
  streamsUnitStatsResponseSchema,
  streamsUnitUpsertRequestSchema,
  type StreamsUnit,
} from './unit';

const validUnit: StreamsUnit.Configuration = {
  sources: [
    {
      id: 'otlp-input',
      type: 'nop',
      supported_telemetry: ['logs'],
    },
  ],
  processors: [
    {
      id: 'add-env',
      type: 'add_fields',
      supported_telemetry: ['logs'],
    },
  ],
  destinations: [
    {
      id: 'es-prod',
      type: 'debug',
      supported_telemetry: ['logs'],
    },
  ],
  pipelines: [
    {
      id: 'main',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-input'] },
        { name: 'processors', value: ['add-env'] },
        { name: 'destinations', value: ['es-prod'] },
      ],
    },
  ],
};

describe('streams unit schema', () => {
  it('defaults omitted sources, destinations, and pipelines to empty arrays', () => {
    expect(streamsUnitSchema.parse({ sources: validUnit.sources })).toEqual({
      sources: validUnit.sources,
      destinations: [],
      pipelines: [],
    });
  });

  it('rejects invalid component identifiers', () => {
    expect(() =>
      streamsUnitSchema.parse({
        ...validUnit,
        sources: [
          {
            id: '_default_',
            type: 'nop',
            supported_telemetry: ['logs'],
          },
        ],
      })
    ).toThrow();
  });

  it('collects ids across component kinds', () => {
    expect(collectUnitComponentIds(validUnit).sort()).toEqual(
      ['add-env', 'es-prod', 'main', 'otlp-input'].sort()
    );
  });

  it('accepts an omitted secrets bag on upsert and rejects oversized maps', () => {
    expect(
      streamsUnitUpsertRequestSchema.parse({
        unit: { sources: validUnit.sources },
        ui_metadata: {},
      }).secrets
    ).toBeUndefined();
    expect(streamsUnitSecretsSchema.parse({ 'es-prod': 's3cret' })).toEqual({
      'es-prod': 's3cret',
    });
    expect(() => streamsUnitSecretsSchema.parse({ es_api_key: 's3cret' })).toThrow();
    expect(() =>
      streamsUnitSecretsSchema.parse(
        Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`k${i}`, 'v']))
      )
    ).toThrow();
  });

  it('finds duplicate ids across component kinds', () => {
    expect(
      findDuplicateUnitComponentIds({
        ...validUnit,
        processors: [
          {
            id: 'otlp-input',
            type: 'add_fields',
            supported_telemetry: ['logs'],
          },
        ],
      })
    ).toEqual(['otlp-input']);
  });
});

describe('streams unit stats request schema', () => {
  const timeRange = { start: '2026-10-16T12:00:00.000Z', end: '2026-10-16T12:15:00.000Z' };

  it('accepts up to the component limit and rejects more', () => {
    const components = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ kind: 'destination', id: `d-${index}` }));
    const parse = (count: number) =>
      streamsUnitStatsRequestSchema.safeParse({ components: components(count) }).success;

    expect(parse(MAX_STREAMS_UNIT_STATS_COMPONENTS)).toBe(true);
    expect(parse(MAX_STREAMS_UNIT_STATS_COMPONENTS + 1)).toBe(false);
  });

  it('rejects the same component named twice, and accepts one id of each kind', () => {
    const parse = (components: object[]) =>
      streamsUnitStatsRequestSchema.safeParse({ components }).success;

    expect(
      parse([
        { kind: 'destination', id: 'es-prod' },
        { kind: 'destination', id: 'es-prod' },
      ])
    ).toBe(false);
    expect(
      parse([
        { kind: 'destination', id: 'a' },
        { kind: 'processor', id: 'a' },
      ])
    ).toBe(true);
  });

  it('accepts the delivery series option on a destination only, and no other option', () => {
    const parse = (component: object) =>
      streamsUnitStatsRequestSchema.safeParse({ components: [component] }).success;
    const include = { delivery_series: true };

    expect(parse({ kind: 'destination', id: 'es-prod', include })).toBe(true);
    expect(parse({ kind: 'destination', id: 'es-prod', include: {} })).toBe(true);
    expect(parse({ kind: 'destination', id: 'es-prod', include: { unknown: true } })).toBe(false);
    expect(parse({ kind: 'processor', id: 'p', include })).toBe(false);
    expect(parse({ kind: 'source', id: 's', include })).toBe(false);
  });

  it('accepts the requests series option on a source only, and no other option', () => {
    const parse = (component: object) =>
      streamsUnitStatsRequestSchema.safeParse({ components: [component] }).success;
    const include = { requests_series: true };

    expect(parse({ kind: 'source', id: 's', include })).toBe(true);
    expect(parse({ kind: 'source', id: 's', include: {} })).toBe(true);
    expect(parse({ kind: 'source', id: 's', include: { delivery_series: true } })).toBe(false);
    expect(parse({ kind: 'destination', id: 'es-prod', include })).toBe(false);
    expect(parse({ kind: 'processor', id: 'p', include })).toBe(false);
  });

  it('treats an empty request and an empty components list as valid', () => {
    expect(streamsUnitStatsRequestSchema.safeParse({}).success).toBe(true);
    expect(streamsUnitStatsRequestSchema.safeParse({ components: [] }).success).toBe(true);
  });

  it('accepts destination, processor and source components and rejects other kinds', () => {
    expect(
      streamsUnitStatsRequestSchema.safeParse({
        components: [
          { kind: 'destination', id: 'es-prod' },
          { kind: 'processor', id: 'add-env' },
          { kind: 'source', id: 'otlp-input' },
        ],
      }).success
    ).toBe(true);
    expect(
      streamsUnitStatsRequestSchema.safeParse({ components: [{ kind: 'step', id: 'a' }] }).success
    ).toBe(false);
  });

  it('bounds config_hash to 1-128 characters', () => {
    const parse = (config_hash: string) =>
      streamsUnitStatsRequestSchema.safeParse({ filter: { config_hash } }).success;

    expect(parse('a'.repeat(64))).toBe(true);
    expect(parse('')).toBe(false);
    expect(parse('a'.repeat(129))).toBe(false);
  });

  it('accepts a time range of ISO 8601 UTC timestamps with milliseconds', () => {
    expect(
      streamsUnitStatsRequestSchema.safeParse({ filter: { time_range: timeRange } }).success
    ).toBe(true);
  });

  it('rejects a time range that is partial, not ISO 8601, or not start before end', () => {
    const parse = (time_range: object) =>
      streamsUnitStatsRequestSchema.safeParse({ filter: { time_range } }).success;

    expect(parse({ start: timeRange.start })).toBe(false);
    expect(parse({ end: timeRange.end })).toBe(false);
    expect(parse({ start: 'now-15m', end: 'now' })).toBe(false);
    expect(parse({ start: timeRange.start, end: timeRange.start })).toBe(false);
    expect(parse({ start: timeRange.end, end: timeRange.start })).toBe(false);
  });
});

describe('streams unit stats response schema', () => {
  const noDataDestination = {
    latency: { average: { value: null, unit: 's' } },
    events: {
      incoming: {
        total: { value: null, unit: '{item}' },
        rate: { value: null, unit: '{item}', time_unit: 's' },
        series: { bucket_ms: 10000, points: [] },
      },
      failed: {
        rate: { value: null, unit: '{item}', time_unit: 's' },
        percentage: { value: null, unit: '%' },
        authentication: {
          rate: { value: null, unit: '{item}', time_unit: 's' },
          percentage: { value: null, unit: '%' },
        },
        authorization: {
          rate: { value: null, unit: '{item}', time_unit: 's' },
          percentage: { value: null, unit: '%' },
        },
      },
    },
  };
  const meta = { window: { start: '2026-10-16T12:00:00.000Z', end: '2026-10-16T12:15:00.000Z' } };

  it('parses null values, empty series points and empty component maps', () => {
    expect(
      streamsUnitStatsResponseSchema.safeParse({
        components: {
          destinations: { 'es-prod': noDataDestination },
          processors: {},
          sources: {},
        },
        meta,
      }).success
    ).toBe(true);
    expect(
      streamsUnitStatsResponseSchema.safeParse({
        components: { destinations: {}, processors: {}, sources: {} },
        meta,
      }).success
    ).toBe(true);
  });

  it('requires a unit on a value with no data, and a time unit on a rate', () => {
    const parse = (destination: object) =>
      streamsUnitStatsResponseSchema.safeParse({
        components: { destinations: { 'es-prod': destination }, processors: {}, sources: {} },
        meta,
      }).success;

    expect(parse({ ...noDataDestination, latency: { average: { value: null, unit: null } } })).toBe(
      false
    );
    expect(
      parse({
        ...noDataDestination,
        events: {
          ...noDataDestination.events,
          failed: {
            ...noDataDestination.events.failed,
            rate: { value: null, unit: '{item}', time_unit: null },
          },
        },
      })
    ).toBe(false);
  });

  it('parses authentication and authorization failure rates', () => {
    const rate = (value: number | null) => ({ value, unit: '{item}', time_unit: 's' });
    const parse = (failed: object) =>
      streamsUnitStatsResponseSchema.safeParse({
        components: {
          destinations: {
            'es-prod': {
              ...noDataDestination,
              events: { ...noDataDestination.events, failed },
            },
          },
          processors: {},
          sources: {},
        },
        meta,
      }).success;

    const percentage = (value: number | null) => ({ value, unit: '%' });
    const failedWith = (breakdown: object[]) => ({
      rate: rate(1.9),
      percentage: percentage(40),
      authentication: { rate: rate(0), percentage: percentage(0) },
      authorization: { rate: rate(1.9), percentage: percentage(40), breakdown },
    });
    const cause = (collection: string | null, reason: string | null) => ({
      collection,
      reason,
      rate: rate(1.9),
      percentage: percentage(40),
    });

    expect(parse(failedWith([cause('logs-generic.otel-default', 'security_exception')]))).toBe(
      true
    );
    // A failure of a whole request has a reason and no collection. A cause can also have only a collection.
    expect(parse(failedWith([cause(null, 'AccessDenied'), cause('logs-a-default', null)]))).toBe(
      true
    );
    expect(
      parse({
        rate: rate(1.9),
        percentage: percentage(40),
        authentication: { rate: rate(0), percentage: percentage(0) },
        authorization: { rate: rate(1.9), percentage: percentage(40) },
      })
    ).toBe(true);
    // A percentage with no data is null, and it keeps its unit.
    expect(parse({ ...failedWith([]), percentage: percentage(null) })).toBe(true);
    // The API always says that a collection or a reason is missing, with null.
    expect(
      parse(failedWith([{ reason: 'AccessDenied', rate: rate(1.9), percentage: percentage(40) }]))
    ).toBe(false);
    expect(
      parse(
        failedWith([
          { collection: 'logs-a-default', reason: 7, rate: rate(1.9), percentage: percentage(40) },
        ])
      )
    ).toBe(false);
    expect(parse(failedWith([{ collection: 'logs-a-default', reason: null }]))).toBe(false);
    expect(
      parse(failedWith([{ collection: 'logs-a-default', reason: null, rate: rate(1.9) }]))
    ).toBe(false);
    expect(parse({ ...failedWith([]), percentage: { value: 40 } })).toBe(false);
    expect(parse({ ...failedWith([]), percentage: undefined })).toBe(false);
    expect(
      parse({
        rate: rate(0),
        percentage: percentage(0),
        authentication: { rate: rate(0), percentage: percentage(0) },
      })
    ).toBe(false);
  });

  it('parses processor instances with a route position or none, and none when it has no data', () => {
    const stats = {
      processing_duration: { average: { value: null, unit: 's' } },
      events: {
        incoming: { rate: { value: null, unit: '{item}', time_unit: 's' } },
        failed: { rate: { value: null, unit: '{item}', time_unit: 's' } },
      },
    };
    const parse = (processor: object) =>
      streamsUnitStatsResponseSchema.safeParse({
        components: { destinations: {}, processors: { 'add-tags': processor }, sources: {} },
        meta,
      }).success;

    expect(parse({ instances: [] })).toBe(true);
    expect(
      parse({
        instances: [
          { pipeline_id: 'main', route_index: null, ...stats },
          { pipeline_id: 'main', route_index: 0, ...stats },
        ],
      })
    ).toBe(true);
    expect(parse({ instances: [{ pipeline_id: 'main', route_index: -1, ...stats }] })).toBe(false);
    expect(parse({ instances: [{ pipeline_id: 'main', route_index: 1.5, ...stats }] })).toBe(false);
    expect(parse({})).toBe(false);
  });

  it('parses a source with an accepted rate, none, and an error, and requires the sources map', () => {
    const accepted = (value: number | null) => ({
      events: { accepted: { rate: { value, unit: '{item}', time_unit: 's' } } },
    });
    const parse = (source: object) =>
      streamsUnitStatsResponseSchema.safeParse({
        components: { destinations: {}, processors: {}, sources: { 'otlp-input': source } },
        meta,
      }).success;

    expect(parse(accepted(120.5))).toBe(true);
    expect(parse(accepted(0))).toBe(true);
    expect(parse(accepted(null))).toBe(true);
    expect(parse({ ...accepted(null), error: { code: 'not_found', reason: 'Not in unit.' } })).toBe(
      true
    );
    expect(parse({})).toBe(false);
    expect(
      parse({ events: { accepted: { rate: { value: 1, unit: '{item}', time_unit: null } } } })
    ).toBe(false);
    expect(
      streamsUnitStatsResponseSchema.safeParse({
        components: { destinations: {}, processors: {} },
        meta,
      }).success
    ).toBe(false);
  });

  it('parses a component-level error with an unknown code', () => {
    expect(
      streamsUnitStatsResponseSchema.safeParse({
        components: {
          destinations: {
            'es-prod': {
              ...noDataDestination,
              error: { code: 'some_future_code', reason: 'Not in unit.' },
            },
          },
          processors: {},
          sources: {},
        },
        meta,
      }).success
    ).toBe(true);
  });

  it('parses the requests of a source, with its classes, failed statuses and series', () => {
    const requestRate = (value: number | null) => ({ value, unit: '{request}', time_unit: 's' });
    const percentage = (value: number | null) => ({ value, unit: '%' });
    const failure = (rate: number | null, share: number | null) => ({
      rate: requestRate(rate),
      percentage: percentage(share),
    });
    const sourceResult = {
      events: { accepted: { rate: { value: 0, unit: '{item}', time_unit: 's' } } },
      requests: {
        rate: requestRate(0.11),
        failed: {
          ...failure(0.011, 10),
          authentication: failure(0.0067, 6),
          authorization: failure(0, 0),
          throttled: failure(0.0033, 3),
          breakdown: [{ status_code: 401, ...failure(0.0067, 6) }],
        },
        series: {
          bucket_ms: 60000,
          unit: '{request}',
          points: [
            {
              start: '2026-10-16T12:00:00.000Z',
              total: 10,
              failed: 1,
              authentication: 1,
              authorization: 0,
              throttled: 0,
            },
          ],
        },
      },
    };
    const parse = (source: object) =>
      streamsUnitStatsResponseSchema.safeParse({
        components: { destinations: {}, processors: {}, sources: { 'otlp-input': source } },
        meta,
      }).success;

    expect(parse(sourceResult)).toBe(true);
    // A status is a whole number.
    expect(
      parse({
        ...sourceResult,
        requests: {
          ...sourceResult.requests,
          failed: {
            ...sourceResult.requests.failed,
            breakdown: [{ status_code: 401.5, ...failure(1, 1) }],
          },
        },
      })
    ).toBe(false);
  });
});

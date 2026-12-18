/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';

// Stats as `UnitStatsClient` returns them, for the tests of what the copilot makes of them.

const rate = (value: number | null, unit = '{item}') => ({ value, unit, time_unit: 's' });
const percentage = (value: number | null) => ({ value, unit: '%' });
const failureClass = (value: number | null) => ({
  rate: rate(value),
  percentage: percentage(value),
});

/** A unit with one source that feeds a processed pipeline, which routes to two destinations. */
export const statsUnit: StreamsUnit.Configuration = {
  sources: [{ id: 'cash-in', name: 'Cash endpoint', type: 'otlp', supported_telemetry: ['logs'] }],
  processors: [{ id: 'drop-debug', type: 'filter', supported_telemetry: ['logs'] }],
  destinations: [
    { id: 'es-cash', name: 'Cash logs', type: 'elasticsearch', supported_telemetry: ['logs'] },
    { id: 'es-audit', type: 'elasticsearch', supported_telemetry: ['logs'] },
  ],
  pipelines: [
    {
      id: 'cash',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['cash-in'] },
        { name: 'processors', value: ['drop-debug'] },
        {
          name: 'routes',
          value: [
            { when: 'severity_text == "ERROR"', pipelines: ['audit'] },
            { destinations: ['es-cash'] },
          ],
        },
      ],
    },
    {
      id: 'audit',
      supported_telemetry: ['logs'],
      config: [{ name: 'destinations', value: ['es-audit'] }],
    },
  ],
};

export const sourceStats = ({
  accepted = 12.5,
  failed = 0,
  authentication = 0,
  authorization = 0,
  throttled = 0,
}: {
  accepted?: number | null;
  failed?: number | null;
  authentication?: number | null;
  authorization?: number | null;
  throttled?: number | null;
} = {}): StreamsUnit.StatsSourceResult => ({
  events: { accepted: { rate: rate(accepted) } },
  requests: {
    rate: rate(2, '{request}'),
    failed: {
      rate: rate(failed, '{request}'),
      percentage: percentage(failed === null ? null : failed * 50),
      authentication: failureClass(authentication),
      authorization: failureClass(authorization),
      throttled: failureClass(throttled),
      ...(failed ? { breakdown: [{ status_code: 401, ...failureClass(failed) }] } : {}),
    },
    series: {
      bucket_ms: 60000,
      unit: '{request}',
      points: [
        {
          start: '2026-12-15T10:00:00.000Z',
          total: 120,
          failed: 0,
          authentication: 0,
          authorization: 0,
          throttled: 0,
        },
      ],
    },
  },
});

export const processorStats = ({
  failed = null,
}: { failed?: number | null } = {}): StreamsUnit.StatsProcessorResult => ({
  instances: [
    {
      pipeline_id: 'cash',
      route_index: null,
      processing_duration: { average: { value: 0.00123456, unit: 's' } },
      events: { incoming: { rate: rate(12.5) }, failed: { rate: rate(failed) } },
    },
  ],
});

export const destinationStats = ({
  incoming = 12.5,
  failed = 0,
  authentication = 0,
  authorization = 0,
}: {
  incoming?: number | null;
  failed?: number | null;
  authentication?: number | null;
  authorization?: number | null;
} = {}): StreamsUnit.StatsDestinationResult => ({
  latency: { average: { value: 0.25, unit: 's' } },
  events: {
    incoming: {
      total: { value: incoming === null ? null : incoming * 900, unit: '{item}' },
      rate: rate(incoming),
      series: {
        bucket_ms: 60000,
        points: [{ start: '2026-12-15T10:00:00.000Z', value: 750 }],
      },
    },
    failed: {
      rate: rate(failed),
      percentage: percentage(failed === null ? null : 4.1666),
      authentication: {
        ...failureClass(authentication),
        ...(authentication
          ? {
              breakdown: [
                {
                  collection: 'logs-cash.otel-default',
                  reason: 'security_exception',
                  ...failureClass(authentication),
                },
              ],
            }
          : {}),
      },
      authorization: failureClass(authorization),
    },
  },
});

/** Stats of {@link statsUnit} with data flowing to both destinations and nothing failing. */
export const healthyStats = (
  components: Partial<StreamsUnit.StatsResponse['components']> = {}
): StreamsUnit.StatsResponse => ({
  components: {
    sources: { 'cash-in': sourceStats() },
    processors: { 'drop-debug': processorStats() },
    destinations: { 'es-cash': destinationStats(), 'es-audit': destinationStats({ incoming: 1 }) },
    ...components,
  },
  meta: { window: { start: '2026-12-15T10:00:00.000Z', end: '2026-12-15T10:15:00.000Z' } },
});

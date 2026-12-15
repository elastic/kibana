/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NO_DATA, summarizeUnitStats } from './summarize_unit_stats';
import {
  destinationStats,
  healthyStats,
  processorStats,
  sourceStats,
  statsUnit,
} from './unit_stats_fixtures';

const codesOf = (summary: ReturnType<typeof summarizeUnitStats>) =>
  summary.findings.map(({ code }) => code);

describe('summarizeUnitStats', () => {
  it('gives each component its rates with units, and no series', () => {
    const summary = summarizeUnitStats({
      unit: statsUnit,
      stats: healthyStats(),
      collections: {
        'es-cash': [
          { name: 'logs-small.otel-default', documents: 3 },
          { name: 'logs-cash.otel-default', documents: 11000 },
        ],
      },
      liveness: { state: 'up', last_seen: '2026-12-15T10:14:50.000Z' },
    });

    expect(summary.findings).toEqual([]);
    expect(summary.sources).toEqual([
      {
        id: 'cash-in',
        name: 'Cash endpoint',
        type: 'otlp',
        accepted: '12.5 item/s',
        requests: {
          rate: '2 request/s',
          failed: '0 request/s',
          failed_share: '0%',
          authentication: '0 item/s',
          authorization: '0 item/s',
          throttled: '0 item/s',
        },
      },
    ]);
    expect(summary.processors).toEqual([
      {
        id: 'drop-debug',
        type: 'filter',
        runs_in: [
          {
            pipeline_id: 'cash',
            incoming: '12.5 item/s',
            failed: NO_DATA,
            average_duration: '0.00123 s',
          },
        ],
      },
    ]);
    expect(summary.destinations[0]).toEqual({
      id: 'es-cash',
      name: 'Cash logs',
      type: 'elasticsearch',
      received: '12.5 item/s',
      received_total: '11300 item',
      failed: '0 item/s',
      failed_share: '4.17%',
      authentication_failures: '0 item/s',
      authorization_failures: '0 item/s',
      average_latency: '0.25 s',
      written_to: [
        { name: 'logs-cash.otel-default', documents: 11000 },
        { name: 'logs-small.otel-default', documents: 3 },
      ],
    });
    expect(summary.destinations[1]).not.toHaveProperty('written_to');
    expect(JSON.stringify(summary)).not.toContain('points');
  });

  it('names missing data as such and never as zero', () => {
    const { sources, processors, destinations } = summarizeUnitStats({
      unit: statsUnit,
      stats: healthyStats({
        sources: { 'cash-in': sourceStats({ failed: null }) },
        destinations: { 'es-cash': destinationStats({ failed: null }) },
      }),
    });

    expect(sources[0]).toMatchObject({ requests: { failed: NO_DATA, failed_share: NO_DATA } });
    expect(processors[0].runs_in[0]).toMatchObject({ failed: NO_DATA });
    expect(destinations[0]).toMatchObject({
      received: '12.5 item/s',
      failed: NO_DATA,
      failed_share: NO_DATA,
    });
  });

  it('says once that a component reported nothing at all', () => {
    const silentSource = sourceStats({ accepted: null, failed: null });
    const { sources, destinations } = summarizeUnitStats({
      unit: statsUnit,
      stats: healthyStats({
        sources: {
          'cash-in': {
            ...silentSource,
            requests: silentSource.requests && {
              ...silentSource.requests,
              rate: { value: null, unit: '{request}', time_unit: 's' },
            },
          },
        },
        destinations: {
          'es-cash': {
            ...destinationStats({ incoming: null, failed: null }),
            latency: { average: { value: null, unit: 's' } },
          },
        },
      }),
      collections: { 'es-cash': [] },
    });

    expect(sources).toEqual([
      { id: 'cash-in', name: 'Cash endpoint', type: 'otlp', accepted: NO_DATA },
    ]);
    expect(destinations).toEqual([
      {
        id: 'es-cash',
        name: 'Cash logs',
        type: 'elasticsearch',
        received: NO_DATA,
        written_to: [],
      },
    ]);
  });

  it('summarizes only the components the stats hold, and passes on why one could not be read', () => {
    const { sources, processors, destinations } = summarizeUnitStats({
      unit: statsUnit,
      stats: healthyStats({
        sources: {},
        processors: {},
        destinations: {
          'es-audit': {
            ...destinationStats(),
            error: { code: 'search_failed', reason: 'The failure rates could not be read.' },
          },
        },
      }),
    });

    expect(sources).toEqual([]);
    expect(processors).toEqual([]);
    expect(destinations).toEqual([
      expect.objectContaining({ id: 'es-audit', error: 'The failure rates could not be read.' }),
    ]);
  });

  describe('findings', () => {
    it('says the unit is down, with its last heartbeat', () => {
      const { findings } = summarizeUnitStats({
        unit: statsUnit,
        stats: healthyStats(),
        liveness: { state: 'down', last_seen: '2026-12-15T09:00:00.000Z' },
      });

      expect(findings).toEqual([
        {
          code: 'unit_down',
          severity: 'problem',
          message: expect.stringContaining('2026-12-15T09:00:00.000Z'),
          components: [],
        },
      ]);
    });

    it('notes a unit without a heartbeat and does not call it a problem', () => {
      const { findings } = summarizeUnitStats({
        unit: statsUnit,
        stats: healthyStats(),
        liveness: { state: 'no_heartbeat', last_seen: null },
      });

      expect(findings).toEqual([
        expect.objectContaining({ code: 'no_heartbeat', severity: 'note' }),
      ]);
    });

    it('points at a destination its source feeds through another pipeline and that receives nothing', () => {
      const { findings } = summarizeUnitStats({
        unit: statsUnit,
        stats: healthyStats({
          destinations: {
            'es-cash': destinationStats(),
            'es-audit': destinationStats({ incoming: 0 }),
          },
        }),
      });

      expect(findings).toEqual([
        {
          code: 'nothing_reaches_destination',
          severity: 'note',
          message: expect.stringContaining('"Cash endpoint" (cash-in) accepts 12.5 item/s'),
          components: [
            { kind: 'source', id: 'cash-in' },
            { kind: 'destination', id: 'es-audit' },
          ],
        },
      ]);
    });

    it('does not blame a destination the source does not feed', () => {
      const { findings } = summarizeUnitStats({
        unit: {
          ...statsUnit,
          pipelines: [
            {
              id: 'cash',
              supported_telemetry: ['logs'],
              config: [
                { name: 'sources', value: ['cash-in'] },
                { name: 'destinations', value: ['es-cash'] },
              ],
            },
          ],
        },
        stats: healthyStats({
          destinations: {
            'es-cash': destinationStats(),
            'es-audit': destinationStats({ incoming: null }),
          },
        }),
      });

      expect(findings).toEqual([]);
    });

    it('survives pipelines that hand over to each other', () => {
      const loop = (id: string, next: string) => ({
        id,
        supported_telemetry: ['logs' as const],
        config: [
          { name: 'sources' as const, value: ['cash-in'] },
          { name: 'routes' as const, value: [{ pipelines: [next] }] },
        ],
      });

      const { findings } = summarizeUnitStats({
        unit: { ...statsUnit, pipelines: [loop('first', 'second'), loop('second', 'first')] },
        stats: healthyStats(),
      });

      expect(findings).toEqual([]);
    });

    it('tells a source that reported nothing from one that refused everything', () => {
      const silent = summarizeUnitStats({
        unit: statsUnit,
        stats: healthyStats({ sources: { 'cash-in': sourceStats({ accepted: null }) } }),
      });
      const refusing = summarizeUnitStats({
        unit: statsUnit,
        stats: healthyStats({ sources: { 'cash-in': sourceStats({ accepted: 0 }) } }),
      });

      expect(codesOf(silent)).toEqual(['source_receives_nothing']);
      expect(silent.findings[0]).toMatchObject({
        severity: 'note',
        message: expect.stringContaining('reported nothing'),
      });
      expect(refusing.findings[0].message).toContain('accepted none');
    });

    it('names the classes of failed requests of a source', () => {
      const { findings } = summarizeUnitStats({
        unit: statsUnit,
        stats: healthyStats({
          sources: { 'cash-in': sourceStats({ failed: 1, authentication: 0.75, throttled: 0.25 }) },
        }),
      });

      expect(findings).toEqual([
        {
          code: 'source_requests_failing',
          severity: 'problem',
          message: expect.stringMatching(
            /fails 1 request\/s .*\(50%\): authentication \(401\) 0\.75 item\/s, throttled \(429\) 0\.25 item\/s/
          ),
          components: [{ kind: 'source', id: 'cash-in' }],
        },
      ]);
    });

    it('points at a processor that fails records, with where', () => {
      const { findings } = summarizeUnitStats({
        unit: statsUnit,
        stats: healthyStats({ processors: { 'drop-debug': processorStats({ failed: 0.5 }) } }),
      });

      expect(findings).toEqual([
        {
          code: 'processor_failing',
          severity: 'problem',
          message: 'Processor "drop-debug" (filter) fails records: 0.5 item/s in pipeline "cash".',
          components: [{ kind: 'processor', id: 'drop-debug' }],
        },
      ]);
    });

    it('says a destination is refused for its credentials, with the top causes beside it', () => {
      const summary = summarizeUnitStats({
        unit: statsUnit,
        stats: healthyStats({
          destinations: {
            'es-cash': destinationStats({ failed: 3, authentication: 3 }),
            'es-audit': destinationStats({ incoming: 1 }),
          },
        }),
      });

      expect(summary.findings).toEqual([
        {
          code: 'destination_refuses_credentials',
          severity: 'problem',
          message: expect.stringContaining('authentication (401) 3 item/s'),
          components: [{ kind: 'destination', id: 'es-cash' }],
        },
      ]);
      expect(summary.destinations[0].top_failure_causes).toEqual([
        { collection: 'logs-cash.otel-default', reason: 'security_exception', rate: '3 item/s' },
      ]);
    });

    it('says a destination fails when it is not for its credentials', () => {
      const { findings } = summarizeUnitStats({
        unit: statsUnit,
        stats: healthyStats({
          destinations: {
            'es-cash': destinationStats({ failed: 0.5 }),
            'es-audit': destinationStats({ incoming: 1 }),
          },
        }),
      });

      expect(findings).toEqual([
        {
          code: 'destination_failing',
          severity: 'problem',
          message:
            'Destination "Cash logs" (es-cash) fails 0.5 item/s (4.17% of what it receives).',
          components: [{ kind: 'destination', id: 'es-cash' }],
        },
      ]);
    });

    it('finds nothing in a component whose stats could not be read', () => {
      const { findings } = summarizeUnitStats({
        unit: statsUnit,
        stats: healthyStats({
          destinations: {
            'es-cash': destinationStats(),
            'es-audit': {
              ...destinationStats({ incoming: null }),
              error: { code: 'search_failed', reason: 'Could not be read.' },
            },
          },
        }),
      });

      expect(findings).toEqual([]);
    });
  });
});

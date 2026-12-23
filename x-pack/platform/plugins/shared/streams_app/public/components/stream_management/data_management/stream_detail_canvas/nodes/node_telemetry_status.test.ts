/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { STATS_FIXTURE_RESPONSES } from '../../../../../services/unit_stats_client/fixture_unit_stats_client';
import {
  EMPTY_DESTINATION_FAILED,
  mapStatsResponse,
} from '../../../../../services/unit_stats_client/map_stats_response';
import type { DestinationStatsView } from '../../../../../services/unit_stats_client/types';
import { getDestinationTelemetryStatus } from './node_telemetry_status';

const readyDestination = (stats: Partial<DestinationStatsView>) => ({
  status: 'ready' as const,
  stats: {
    eventsRate: null,
    eventsTotal: null,
    failed: EMPTY_DESTINATION_FAILED,
    latencyAverage: null,
    series: { bucketMs: 0, points: [] },
    ...stats,
  },
});

describe('getDestinationTelemetryStatus', () => {
  it.each([
    ['a total without a rate or a latency', { eventsTotal: 5 }, 'warning'],
    [
      'a failed rate without a rate or a latency',
      {
        failed: { ...EMPTY_DESTINATION_FAILED, total: { rate: 2, unit: '{item}', percentage: 1 } },
      },
      'warning',
    ],
    ['a measured rate of zero', { eventsRate: 0 }, 'healthy'],
    ['a latency without a rate', { latencyAverage: 12 }, 'healthy'],
  ])('matches the destination node for %s', (_, stats, status) => {
    expect(getDestinationTelemetryStatus(readyDestination(stats))).toBe(status);
  });

  it('distinguishes missing stats from stale stats with and without data', () => {
    const { destinations } = mapStatsResponse(STATS_FIXTURE_RESPONSES.data, [
      { kind: 'destination', id: 'unknown' },
      { kind: 'destination', id: 'es-prod' },
    ]);

    expect(getDestinationTelemetryStatus(undefined)).toBe('unknown');
    expect(getDestinationTelemetryStatus({ ...destinations.unknown, status: 'stale' })).toBe(
      'warning'
    );
    expect(getDestinationTelemetryStatus({ ...destinations['es-prod'], status: 'stale' })).toBe(
      'healthy'
    );
  });
});

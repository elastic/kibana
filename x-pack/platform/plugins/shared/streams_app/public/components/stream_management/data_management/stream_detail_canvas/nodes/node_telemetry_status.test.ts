/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { STATS_FIXTURE_RESPONSES } from '../../../../../services/unit_stats_client/fixture_unit_stats_client';
import { mapStatsResponse } from '../../../../../services/unit_stats_client/map_stats_response';
import { getDestinationTelemetryStatus } from './node_telemetry_status';

describe('getDestinationTelemetryStatus', () => {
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { STATS_FIXTURE_RESPONSES } from '../../../../../services/unit_stats_client/fixture_unit_stats_client';
import {
  EMPTY_DESTINATION_FAILED,
  EMPTY_SOURCE_REQUESTS,
  EMPTY_SOURCE_STATS,
  mapStatsResponse,
} from '../../../../../services/unit_stats_client/map_stats_response';
import type {
  DestinationStatsView,
  MappedStatsResponse,
  SourceStatsView,
} from '../../../../../services/unit_stats_client/types';
import {
  markBatchFailed,
  mergeFetchedStats,
} from '../../../../unit_stats/state_management/stats_entries';
import { registerComponent } from '../../../../unit_stats/state_management/stats_registration';
import type { StatsBatch, StatsEntry } from '../../../../unit_stats/state_management/types';
import { getDestinationTelemetryStatus, getSourceTelemetryStatus } from './node_telemetry_status';

const unavailable = { code: 'unavailable', reason: 'Elasticsearch is unavailable' };
const refused = { rate: 0.5, unit: '{request}', percentage: 100 };

const sourceStats = (
  acceptedRate: number | null,
  requests: SourceStatsView['requests'] = EMPTY_SOURCE_REQUESTS
): SourceStatsView => ({ ...EMPTY_SOURCE_STATS, acceptedRate, requests });

const refusingRequests: SourceStatsView['requests'] = {
  rate: 0.5,
  failed: { ...EMPTY_SOURCE_REQUESTS.failed, total: refused, authentication: refused },
};

const destinationStats = (failed = EMPTY_DESTINATION_FAILED): DestinationStatsView => ({
  eventsRate: 5,
  eventsTotal: 50,
  failed,
  latencyAverage: 0.1,
  series: { bucketMs: 0, points: [] },
});

const rejectingFailed: DestinationStatsView['failed'] = {
  ...EMPTY_DESTINATION_FAILED,
  authentication: {
    rate: 1,
    unit: '{item}',
    percentage: 100,
    breakdown: [],
  },
};

describe('getSourceTelemetryStatus', () => {
  it.each<[string, StatsEntry<SourceStatsView> | undefined, string]>([
    ['no entry', undefined, 'unknown'],
    ['loading', { status: 'loading' }, 'unknown'],
    ['error', { status: 'error', error: unavailable }, 'unknown'],
    ['noData', { status: 'noData', stats: sourceStats(null) }, 'warning'],
    ['ready without stats', { status: 'ready' }, 'unknown'],
    [
      'ready with an accepted rate above 0',
      { status: 'ready', stats: sourceStats(3.7) },
      'healthy',
    ],
    [
      'stale with an accepted rate above 0',
      { status: 'stale', stats: sourceStats(3.7) },
      'healthy',
    ],
    [
      'ready, nothing accepted and authentication failures',
      { status: 'ready', stats: sourceStats(0, refusingRequests) },
      'error',
    ],
    [
      'ready, nothing accepted and no failure',
      { status: 'ready', stats: sourceStats(0) },
      'warning',
    ],
    [
      'ready with an error beside the values and nothing accepted',
      { status: 'ready', stats: sourceStats(0), error: unavailable },
      'unknown',
    ],
  ])('maps %s to %s', (_name, entry, expected) => {
    expect(getSourceTelemetryStatus(entry)).toBe(expected);
  });
});

describe('getDestinationTelemetryStatus', () => {
  it.each<[string, StatsEntry<DestinationStatsView> | undefined, string]>([
    ['no entry', undefined, 'unknown'],
    ['loading', { status: 'loading' }, 'unknown'],
    ['error', { status: 'error', error: unavailable }, 'unknown'],
    ['noData', { status: 'noData', stats: destinationStats() }, 'warning'],
    ['ready without stats', { status: 'ready' }, 'unknown'],
    ['ready without failures', { status: 'ready', stats: destinationStats() }, 'healthy'],
    ['stale without failures', { status: 'stale', stats: destinationStats() }, 'healthy'],
    [
      'ready with authentication failures',
      { status: 'ready', stats: destinationStats(rejectingFailed) },
      'error',
    ],
    [
      'stale with authentication failures',
      { status: 'stale', stats: destinationStats(rejectingFailed) },
      'error',
    ],
  ])('maps %s to %s', (_name, entry, expected) => {
    expect(getDestinationTelemetryStatus(entry)).toBe(expected);
  });
});

describe('getDestinationTelemetryStatus after a failed refresh', () => {
  const ref: StreamsUnit.StatsComponentRef = { kind: 'destination', id: 'es-prod' };
  const batch: StatsBatch = { window: { kind: 'default' }, components: [ref] };
  const empty = { destination: {}, processor: {}, source: {} };

  const staleEntry = (response: MappedStatsResponse) => {
    const registered = registerComponent(empty, ref, 'registrant');
    const fetched = mergeFetchedStats(registered, batch, response, 1000);
    return markBatchFailed(fetched, batch, 'offline').destination[ref.id].entry;
  };

  // An id the response leaves out maps to no data.
  const withoutData = () =>
    mapStatsResponse(STATS_FIXTURE_RESPONSES.data, [{ kind: 'destination', id: 'unknown' }]);
  const withData = () => mapStatsResponse(STATS_FIXTURE_RESPONSES.data, [ref]);

  it('keeps a destination without data as a warning', () => {
    const response = withoutData();
    response.destinations[ref.id] = response.destinations.unknown;
    const entry = staleEntry(response);

    expect(entry?.status).toBe('stale');
    expect(getDestinationTelemetryStatus(entry)).toBe('warning');
  });

  it('keeps a stale destination with data healthy', () => {
    const entry = staleEntry(withData());

    expect(entry?.status).toBe('stale');
    expect(getDestinationTelemetryStatus(entry)).toBe('healthy');
  });

  it('reports a stale destination with delivery failures as an error', () => {
    const response = withData();
    response.destinations[ref.id] = {
      ...response.destinations[ref.id],
      stats: destinationStats(rejectingFailed),
    };
    const entry = staleEntry(response);

    expect(entry?.status).toBe('stale');
    expect(getDestinationTelemetryStatus(entry)).toBe('error');
  });
});

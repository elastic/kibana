/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasDestinationData } from '../../../../../services/unit_stats_client/map_stats_response';
import type {
  DestinationStatsView,
  SourceStatsView,
} from '../../../../../services/unit_stats_client/types';
import type { NodeTelemetryStatus } from '../../../../../telemetry/unit_types';
import type { StatsEntry } from '../../../../unit_stats/state_management/types';
import { hasDestinationFailures } from '../../../../streams_layout/destinations/destination_failures';
import { hasSourceAuthFailures } from '../../../../streams_layout/sources/source_failures';

export const getSourceTelemetryStatus = (
  entry: StatsEntry<SourceStatsView> | undefined
): NodeTelemetryStatus => {
  if (!entry) {
    return 'unknown';
  }
  switch (entry.status) {
    case 'noData':
      return 'warning';
    case 'ready':
    case 'stale': {
      if (!entry.stats) {
        return 'unknown';
      }
      const { acceptedRate, requests } = entry.stats;
      if (acceptedRate !== null && acceptedRate > 0) {
        return 'healthy';
      }
      if (hasSourceAuthFailures(requests.failed)) {
        return 'error';
      }
      return entry.error ? 'unknown' : 'warning';
    }
    default:
      return 'unknown';
  }
};

export const getDestinationTelemetryStatus = (
  entry: StatsEntry<DestinationStatsView> | undefined
): NodeTelemetryStatus => {
  if (!entry) {
    return 'unknown';
  }
  switch (entry.status) {
    case 'noData':
      return 'warning';
    case 'ready':
    case 'stale':
      if (!entry.stats) {
        return 'unknown';
      }
      if (hasDestinationFailures(entry.stats.failed)) {
        return 'error';
      }
      return hasDestinationData(entry.stats) ? 'healthy' : 'warning';
    default:
      return 'unknown';
  }
};

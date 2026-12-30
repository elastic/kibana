/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Headers for the APM plugin's internal APIs. */
export const COMMON_HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
  Accept: 'application/json',
};

// Service map stats: a whole hour on its own day, apart from the metrics data, so every rollup
// (1m, 10m and 60m) covers the same transactions
export const SERVICE_MAP_STATS_START_DATE = '2021-10-11T00:00:00.000Z';
export const SERVICE_MAP_STATS_END_DATE = '2021-10-11T01:00:00.000Z';

export const SERVICE_MAP_STATS_FRONTEND = 'map-stats-frontend';
export const SERVICE_MAP_STATS_BACKEND = 'map-stats-backend';
export const SERVICE_MAP_STATS_WORKER = 'map-stats-worker';

/** Transactions per minute and durations, which the stats are checked against. */
export const SERVICE_MAP_STATS_DATA = {
  frontend: {
    // `GET /api`: successful and failed; `GET /other`: successful
    apiSuccessPerMinute: 2,
    apiFailurePerMinute: 1,
    otherPerMinute: 1,
    durationMs: 100,
  },
  backend: {
    // `request` is a default type, so it wins over the busier `custom` type
    requestPerMinute: 1,
    requestDurationMs: 50,
    customPerMinute: 3,
    customDurationMs: 10,
  },
  worker: {
    // No default type, so the busiest type is used
    jobPerMinute: 2,
    jobDurationMs: 200,
  },
} as const;

// Mirrors `SERVICE_GROUPING_MIN_SERVICES` in `apm/server/routes/service_map/grouping/constants.ts`.
// The Scout projects don't reference the APM plugin, so the value is duplicated here.
/** Below this many services the map is not grouped. */
export const SERVICE_GROUPING_MIN_SERVICES = 100;

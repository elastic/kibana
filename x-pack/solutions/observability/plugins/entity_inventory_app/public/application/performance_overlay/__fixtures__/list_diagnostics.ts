/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ListProbeDiagnostic,
  ListQueryDiagnostic,
  ListTimings,
} from '@kbn/entity-inventory-plugin/common';

const STATS = {
  documentsFound: 1500,
  valuesLoaded: 4200,
  rowsEmitted: 3100,
  cpuNanos: 12_345_678,
  driverNanos: 45_600_000,
  bytesRead: 2048,
  shards: { total: 3, successful: 3, skipped: 0, failed: 0 },
  isPartial: false,
};

// A request that threw carries no stats.
const NO_STATS = {
  took: null,
  documentsFound: null,
  valuesLoaded: null,
  rowsEmitted: null,
  cpuNanos: null,
  driverNanos: null,
  bytesRead: null,
  shards: null,
  isPartial: null,
};

const TRACES_FORBIDDEN =
  'security_exception: action [indices:data/read/esql] is unauthorized for user [elastic] on indices [traces-*]';

const probeEsql = (indexPattern: string): string =>
  `FROM ${indexPattern} METADATA _index_mode | FORK (...) (...) | KEEP _fork, _index_mode`;

/** A pattern with only non-time-series data: only the FROM plan runs. */
export const FROM_ONLY_PROBE: ListProbeDiagnostic = {
  indexPattern: 'logs-app',
  esql: probeEsql('logs-app'),
  params: [],
  hasTimeSeries: false,
  hasNonTimeSeries: true,
  unmappedFields: [],
  ...NO_STATS,
  error: null,
};

export const PROBES_FIXTURE: ListProbeDiagnostic[] = [
  {
    ...STATS,
    indexPattern: 'metrics-*',
    esql: probeEsql('metrics-*'),
    params: [],
    hasTimeSeries: true,
    hasNonTimeSeries: true,
    unmappedFields: [],
    took: 3,
    error: null,
  },
  {
    indexPattern: 'traces-*',
    esql: probeEsql('traces-*'),
    params: [],
    hasTimeSeries: null,
    hasNonTimeSeries: null,
    unmappedFields: null,
    ...NO_STATS,
    error: { kind: 'failed', status: 403, reason: TRACES_FORBIDDEN },
  },
  FROM_ONLY_PROBE,
  {
    indexPattern: 'metrics-tsds-*',
    esql: probeEsql('metrics-tsds-*'),
    params: [],
    hasTimeSeries: true,
    hasNonTimeSeries: false,
    unmappedFields: [],
    ...NO_STATS,
    error: null,
  },
  {
    indexPattern: 'logs-missing-*',
    esql: probeEsql('logs-missing-*'),
    params: [],
    hasTimeSeries: false,
    hasNonTimeSeries: false,
    unmappedFields: ['@timestamp'],
    ...NO_STATS,
    error: null,
  },
];

export const QUERIES_FIXTURE: ListQueryDiagnostic[] = [
  {
    ...STATS,
    indexPattern: 'metrics-*',
    engine: 'TS',
    esql: 'TS metrics-* | STATS BY host.name',
    params: [{ from: '2026-11-19T10:00:00.000Z' }],
    rowCount: 120,
    took: 38,
    error: null,
  },
  {
    indexPattern: 'logs-*',
    engine: 'FROM',
    esql: 'FROM logs-* | STATS BY host.name',
    params: [],
    rowCount: 0,
    took: null,
    documentsFound: null,
    valuesLoaded: null,
    rowsEmitted: null,
    cpuNanos: null,
    driverNanos: null,
    bytesRead: null,
    shards: null,
    isPartial: null,
    error: { kind: 'failed', status: 400, reason: 'Unknown column [host.name]' },
  },
];

export const TIMINGS_FIXTURE: ListTimings = {
  definitionMs: 0.42,
  planningMs: 6.1,
  probesMs: 4.4,
  queriesMs: 42.3,
  processingMs: 3.2,
  totalMs: 52.02,
};

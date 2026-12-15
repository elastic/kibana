/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Test-only list scenarios (truncated, failing sources, empty) over the fixture rows. Nothing in
 * the app imports this file, so it stays out of the plugin bundle.
 */

import type {
  AlertCounts,
  ListProbeDiagnostic,
  ListQueryDiagnostic,
  ListResponse,
  SourceError,
} from '@kbn/entity-inventory-plugin/common';
import type { EntityInventoryApiClient } from '../inventory_api/client';
import {
  buildAlertCountsFixture,
  buildAlertCountsV2Fixture,
  LIST_FIXTURES_BY_TYPE,
  NORMAL_ROW_COUNT,
} from './inventory_data';
import { createFixtureEntityInventoryApiClient, throwIfAborted } from './inventory_client';

/** The list scenarios the scenario client can return. */
export type FixtureScenario =
  | 'normal'
  | 'truncated'
  | 'withDiagnostics'
  | 'withUnsupportedMetrics'
  | 'partialSources'
  | 'empty'
  | 'allSourcesFailed';

const TRUNCATED_ROW_COUNT = 250;

const SYSTEM_PATTERN = 'metrics-system.*-*';
const OTEL_PATTERN = 'metrics-hostmetricsreceiver.otel-*';

const NO_STATS = {
  took: null,
  documentsFound: null,
  valuesLoaded: null,
  rowsEmitted: null,
  cpuNanos: null,
  driverNanos: null,
  bytesRead: null,
  shards: null,
};

const probe = (
  indexPattern: string,
  error: SourceError | null = null,
  isPartial = false
): ListProbeDiagnostic => ({
  indexPattern,
  esql: `TS ${indexPattern} | LIMIT 1`,
  params: [],
  outcome: error ? 'failed' : 'no_time_series',
  ...NO_STATS,
  isPartial: error ? null : isPartial,
  error,
});

const query = (
  indexPattern: string,
  { isPartial = false, error = null }: Partial<Pick<ListQueryDiagnostic, 'isPartial' | 'error'>>
): ListQueryDiagnostic => ({
  indexPattern,
  engine: 'FROM',
  esql: `FROM ${indexPattern}`,
  params: [],
  rowCount: 0,
  ...NO_STATS,
  isPartial,
  error,
});

// The OpenTelemetry source's probe fails, so it runs no query; only the system source's runs.
const PROBES = [
  probe(SYSTEM_PATTERN),
  probe(OTEL_PATTERN, {
    kind: 'failed',
    status: null,
    reason: 'timeout: the query did not complete in time',
  }),
];

const UNAVAILABLE_COLUMNS = [
  {
    indexPattern: OTEL_PATTERN,
    column: 'k8s.cluster.name',
    field: 'k8s.cluster.name',
  },
];

const UNSUPPORTED_METRICS = [
  {
    indexPattern: 'metrics-system.network-*',
    engine: 'FROM' as const,
    column: 'network_bytes',
    field: 'host.network.bytes',
    agg: 'sum_rate' as const,
  },
];

/** Builds the list response of `type` for `scenario`, or `undefined` for an unknown type. */
export const buildScenarioListResponse = (
  type: string,
  scenario: FixtureScenario
): ListResponse | undefined => {
  const fixture = LIST_FIXTURES_BY_TYPE[type];
  if (!fixture) {
    return undefined;
  }
  const { columns, buildRows } = fixture;
  const base = {
    columns,
    provenance: {},
    queries: [],
    probes: [],
    timings: {
      definitionMs: 0,
      planningMs: 0,
      probesMs: 0,
      queriesMs: 0,
      processingMs: 0,
      totalMs: 0,
    },
    unavailableColumns: [],
    unsupportedMetrics: [],
  };

  switch (scenario) {
    case 'truncated':
      return { ...base, rows: buildRows(TRUNCATED_ROW_COUNT), truncated: true };
    case 'withDiagnostics': {
      const rows = buildRows(NORMAL_ROW_COUNT);
      return {
        ...base,
        rows,
        truncated: false,
        probes: PROBES,
        queries: [query(SYSTEM_PATTERN, { isPartial: true })],
        unavailableColumns: UNAVAILABLE_COLUMNS,
      };
    }
    case 'withUnsupportedMetrics': {
      const rows = buildRows(NORMAL_ROW_COUNT);
      return {
        ...base,
        rows,
        truncated: false,
        unsupportedMetrics: UNSUPPORTED_METRICS,
      };
    }
    case 'partialSources':
      // A partial probe, and a query that is both partial and unusable. The system source's query
      // is usable, so it accounts for the rows.
      return {
        ...base,
        rows: buildRows(NORMAL_ROW_COUNT),
        truncated: false,
        probes: [probe(SYSTEM_PATTERN, null, true)],
        queries: [
          { ...query(SYSTEM_PATTERN, {}), rowCount: NORMAL_ROW_COUNT },
          query(OTEL_PATTERN, {
            isPartial: true,
            error: {
              kind: 'unusable',
              status: null,
              reason: 'no readable index behind the pattern maps @timestamp',
            },
          }),
        ],
      };
    case 'empty':
      return { ...base, rows: [], truncated: false };
    case 'allSourcesFailed':
      return {
        ...base,
        rows: [],
        truncated: false,
        probes: PROBES,
        queries: [
          query(SYSTEM_PATTERN, {
            isPartial: null,
            error: {
              kind: 'failed',
              status: 403,
              reason: 'security_exception: action [indices:data/read/esql] is unauthorized',
            },
          }),
        ],
      };
    case 'normal': {
      const rows = buildRows(NORMAL_ROW_COUNT);
      return { ...base, rows, truncated: false };
    }
  }
};

/**
 * The alert counts a list response carries when the request asks for them: the classic counts
 * only, as on a stack without alerting v2, or the counts of both systems, one of which may fail.
 */
export type AlertCountsScenario = 'classicOnly' | 'bothSystems' | 'v2Failed' | 'classicFailed';

const failedAlertCounts = (indexPattern: string): AlertCounts => ({
  byEntityId: {},
  inMaintenanceByEntityId: {},
  query: null,
  errors: [{ indexPattern, kind: 'failed', status: 500, reason: 'circuit_breaking_exception' }],
});

/** Builds the alert counts of `rows` for `scenario`. */
export const buildScenarioAlertCounts = (
  rows: ListResponse['rows'],
  scenario: AlertCountsScenario
): Pick<ListResponse, 'alertCounts' | 'alertCountsV2'> => {
  switch (scenario) {
    case 'classicOnly':
      return { alertCounts: buildAlertCountsFixture(rows) };
    case 'bothSystems':
      return {
        alertCounts: buildAlertCountsFixture(rows),
        alertCountsV2: buildAlertCountsV2Fixture(rows),
      };
    case 'v2Failed':
      return {
        alertCounts: buildAlertCountsFixture(rows),
        alertCountsV2: failedAlertCounts('.rule-events'),
      };
    case 'classicFailed':
      return {
        alertCounts: failedAlertCounts('.alerts-*'),
        alertCountsV2: buildAlertCountsV2Fixture(rows),
      };
  }
};

export interface ScenarioEntityInventoryApiClientOptions {
  /** The list response returned for every known type. Defaults to `normal`. */
  scenario?: FixtureScenario;
  /** The alert counts of a list response, when the request asks for them. Defaults to `classicOnly`. */
  alertCounts?: AlertCountsScenario;
  /** When set, every list request rejects with this error. */
  failWith?: Error;
}

/** The fixture client with a chosen list scenario, or with every list request failing. */
export const createScenarioEntityInventoryApiClient = ({
  scenario = 'normal',
  alertCounts = 'classicOnly',
  failWith,
}: ScenarioEntityInventoryApiClientOptions = {}): EntityInventoryApiClient => ({
  ...createFixtureEntityInventoryApiClient(),
  getEntities: async (type, request, { signal }) => {
    throwIfAborted(signal);
    if (failWith) {
      throw failWith;
    }
    const response = buildScenarioListResponse(type, scenario);
    if (!response) {
      throw new Error(`Entity type "${type}" not found`);
    }
    return request.includeAlertCounts
      ? { ...response, ...buildScenarioAlertCounts(response.rows, alertCounts) }
      : response;
  },
});

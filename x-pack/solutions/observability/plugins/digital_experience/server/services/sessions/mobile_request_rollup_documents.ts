/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { compact, maxBy } from 'lodash';
import { parseSamplePayload } from '../../../common/mobile/network';
import { numberOr, stringOrNull } from '../../lib/helpers/values';
import { ROLLUP_KEY_COLUMNS } from './mobile_request_rollup_queries';
import type { MobileRequestRollupDocument, MobileRequestSample } from './mobile_requests_index';
import type { PlacedDocument } from './sessions_platforms';
import { hashedDocumentId, type EsqlRow } from './summary_documents';

/** A rollup with where it goes. */
export interface MobileRequestRollup extends PlacedDocument {
  document: MobileRequestRollupDocument;
}

/** The rollup query's columns that add up over a key's rows, each into its document field. */
const COUNTERS = [
  'count',
  'with_outcome',
  'successes',
  'redirects',
  'client_errors',
  'server_errors',
  'network_failures',
  'raw_spans',
] as const satisfies ReadonlyArray<keyof MobileRequestRollupDocument>;

type Counters = Record<(typeof COUNTERS)[number], number>;

/** A rollup's id, from its key and window, so rolling a window up again overwrites it. */
export const rollupDocumentId = (row: EsqlRow): string =>
  hashedDocumentId(ROLLUP_KEY_COLUMNS.map((column) => stringOrNull(row[column])));

/** The sample request of a `TOP` payload and its duration, `null` when either is malformed. */
const sampleOf = (
  payload: EsqlRow[string],
  durationMs: EsqlRow[string]
): MobileRequestSample | null => {
  const text = stringOrNull(payload);
  const duration = numberOr(durationMs, NaN);
  const parsed = text && Number.isFinite(duration) ? parseSamplePayload(text) : null;
  return parsed
    ? { duration_ms: duration, trace_id: parsed.traceId, start: parsed.startTime }
    : null;
};

/** The slower of two samples; the first one on a tie. */
const slower = (
  one: MobileRequestSample | null,
  other: MobileRequestSample | null
): MobileRequestSample | null => maxBy(compact([one, other]), 'duration_ms') ?? null;

/**
 * The most values a rollup's duration histogram keeps: a minute of one endpoint with more distinct
 * milliseconds is stored at fewer significant digits, its counts, time and samples still exact.
 */
export const MAX_HISTOGRAM_VALUES = 10_000;

/**
 * A rollup's duration histogram, ascending as the `histogram` field takes it, at the most
 * significant digits that fit `maxValues`, and whether that rounded it.
 */
export const toDurationHistogram = (
  histogram: ReadonlyMap<number, number>,
  maxValues: number = MAX_HISTOGRAM_VALUES
): { values: number[]; counts: number[]; rounded: boolean } => {
  let merged: ReadonlyMap<number, number> = histogram;
  for (let digits = 6; merged.size > maxValues && digits >= 1; digits--) {
    const coarser = new Map<number, number>();
    for (const [value, count] of histogram) {
      const bucket = Number(value.toPrecision(digits));
      coarser.set(bucket, (coarser.get(bucket) ?? 0) + count);
    }
    merged = coarser;
  }
  const values = [...merged.keys()].sort((a, b) => a - b);
  return {
    values,
    counts: values.map((value) => merged.get(value) ?? 0),
    rounded: merged !== histogram,
  };
};

/** What a key's rows add up to, before it becomes a document. */
interface RollupAccumulator {
  /** The first row of the key, which holds its key columns. */
  keyRow: EsqlRow;
  window: string;
  service: string;
  method: string;
  counters: Counters;
  durationSumMs: number;
  timed: number;
  /** Requests per whole millisecond of duration. */
  histogram: Map<number, number>;
  slowest: MobileRequestSample | null;
  slowestFailed: MobileRequestSample | null;
}

const newAccumulator = (
  keyRow: EsqlRow,
  window: string,
  service: string,
  method: string
): RollupAccumulator => ({
  keyRow,
  window,
  service,
  method,
  counters: {
    count: 0,
    with_outcome: 0,
    successes: 0,
    redirects: 0,
    client_errors: 0,
    server_errors: 0,
    network_failures: 0,
    raw_spans: 0,
  },
  durationSumMs: 0,
  timed: 0,
  histogram: new Map(),
  slowest: null,
  slowestFailed: null,
});

const addRow = (rollup: RollupAccumulator, row: EsqlRow): void => {
  for (const counter of COUNTERS) {
    rollup.counters[counter] += numberOr(row[counter], 0);
  }
  const timed = numberOr(row.timed, 0);
  rollup.durationSumMs += numberOr(row.sum_ms, 0);
  rollup.timed += timed;
  const ms = numberOr(row.ms, NaN);
  if (timed > 0 && Number.isFinite(ms)) {
    rollup.histogram.set(ms, (rollup.histogram.get(ms) ?? 0) + timed);
  }
  rollup.slowest = slower(rollup.slowest, sampleOf(row.slowest_sample, row.slowest_ms));
  rollup.slowestFailed = slower(
    rollup.slowestFailed,
    sampleOf(row.slowest_failed_sample, row.slowest_failed_ms)
  );
};

const toRollupDocument = (
  rollup: RollupAccumulator,
  generation: number,
  maxHistogramValues: number
): MobileRequestRollupDocument => {
  const { keyRow, window, service, method, counters, durationSumMs, timed, histogram } = rollup;
  const { values, counts, rounded } = toDurationHistogram(histogram, maxHistogramValues);
  return {
    '@timestamp': window,
    service: { name: service },
    environment: stringOrNull(keyRow.environment),
    environment_name: stringOrNull(keyRow.environment_name),
    os: { name: stringOrNull(keyRow.os_name) },
    release: stringOrNull(keyRow.release),
    http: { method },
    host: stringOrNull(keyRow.host),
    endpoint: stringOrNull(keyRow.endpoint),
    network: {
      connection_type: stringOrNull(keyRow.connection_type),
      carrier: stringOrNull(keyRow.carrier),
    },
    ...counters,
    duration: {
      sum_ms: durationSumMs,
      count: timed,
      histogram: { values, counts },
      histogram_rounded: rounded,
    },
    slowest: rollup.slowest,
    slowest_failed: rollup.slowestFailed,
    generation,
  };
};

/**
 * One rollup per key and window of the rollup query's rows, which come one per millisecond of
 * duration and must hold every row of each of their keys: their counts add up, their milliseconds
 * make the duration histogram, and the slowest of their samples is the window's. Every rollup
 * carries the `generation` of the rebuild writing it. Rows without a service, method or window are
 * skipped.
 */
export const toMobileRequestRollups = (
  rows: readonly EsqlRow[],
  {
    generation = 0,
    maxHistogramValues = MAX_HISTOGRAM_VALUES,
  }: { generation?: number; maxHistogramValues?: number } = {}
): MobileRequestRollup[] => {
  const rollups = new Map<string, RollupAccumulator>();
  for (const row of rows) {
    const window = stringOrNull(row.window_start);
    const service = stringOrNull(row.service);
    const method = stringOrNull(row.method);
    if (!window || !service || !method) {
      continue;
    }
    const id = rollupDocumentId(row);
    const rollup = rollups.get(id) ?? newAccumulator(row, window, service, method);
    rollups.set(id, rollup);
    addRow(rollup, row);
  }

  return [...rollups].map(([id, rollup]) => ({
    document: toRollupDocument(rollup, generation, maxHistogramValues),
    placement: { _id: id, start: rollup.window, end: rollup.window },
  }));
};

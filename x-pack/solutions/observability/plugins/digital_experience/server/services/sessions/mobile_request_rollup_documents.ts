/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { numberOr, stringOrNull } from '../../lib/helpers/values';
import { ROLLUP_KEY_COLUMNS, ROLLUP_SAMPLE_SEPARATOR } from './mobile_request_rollup_queries';
import type { MobileRequestRollupDocument, MobileRequestSample } from './mobile_requests_index';
import type { PlacedDocument } from './sessions_platforms';
import type { EsqlRow } from './summary_documents';

/** A rollup with where it goes. */
export interface MobileRequestRollup extends PlacedDocument {
  document: MobileRequestRollupDocument;
}

const COUNTERS = [
  'count',
  'with_outcome',
  'successes',
  'redirects',
  'client_errors',
  'server_errors',
  'network_failures',
  'raw_spans',
] as const;

/**
 * A rollup's id: a hash of its key and window, so rolling a window up again overwrites it, and a
 * long endpoint can't take the id past Elasticsearch's 512 bytes.
 */
export const rollupDocumentId = (row: EsqlRow): string =>
  createHash('sha256')
    .update(JSON.stringify(ROLLUP_KEY_COLUMNS.map((column) => stringOrNull(row[column]))))
    .digest('base64url');

/** The sample request of a `TOP` payload: its start, then its trace id. */
const sampleOf = (payload: unknown, durationMs: unknown): MobileRequestSample | null => {
  const text = stringOrNull(payload);
  const separatorAt = text?.indexOf(ROLLUP_SAMPLE_SEPARATOR) ?? -1;
  const duration = numberOr(durationMs, NaN);
  if (!text || separatorAt < 0 || Number.isNaN(duration)) {
    return null;
  }
  const start = new Date(text.slice(0, separatorAt));
  const traceId = text.slice(separatorAt + ROLLUP_SAMPLE_SEPARATOR.length);
  return traceId && !Number.isNaN(start.getTime())
    ? { duration_ms: duration, trace_id: traceId, start: start.toISOString() }
    : null;
};

const slower = (
  one: MobileRequestSample | null,
  other: MobileRequestSample | null
): MobileRequestSample | null =>
  !one || (other && other.duration_ms > one.duration_ms) ? other : one;

/**
 * The most values a rollup's duration histogram keeps: a minute of one endpoint with more distinct
 * milliseconds is stored at fewer significant digits, its counts, time and samples still exact.
 */
export const MAX_HISTOGRAM_VALUES = 10_000;

/** `value` rounded to `digits` significant digits. */
const toSignificant = (value: number, digits: number): number => {
  if (value === 0) {
    return 0;
  }
  const scale = 10 ** Math.max(0, Math.floor(Math.log10(Math.abs(value))) + 1 - digits);
  return Math.round(value / scale) * scale;
};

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
      const bucket = toSignificant(value, digits);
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

const emptyDocument = (
  row: EsqlRow,
  window: string,
  service: string,
  method: string,
  generation: number
): MobileRequestRollupDocument => ({
  '@timestamp': window,
  service: { name: service },
  environment: stringOrNull(row.environment),
  environment_name: stringOrNull(row.environment_name),
  os: { name: stringOrNull(row.os_name) },
  release: stringOrNull(row.release),
  http: { method },
  host: stringOrNull(row.host),
  endpoint: stringOrNull(row.endpoint),
  network: {
    connection_type: stringOrNull(row.connection_type),
    carrier: stringOrNull(row.carrier),
  },
  count: 0,
  with_outcome: 0,
  successes: 0,
  redirects: 0,
  client_errors: 0,
  server_errors: 0,
  network_failures: 0,
  duration: {
    sum_ms: 0,
    count: 0,
    histogram: { values: [], counts: [] },
    histogram_rounded: false,
  },
  slowest: null,
  slowest_failed: null,
  raw_spans: 0,
  generation,
});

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
  const rollups = new Map<
    string,
    { document: MobileRequestRollupDocument; histogram: Map<number, number> }
  >();
  for (const row of rows) {
    const window = stringOrNull(row.window_start);
    const service = stringOrNull(row.service);
    const method = stringOrNull(row.method);
    if (!window || !service || !method) {
      continue;
    }
    const id = rollupDocumentId(row);
    let rollup = rollups.get(id);
    if (!rollup) {
      rollup = {
        histogram: new Map(),
        document: emptyDocument(row, window, service, method, generation),
      };
      rollups.set(id, rollup);
    }
    const { document, histogram } = rollup;
    for (const counter of COUNTERS) {
      document[counter] += numberOr(row[counter], 0);
    }
    const timed = numberOr(row.timed, 0);
    document.duration.sum_ms += numberOr(row.sum_ms, 0);
    document.duration.count += timed;
    const ms = numberOr(row.ms, NaN);
    if (timed > 0 && Number.isFinite(ms)) {
      histogram.set(ms, (histogram.get(ms) ?? 0) + timed);
    }
    document.slowest = slower(document.slowest, sampleOf(row.slowest_sample, row.slowest_ms));
    document.slowest_failed = slower(
      document.slowest_failed,
      sampleOf(row.slowest_failed_sample, row.slowest_failed_ms)
    );
  }

  return [...rollups].map(([id, { document, histogram }]) => {
    const { values, counts, rounded } = toDurationHistogram(histogram, maxHistogramValues);
    const window = document['@timestamp'];
    return {
      document: {
        ...document,
        duration: {
          ...document.duration,
          histogram: { values, counts },
          histogram_rounded: rounded,
        },
      },
      placement: { _id: id, start: window, end: window },
    };
  });
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchHit } from '@elastic/elasticsearch/lib/api/types';
import type { TraceSpan } from '@kbn/evals-common';

/** Raw shape of a span document in the traces-* indices. */
export interface TraceSpanSource {
  span_id?: string;
  parent_span_id?: string;
  trace_id?: string;
  name?: string;
  kind?: string;
  status?: { code?: string };
  '@timestamp'?: string | number;
  duration?: number;
  attributes?: Record<string, unknown>;
}

/** Ceiling on the span documents fetched by one traces-* search. */
export const MAX_SPANS_PER_TRACE_SEARCH = 10_000;

const normalizeStartTime = (timestamp?: string | number): string => {
  const value = String(timestamp ?? '').trim();
  const epoch = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!epoch) {
    return Number.isFinite(Date.parse(value)) ? value : '';
  }

  // EDOT emits epoch milliseconds with up to six extra digits. Date drops those digits.
  const [, sign, milliseconds, fraction = ''] = epoch;
  const nanos = Number(fraction.slice(0, 6).padEnd(6, '0'));
  const borrow = sign === '-' && nanos > 0;
  const date = new Date(Number(sign + milliseconds) - (borrow ? 1 : 0));
  if (!Number.isFinite(date.getTime())) {
    return '';
  }

  const iso = date.toISOString();
  const remainder = borrow ? 1_000_000 - nanos : nanos;
  return remainder ? iso.replace('Z', String(remainder).padStart(6, '0') + 'Z') : iso;
};

/** Shapes one traces-* hit into the API's span, converting OTel nanosecond durations to ms. */
export const shapeTraceSpan = (
  hit: SearchHit<TraceSpanSource>,
  fallbackTraceId: string
): TraceSpan | null => {
  const source = hit._source;
  if (!source) {
    return null;
  }

  const durationNs = source.duration ?? 0;

  return {
    span_id: source.span_id ?? hit._id ?? '',
    trace_id: source.trace_id ?? fallbackTraceId,
    parent_span_id: source.parent_span_id,
    name: source.name ?? 'unknown',
    kind: source.kind,
    status: source.status?.code,
    start_time: normalizeStartTime(source['@timestamp']),
    duration_ms: durationNs / 1_000_000,
    attributes: source.attributes ?? {},
  };
};

/** Wall-clock duration of a trace: earliest span start to latest span end. */
export const computeTraceDurationMs = (spans: TraceSpan[]): number => {
  let origin: number | undefined;
  let earliestStart = Infinity;
  let latestEnd = -Infinity;
  for (const { start_time: startTime, duration_ms: durationMs } of spans) {
    const milliseconds = Date.parse(startTime);
    if (!Number.isFinite(milliseconds)) {
      continue;
    }

    // Work relative to the first valid start so epoch-sized values don't round away nanoseconds.
    origin ??= milliseconds;
    const fraction = /\.\d{3}(\d{1,6})/.exec(startTime)?.[1];
    const offset = milliseconds - origin + (fraction ? Number(`0.${fraction}`) : 0);
    earliestStart = Math.min(earliestStart, offset);
    latestEnd = Math.max(latestEnd, offset + durationMs);
  }
  return origin === undefined ? 0 : latestEnd - earliestStart;
};

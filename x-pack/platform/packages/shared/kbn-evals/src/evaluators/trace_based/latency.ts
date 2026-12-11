/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import type { Evaluator } from '../../types';
import { createTraceBasedEvaluator, traceIdFilter } from './factory';

export function createLatencyEvaluator({
  traceEsClient,
  log,
}: {
  traceEsClient: EsClient;
  log: ToolingLog;
}): Evaluator {
  return createTraceBasedEvaluator({
    traceEsClient,
    log,
    config: {
      name: 'Latency',
      direction: 'minimize',
      coversEveryTrace: true,
      // Single-trace keeps the one-STATS shape every suite already runs. Multi-round sums each
      // trace's longest span so a short late round does not replace an earlier long one.
      buildQuery: (_traceId, traceIds) =>
        traceIds.length === 1
          ? `FROM traces-*
| WHERE ${traceIdFilter(traceIds)}
| STATS total_duration_ns = MAX(duration)
| EVAL latency_seconds = TO_DOUBLE(total_duration_ns) / 1000000000
| KEEP latency_seconds`
          : `FROM traces-*
| WHERE ${traceIdFilter(traceIds)}
| STATS trace_duration_ns = MAX(duration) BY trace.id
| STATS total_duration_ns = SUM(trace_duration_ns)
| EVAL latency_seconds = TO_DOUBLE(total_duration_ns) / 1000000000
| KEEP latency_seconds`,
      extractResult: (response) => {
        return response.values[0][0];
      },
    },
  });
}

type SpanLatencyFilter =
  | { spanName: string; spanNamePattern?: undefined; operationName?: undefined }
  /** Matched with ES|QL `LIKE`, so wildcards are `*` and `?` rather than SQL's `%` and `_`. */
  | { spanNamePattern: string; spanName?: undefined; operationName?: undefined }
  | { operationName: string; spanName?: undefined; spanNamePattern?: undefined };

export function createSpanLatencyEvaluator({
  traceEsClient,
  log,
  spanName,
  spanNamePattern,
  operationName,
}: {
  traceEsClient: EsClient;
  log: ToolingLog;
} & SpanLatencyFilter): Evaluator {
  const spanFilter = spanName
    ? `name == "${spanName}"`
    : spanNamePattern
      ? `name LIKE "${spanNamePattern}"`
      : `attributes.gen_ai.operation.name == "${operationName}"`;

  return createTraceBasedEvaluator({
    traceEsClient,
    log,
    config: {
      name: 'Latency',
      direction: 'minimize',
      coversEveryTrace: true,
      buildQuery: (_traceId, traceIds) => `FROM traces-*
| WHERE ${traceIdFilter(traceIds)} AND ${spanFilter}
| STATS total_duration_ns = SUM(duration)
| EVAL latency_seconds = TO_DOUBLE(total_duration_ns) / 1000000000
| KEEP latency_seconds`,
      extractResult: (response) => {
        return response.values[0][0];
      },
    },
  });
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { z, lazySchema } from '@kbn/zod/v4';
import { environmentSchema } from '@kbn/apm-types';
import { defineRoute } from '../types';
import { kuerySchema, rangeSchema, serviceTransactionsSchema } from '../../default_api_types';

/** The most time columns a latency map asks for, with room for the one alignment may add. */
export const TRACES_LATENCY_MAP_MAX_COLUMNS = 500;
/** The most duration rows a latency map asks for. */
export const TRACES_LATENCY_MAP_MAX_ROWS = 50;

/** The duration statistics of the traces of a range, in microseconds. */
export interface TracesLatencyMapStatsResponse {
  min: number;
  p90: number;
  p95: number;
  p99: number;
  max: number;
  /** How many traces the range has. */
  count: number;
}

export interface TracesLatencyMapCellsResponse {
  /** The cells that have traces: `xi` is the time column, `yi` the duration row, from 0. */
  cells: Array<{ xi: number; yi: number; count: number; failed: number }>;
}

export const tracesLatencyMapStatsRoute = defineRoute<TracesLatencyMapStatsResponse>()({
  endpoint: 'GET /internal/apm/traces/latency_map/stats',
  params: lazySchema(() =>
    z.object({
      query: environmentSchema
        .merge(kuerySchema)
        .merge(rangeSchema)
        .merge(serviceTransactionsSchema),
    })
  ),
});

export const tracesLatencyMapCellsRoute = defineRoute<TracesLatencyMapCellsResponse>()({
  endpoint: 'POST /internal/apm/traces/latency_map/cells',
  params: lazySchema(() =>
    z.object({
      body: environmentSchema
        .merge(kuerySchema)
        .merge(rangeSchema)
        .merge(serviceTransactionsSchema)
        .extend({
          /** The start of the first time column, in epoch milliseconds: a multiple of `binMs`. */
          fromMs: z.number().int().nonnegative(),
          /** The width of a time column, in milliseconds. */
          binMs: z.number().int().min(1),
          bins: z.number().int().min(1).max(TRACES_LATENCY_MAP_MAX_COLUMNS),
          /**
           * Where each duration row starts, in microseconds, ascending. The first row also
           * takes anything faster, the last anything slower.
           */
          rowEdges: z
            .array(z.number().nonnegative())
            .min(1)
            .max(TRACES_LATENCY_MAP_MAX_ROWS)
            .refine((edges) => edges.every((edge, row) => row === 0 || edge > edges[row - 1]), {
              message: 'rowEdges must be ascending',
            }),
        })
        .refine(({ fromMs, binMs }) => fromMs % binMs === 0, {
          message: 'fromMs must be a multiple of binMs',
        })
        .refine(
          ({ start, end, fromMs, binMs, bins }) => start >= fromMs && end <= fromMs + bins * binMs,
          {
            message: 'the time columns must cover the range',
          }
        ),
    })
  ),
});

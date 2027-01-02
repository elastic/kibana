/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { unifiedTracesByIdRoute } from './unified_traces_by_id';
import { unifiedTracesByIdSummaryRoute } from './unified_traces_by_id_summary';
import { unifiedTracesByIdErrorsRoute } from './unified_traces_by_id_errors';
import { unifiedTracesRootSpanRoute } from './unified_traces_root_span';
import { rootTransactionByTraceIdRoute } from './root_transaction_by_trace_id';
import { transactionByNameRoute } from './transaction_by_name';
import { transactionByIdRoute } from './transaction_by_id';
import { transactionFromTraceByIdRoute } from './transaction_from_trace_by_id';
import { spanFromTraceByIdRoute } from './span_from_trace_by_id';
import { unifiedTraceSpanRoute } from './unified_trace_span';
import { tracesRoute } from './traces';
import { tracesLatencyMapCellsRoute, tracesLatencyMapStatsRoute } from './traces_latency_map';
import { tailSamplingStatusRoute } from './tail_sampling_status';

export const tracesRouteDefinitions = {
  tracesLatencyMapStats: tracesLatencyMapStatsRoute,
  tracesLatencyMapCells: tracesLatencyMapCellsRoute,
  tailSamplingStatus: tailSamplingStatusRoute,
  unifiedTracesById: unifiedTracesByIdRoute,
  unifiedTracesByIdSummary: unifiedTracesByIdSummaryRoute,
  unifiedTracesByIdErrors: unifiedTracesByIdErrorsRoute,
  unifiedTracesRootSpan: unifiedTracesRootSpanRoute,
  rootTransactionByTraceId: rootTransactionByTraceIdRoute,
  transactionByName: transactionByNameRoute,
  transactionById: transactionByIdRoute,
  transactionFromTraceById: transactionFromTraceByIdRoute,
  spanFromTraceById: spanFromTraceByIdRoute,
  unifiedTraceSpan: unifiedTraceSpanRoute,
  traces: tracesRoute,
};

export type { UnifiedTracesByIdResponse } from './unified_traces_by_id';
export type { UnifiedTracesByIdSummaryResponse } from './unified_traces_by_id_summary';
export type { UnifiedTracesRootSpanResponse } from './unified_traces_root_span';
export type { RootTransactionByTraceIdResponse } from './root_transaction_by_trace_id';
export type { TransactionByNameResponse } from './transaction_by_name';
export type { TransactionByIdResponse } from './transaction_by_id';
export type { TransactionFromTraceByIdResponse } from './transaction_from_trace_by_id';
export type { SpanFromTraceByIdResponse } from './span_from_trace_by_id';
export type { UnifiedTraceSpanResponse } from './unified_trace_span';
export type { TopTracesPrimaryStatsResponse, BucketKey } from './traces';
export type {
  TracesLatencyMapCellsResponse,
  TracesLatencyMapStatsResponse,
} from './traces_latency_map';
export type { TailSamplingStatusResponse } from './tail_sampling_status';

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApmDataAccessPluginSetup } from '@kbn/apm-data-access-plugin/server';
import { PROCESSOR_EVENT, TELEMETRY_SDK_LANGUAGE, TRACE_ID } from '@kbn/apm-types';
import { ProcessorEvent } from '@kbn/apm-types-shared';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import { dateRangeQuery, termQuery, termsQuery } from '@kbn/es-query';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { BROWSER_SDK_LANGUAGE, OTEL_TRACES_INDEX } from '../../../common/otel_data';
import { TRACE_TIME_MARGIN_MS } from '../../../common/trace_time_margin';
import { describeError } from '../helpers/errors';
import { otelSearchDefaults } from './queries';

/** Name of the APM span that traces the search for the backend spans of browser traces. */
export const BACKEND_SPANS_SEARCH_SPAN_NAME = 'get_digital_experience_backend_spans';

/** The trace indices read where APM's own settings are not available: APM Server's and OTel's. */
export const DEFAULT_BACKEND_TRACE_INDICES = `traces-apm*,${OTEL_TRACES_INDEX}`;

const joinPatterns = (...settings: string[]): string => {
  const patterns = settings.flatMap((setting) => setting.split(','));
  return [...new Set(patterns.map((pattern) => pattern.trim()).filter(Boolean))].join(',');
};

/**
 * The indices backend services write their spans to: the transaction and span indices APM is
 * configured with, which is where APM itself reads a trace from, so what is counted here is what
 * its waterfall shows.
 */
export const getBackendTraceIndices = async (
  apmDataAccess: ApmDataAccessPluginSetup | undefined,
  savedObjectsClient: SavedObjectsClientContract
): Promise<string> => {
  if (!apmDataAccess) {
    return DEFAULT_BACKEND_TRACE_INDICES;
  }
  const { transaction, span } = await apmDataAccess.getApmIndices(savedObjectsClient);
  return joinPatterns(transaction, span);
};

/**
 * The indices APM looks a trace up in to open it: its transaction setting alone, as its trace link
 * searches transactions only, so a span in the span setting does not make a trace openable.
 */
export const getApmTransactionIndices = async (
  apmDataAccess: ApmDataAccessPluginSetup | undefined,
  savedObjectsClient: SavedObjectsClientContract
): Promise<string> => {
  if (!apmDataAccess) {
    return DEFAULT_BACKEND_TRACE_INDICES;
  }
  const { transaction } = await apmDataAccess.getApmIndices(savedObjectsClient);
  return joinPatterns(transaction);
};

/**
 * The spans of the given traces that a backend service wrote, per trace: every span and transaction
 * of a trace in the range but those of a browser SDK, which are the requests the traces start from,
 * and not the errors and metrics APM keeps next to them. `trace.id` is an alias in the OTel
 * indices, so one field reads APM Server's and OTel's spans alike. Each trace also counts its
 * transactions, which APM's trace link looks a trace up by: native OTel spans have none.
 */
export const backendSpansSearch = ({
  indices,
  traceIds,
  start,
  end,
}: {
  indices: string;
  traceIds: string[];
  start: number;
  end: number;
}) => {
  return {
    ...otelSearchDefaults(indices),
    query: {
      bool: {
        filter: [
          // Whole milliseconds, as `epoch_millis` takes only those: the end of a request is its start
          // plus its duration, which a browser measures in fractions of a millisecond.
          ...dateRangeQuery(
            Math.floor(start - TRACE_TIME_MARGIN_MS),
            Math.ceil(end + TRACE_TIME_MARGIN_MS)
          ),
          ...termsQuery(TRACE_ID, traceIds),
        ],
        must_not: [
          ...termQuery(TELEMETRY_SDK_LANGUAGE, BROWSER_SDK_LANGUAGE),
          // APM's legacy `apm-*` indices also hold errors, which carry a `trace.id` but are not in the
          // waterfall. Native OTel spans have no `processor.event`, so they are not excluded.
          ...termsQuery(PROCESSOR_EVENT, [ProcessorEvent.error, ProcessorEvent.metric]),
        ],
      },
    },
    aggs: {
      traces: {
        terms: { field: TRACE_ID, size: traceIds.length },
        aggs: {
          transactions: { filter: { term: { [PROCESSOR_EVENT]: ProcessorEvent.transaction } } },
        },
      },
    },
  };
};

/** What a backend service reported for one trace. */
export interface BackendTrace {
  /** The spans of backend services in the trace. */
  spanCount: number;
  /**
   * Whether APM can open the trace: a service reported a transaction for it, which APM's trace link
   * looks the trace up by. The spans of an OpenTelemetry SDK have none (no `processor.event`), so
   * APM lists no trace for them.
   */
  openableInApm: boolean;
}

/** What a request carries of its trace: the count, whether APM opens it, and where else to read it. */
export interface RequestBackend extends BackendTrace {
  /**
   * The indices the spans of the trace were counted in, where to read them when APM can't open the
   * trace; `null` when it can, or when no backend service wrote a span for it.
   */
  traceIndices: string | null;
}

/** The backend spans of each of the traces; a trace without any is left out of the map. */
export const getBackendTraces = async ({
  esClient,
  indices,
  traceIds,
  start,
  end,
}: {
  esClient: TracedElasticsearchClient;
  indices: string;
  traceIds: string[];
  start: number;
  end: number;
}): Promise<Map<string, BackendTrace>> => {
  if (traceIds.length === 0) {
    return new Map();
  }
  const { aggregations } = await esClient.search(
    BACKEND_SPANS_SEARCH_SPAN_NAME,
    backendSpansSearch({ indices, traceIds, start, end })
  );
  return new Map(
    (aggregations?.traces.buckets ?? []).map(({ key, doc_count: spanCount, transactions }) => [
      String(key),
      { spanCount, openableInApm: transactions.doc_count > 0 },
    ])
  );
};

/** A request of a browser, to follow into the trace it started. */
export interface TracedRequest {
  traceId: string;
  /** When the request started, as an ISO 8601 string. */
  startTime: string;
  durationMs: number;
}

/**
 * The backend spans of the traces of the requests, looked for over the time of the requests
 * themselves, widened by the margin of a trace, so a long tab range does not reach through the
 * indices of that whole time. Every trace looked for is in the map, with none when no backend
 * service wrote a span for it, and the indices it was counted in where APM can't open it. `undefined` when there is no trace to look for, and when the count
 * can't be made (no read access to the indices, or a failed search), which is logged: what the
 * count is for is on top of the requests, so they are not lost.
 */
export const getBackendTracesOfRequests = async ({
  esClient,
  getBackendIndices,
  getApmIndices,
  logger,
  requests,
  maxTraces = Infinity,
  description,
}: {
  esClient: TracedElasticsearchClient;
  /** The indices backend spans are in; read only when there is a trace to look for. */
  getBackendIndices: () => Promise<string>;
  /**
   * The indices APM looks a trace up in to open it, its transaction setting: they are the ones of
   * `getBackendIndices` alone unless that adds remote clusters, or the span setting, which APM
   * does not search for this.
   */
  getApmIndices?: () => Promise<string>;
  logger: Logger;
  requests: TracedRequest[];
  /** The most traces to look for; the requests of the others are not counted. */
  maxTraces?: number;
  /** What the traces are, for the log when they can't be counted. */
  description: string;
}): Promise<Map<string, RequestBackend> | undefined> => {
  const traceIds = [...new Set(requests.map(({ traceId }) => traceId))].slice(0, maxTraces);
  if (traceIds.length === 0) {
    return undefined;
  }

  const looked = new Set(traceIds);
  const times = requests
    .filter(({ traceId }) => looked.has(traceId))
    .map(({ startTime, durationMs }) => ({
      start: Date.parse(startTime),
      end: Date.parse(startTime) + durationMs,
    }));
  try {
    const indices = await getBackendIndices();
    const range = {
      start: Math.min(...times.map(({ start }) => start)),
      end: Math.max(...times.map(({ end }) => end)),
    };
    const found = await getBackendTraces({ esClient, indices, traceIds, ...range });

    // APM opens a trace through a transaction in the indices it is configured with, remote
    // clusters of its own included. The count also reads the remote clusters of this space, which
    // APM may not: a transaction found only there does not make the trace openable, and its spans
    // are read where they were counted, with the indices they were counted in.
    const apmIndices = getApmIndices ? await getApmIndices() : indices;
    let openable = new Set(
      traceIds.filter((traceId) => found.get(traceId)?.openableInApm === true)
    );
    if (apmIndices !== indices && openable.size > 0) {
      const inApm = await getBackendTraces({
        esClient,
        indices: apmIndices,
        traceIds: [...openable],
        ...range,
      });
      openable = new Set([...openable].filter((traceId) => inApm.get(traceId)?.openableInApm));
    }

    return new Map(
      traceIds.map((traceId) => {
        const trace = found.get(traceId);
        const openableInApm = openable.has(traceId);
        return [
          traceId,
          {
            spanCount: trace?.spanCount ?? 0,
            openableInApm,
            traceIndices: trace && !openableInApm ? indices : null,
          },
        ];
      })
    );
  } catch (error) {
    logger.warn(`Could not count the backend spans of ${description}: ${describeError(error)}`);
    return undefined;
  }
};

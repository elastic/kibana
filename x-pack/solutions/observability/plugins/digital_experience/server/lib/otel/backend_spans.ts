/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApmDataAccessPluginSetup } from '@kbn/apm-data-access-plugin/server';
import { PROCESSOR_EVENT, TELEMETRY_SDK_LANGUAGE, TRACE_ID } from '@kbn/apm-types';
import { ProcessorEvent } from '@kbn/apm-types-shared';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { dateRangeQuery, termQuery, termsQuery } from '@kbn/es-query';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { BROWSER_SDK_LANGUAGE, OTEL_TRACES_INDEX } from '../../../common/otel_data';
import { TRACE_TIME_MARGIN_MS } from '../../../common/trace_time_margin';
import { otelSearchDefaults } from './queries';

/** Name of the APM span that traces the search for the backend spans of browser traces. */
export const BACKEND_SPANS_SEARCH_SPAN_NAME = 'get_digital_experience_backend_spans';

/** The trace indices read where APM's own settings are not available: APM Server's and OTel's. */
export const DEFAULT_BACKEND_TRACE_INDICES = `traces-apm*,${OTEL_TRACES_INDEX}`;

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
  const indices = [transaction, span].flatMap((pattern) => pattern.split(','));
  return [...new Set(indices.map((index) => index.trim()).filter(Boolean))].join(',');
};

/**
 * The spans of the given traces that a backend service wrote, per trace: every span and transaction
 * of a trace in the range but those of a browser SDK, which are the requests the traces start from,
 * and not the errors and metrics APM keeps next to them. `trace.id` is an alias in the OTel
 * indices, so one field reads APM Server's and OTel's spans alike.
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
      traces: { terms: { field: TRACE_ID, size: traceIds.length } },
    },
  };
};

/** The backend spans of each of the traces; a trace without any is left out of the map. */
export const getBackendSpanCounts = async ({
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
}): Promise<Map<string, number>> => {
  if (traceIds.length === 0) {
    return new Map();
  }
  const { aggregations } = await esClient.search(
    BACKEND_SPANS_SEARCH_SPAN_NAME,
    backendSpansSearch({ indices, traceIds, start, end })
  );
  return new Map(
    (aggregations?.traces.buckets ?? []).map(({ key, doc_count: count }) => [String(key), count])
  );
};

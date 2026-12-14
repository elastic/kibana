/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ApmDataAccessPluginSetup } from '@kbn/apm-data-access-plugin/server';
import {
  PROCESSOR_EVENT,
  SERVICE_NAME,
  TELEMETRY_SDK_LANGUAGE,
  TELEMETRY_SDK_NAME,
  TRACE_ID,
} from '@kbn/apm-types';
import { ProcessorEvent } from '@kbn/apm-types-shared';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import { dateRangeQuery, termQuery, termsQuery } from '@kbn/es-query';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import {
  BROWSER_SDK_LANGUAGE,
  ELASTIC_DISTRO_NAME,
  MOBILE_OS_NAMES,
  MOBILE_SDK_NAMES,
  OS_NAME,
  OTEL_TRACES_INDEX,
  TELEMETRY_DISTRO_NAME,
} from '../../../common/otel_data';
import { MOBILE_FIELDS } from '../../../common/mobile/fields';
import { TRACE_TIME_MARGIN_MS } from '../../../common/trace_time_margin';
import { describeError } from '../helpers/errors';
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
 * One of `values` in the resource attribute as the OTel indices store it, or in its bare name,
 * which only some streams alias to it.
 */
const eitherField = (resourceField: string, bareField: string, values: readonly string[]) => ({
  bool: {
    should: [...termsQuery(resourceField, [...values]), ...termsQuery(bareField, [...values])],
    minimum_should_match: 1,
  },
});

/**
 * The spans a mobile SDK wrote for the app: its service name, and an older SDK's name or the Elastic
 * distribution on a mobile OS, as `mobileDocuments` tells mobile documents.
 */
const mobileSpansOf = (serviceName: string) => ({
  bool: {
    filter: [
      ...termQuery(SERVICE_NAME, serviceName),
      {
        bool: {
          should: [
            ...termsQuery(TELEMETRY_SDK_NAME, [...MOBILE_SDK_NAMES]),
            {
              bool: {
                filter: [
                  eitherField(MOBILE_FIELDS.distroName, TELEMETRY_DISTRO_NAME, [
                    ELASTIC_DISTRO_NAME,
                  ]),
                  eitherField(MOBILE_FIELDS.osName, OS_NAME, Object.values(MOBILE_OS_NAMES).flat()),
                ],
              },
            },
          ],
          minimum_should_match: 1,
        },
      },
    ],
  },
});

/**
 * The spans of the given traces that a backend service wrote, per trace: every span and transaction
 * of a trace in the range but those of a browser SDK, which are the requests the traces start from,
 * and not the errors and metrics APM keeps next to them. `trace.id` is an alias in the OTel
 * indices, so one field reads APM Server's and OTel's spans alike. Each trace also counts its
 * transactions, which APM's trace link looks a trace up by: native OTel spans have none.
 * A mobile app passes its own service name to leave out the spans its mobile SDK wrote instead, as
 * the languages of the mobile SDKs (`java`, `swift`) are backend languages too; a backend service
 * of the same name still counts.
 */
export const backendSpansSearch = ({
  indices,
  traceIds,
  start,
  end,
  excludeServiceName,
}: {
  indices: string;
  traceIds: string[];
  start: number;
  end: number;
  /** The mobile app whose SDK's spans are the requests, not backend spans; replaces the browser SDK exclusion. */
  excludeServiceName?: string;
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
          ...(excludeServiceName
            ? [mobileSpansOf(excludeServiceName)]
            : termQuery(TELEMETRY_SDK_LANGUAGE, BROWSER_SDK_LANGUAGE)),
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

/** The backend spans found per trace, and whether every shard and cluster searched answered. */
export interface BackendTracesResult {
  /** A trace without any found is left out. */
  traces: Map<string, BackendTrace>;
  /**
   * False when a shard failed, a cluster was skipped or the search timed out: a trace not found
   * may then have spans where they weren't searched.
   */
  complete: boolean;
}

/** Whether every shard and cluster of a search answered in time. */
const isSearchComplete = ({
  timed_out: timedOut,
  _shards: shards,
  _clusters: clusters,
}: Pick<estypes.SearchResponse, 'timed_out' | '_shards' | '_clusters'>): boolean =>
  !timedOut &&
  (shards?.failed ?? 0) === 0 &&
  (clusters?.skipped ?? 0) === 0 &&
  (clusters?.partial ?? 0) === 0 &&
  (clusters?.failed ?? 0) === 0;

/** The backend spans of each of the traces; a trace without any is left out of the map. */
export const getBackendTraces = async ({
  esClient,
  indices,
  traceIds,
  start,
  end,
  excludeServiceName,
}: {
  esClient: TracedElasticsearchClient;
  indices: string;
  traceIds: string[];
  start: number;
  end: number;
  excludeServiceName?: string;
}): Promise<BackendTracesResult> => {
  if (traceIds.length === 0) {
    return { traces: new Map(), complete: true };
  }
  const response = await esClient.search(
    BACKEND_SPANS_SEARCH_SPAN_NAME,
    backendSpansSearch({ indices, traceIds, start, end, excludeServiceName })
  );
  return {
    traces: new Map(
      (response.aggregations?.traces.buckets ?? []).map(
        ({ key, doc_count: spanCount, transactions }) => [
          String(key),
          { spanCount, openableInApm: transactions.doc_count > 0 },
        ]
      )
    ),
    complete: isSearchComplete(response),
  };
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
 * service wrote a span for it, and the indices it was counted in where APM can't open it: requests
 * read from a remote cluster's rollups (`cluster`) have their traces read in Discover on that
 * cluster, while this cluster's open in APM, whatever clusters its indices settings name.
 * A trace not found by a search that didn't reach every shard and cluster is left out, as unknown
 * rather than without spans. `undefined` when there is no trace to look for or no index to look in, when the count
 * can't be made (no read access to the indices, or a failed search), which is logged: what the
 * count is for is on top of the requests, so they are not lost.
 */
export const getBackendTracesOfRequests = async ({
  esClient,
  getBackendIndices,
  logger,
  requests,
  maxTraces = Infinity,
  description,
  excludeServiceName,
  cluster,
}: {
  esClient: TracedElasticsearchClient;
  /** The indices backend spans are in; read only when there is a trace to look for. */
  getBackendIndices: () => Promise<string>;
  logger: Logger;
  requests: TracedRequest[];
  /** The most traces to look for; the requests of the others are not counted. */
  maxTraces?: number;
  /** What the traces are, for the log when they can't be counted. */
  description: string;
  /** The service whose own spans are left out of the count, see `backendSpansSearch`. */
  excludeServiceName?: string;
  /** The remote cluster the requests were read from; unset for this cluster's requests. */
  cluster?: string;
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
    // No index to read, such as on a remote cluster the settings exclude: an empty target would
    // search every index, and the traces are unknown rather than without spans.
    if (!indices) {
      return undefined;
    }
    const { traces: found, complete } = await getBackendTraces({
      esClient,
      indices,
      traceIds,
      start: Math.min(...times.map(({ start }) => start)),
      end: Math.max(...times.map(({ end }) => end)),
      excludeServiceName,
    });
    const apmReadable = cluster === undefined;
    return new Map(
      traceIds.flatMap((traceId): Array<[string, RequestBackend]> => {
        const trace = found.get(traceId);
        if (!trace) {
          return complete
            ? [[traceId, { spanCount: 0, openableInApm: false, traceIndices: null }]]
            : [];
        }
        const openableInApm = trace.openableInApm && apmReadable;
        return [
          [
            traceId,
            {
              spanCount: trace.spanCount,
              openableInApm,
              traceIndices: openableInApm ? null : indices,
            },
          ],
        ];
      })
    );
  } catch (error) {
    logger.warn(`Could not count the backend spans of ${description}: ${describeError(error)}`);
    return undefined;
  }
};

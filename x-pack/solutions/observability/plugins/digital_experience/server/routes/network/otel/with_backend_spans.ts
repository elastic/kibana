/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { HttpRequestGroup, SampleRequest } from '../../../../common/types/network';
import { getBackendTracesOfRequests } from '../../../lib/otel/backend_spans';

/**
 * The requests with the backend spans of the trace of each sample request counted, so the Network
 * tab can say whether a trace leads anywhere. The count is on top of the requests: if it can't be
 * made (no read access to the APM indices, or a failed search), the requests come back as they are,
 * with their spans not counted, and the tab is not lost.
 */
export const withBackendSpans = async (
  requests: HttpRequestGroup[],
  {
    esClient,
    getBackendIndices,
    getApmIndices,
    logger,
  }: {
    esClient: TracedElasticsearchClient;
    /** The indices backend spans are in; read only when there is a trace to look for. */
    getBackendIndices: () => Promise<string>;
    /** The indices APM is configured to read, which decide whether it can open a trace. */
    getApmIndices?: () => Promise<string>;
    logger: Logger;
  }
): Promise<HttpRequestGroup[]> => {
  const samples = requests.flatMap(({ slowestRequest, slowestFailedRequest }) => {
    return [slowestRequest, slowestFailedRequest].flatMap((request) => (request ? [request] : []));
  });
  const traces = await getBackendTracesOfRequests({
    esClient,
    getBackendIndices,
    getApmIndices,
    logger,
    requests: samples,
    description: 'the browser traces',
  });
  if (!traces) {
    return requests;
  }

  const counted = (request: SampleRequest | null): SampleRequest | null => {
    const backend = request ? traces.get(request.traceId) : undefined;
    return request && backend
      ? {
          ...request,
          backendSpanCount: backend.spanCount,
          openableInApm: backend.openableInApm,
          traceIndices: backend.traceIndices,
        }
      : request;
  };
  return requests.map((group) => {
    return {
      ...group,
      slowestRequest: counted(group.slowestRequest),
      slowestFailedRequest: counted(group.slowestFailedRequest),
    };
  });
};

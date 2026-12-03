/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { HttpRequestGroup, SampleRequest } from '../../../../common/types/network';
import { getBackendSpanCounts } from '../../../lib/otel/backend_spans';
import { describeError } from '../../../lib/helpers/errors';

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
    logger,
    start,
    end,
  }: {
    esClient: TracedElasticsearchClient;
    /** The indices backend spans are in; read only when there is a trace to look for. */
    getBackendIndices: () => Promise<string>;
    logger: Logger;
    start: number;
    end: number;
  }
): Promise<HttpRequestGroup[]> => {
  const traceIds = [
    ...new Set(
      requests.flatMap(({ slowestRequest, slowestFailedRequest }) => {
        return [slowestRequest, slowestFailedRequest].flatMap((request) => {
          return request ? [request.traceId] : [];
        });
      })
    ),
  ];
  if (traceIds.length === 0) {
    return requests;
  }

  let counts: Map<string, number>;
  try {
    counts = await getBackendSpanCounts({
      esClient,
      indices: await getBackendIndices(),
      traceIds,
      start,
      end,
    });
  } catch (error) {
    logger.warn(`Could not count the backend spans of the browser traces: ${describeError(error)}`);
    return requests;
  }

  const counted = (request: SampleRequest | null): SampleRequest | null => {
    return request ? { ...request, backendSpanCount: counts.get(request.traceId) ?? 0 } : null;
  };
  return requests.map((group) => {
    return {
      ...group,
      slowestRequest: counted(group.slowestRequest),
      slowestFailedRequest: counted(group.slowestFailedRequest),
    };
  });
};

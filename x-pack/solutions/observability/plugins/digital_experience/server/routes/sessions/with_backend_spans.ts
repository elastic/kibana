/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type {
  SessionRequest,
  SessionTimelineEvent,
  SessionVisitsResponse,
} from '../../../common/sessions';
import { getBackendTracesOfRequests } from '../../lib/otel/backend_spans';

/**
 * The most traces looked for at once: a visit holds at most 1,000 requests and a call up to 25
 * visits, but only fetch and XHR requests have a trace, so a call rarely comes near it. The
 * requests past it are not counted.
 */
export const SESSION_BACKEND_TRACES_MAX = 2_000;

/**
 * The requests of the loaded visits with the backend spans of their traces counted, so the request
 * details can say whether a trace leads anywhere. The count is on top of the visits: if it can't be
 * made (no read access to the APM indices, or a failed search), they come back as they are, with
 * their spans not counted, and the journey is not lost.
 */
export const withBackendSpans = async (
  response: SessionVisitsResponse,
  {
    esClient,
    getBackendIndices,
    logger,
  }: {
    esClient: TracedElasticsearchClient;
    /** The indices backend spans are in; read only when there is a trace to look for. */
    getBackendIndices: () => Promise<string>;
    logger: Logger;
  }
): Promise<SessionVisitsResponse> => {
  const traced = response.visits.flatMap(({ requests }) => {
    return requests.flatMap(({ traceId, startTime, durationMs }) => {
      return traceId === null ? [] : [{ traceId, startTime, durationMs }];
    });
  });
  const traces = await getBackendTracesOfRequests({
    esClient,
    getBackendIndices,
    logger,
    requests: [
      ...traced,
      ...response.visits.flatMap(({ events }) =>
        events.flatMap(({ kind, traceId, timestamp }) =>
          traceId && (kind === 'error' || kind === 'frustration')
            ? [{ traceId, startTime: timestamp, durationMs: 0 }]
            : []
        )
      ),
    ],
    maxTraces: SESSION_BACKEND_TRACES_MAX,
    description: "the session's traces",
  });
  if (!traces) {
    return response;
  }

  const withCount = <T extends SessionRequest | SessionTimelineEvent>(request: T): T => {
    const backend = request.traceId === null ? undefined : traces.get(request.traceId);
    return backend
      ? {
          ...request,
          backendSpanCount: backend.spanCount,
          openableInApm: backend.openableInApm,
          traceIndices: backend.traceIndices,
        }
      : request;
  };
  return {
    visits: response.visits.map((visit) => ({
      ...visit,
      events: visit.events.map((event) =>
        event.kind === 'error' || event.kind === 'frustration' ? withCount(event) : event
      ),
      requests: visit.requests.map(withCount),
    })),
  };
};

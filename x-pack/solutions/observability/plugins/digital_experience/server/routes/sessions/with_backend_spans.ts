/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { SessionRequest, SessionVisitsResponse } from '../../../common/sessions';
import { getBackendSpanCounts } from '../../lib/otel/backend_spans';
import { describeError } from '../../lib/helpers/errors';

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
  const traced = response.visits
    .flatMap(({ requests }) => requests)
    .filter(({ traceId }) => traceId !== null);
  const traceIds = [...new Set(traced.map(({ traceId }) => traceId as string))].slice(
    0,
    SESSION_BACKEND_TRACES_MAX
  );
  if (traceIds.length === 0) {
    return response;
  }

  const starts = traced.map(({ startTime }) => Date.parse(startTime));
  const ends = traced.map(({ startTime, durationMs }) => Date.parse(startTime) + durationMs);
  let counts: Map<string, number>;
  try {
    counts = await getBackendSpanCounts({
      esClient,
      indices: await getBackendIndices(),
      traceIds,
      start: Math.min(...starts),
      end: Math.max(...ends),
    });
  } catch (error) {
    logger.warn(
      `Could not count the backend spans of the session's traces: ${describeError(error)}`
    );
    return response;
  }

  const counted = new Set(traceIds);
  const withCount = (request: SessionRequest): SessionRequest =>
    request.traceId !== null && counted.has(request.traceId)
      ? { ...request, backendSpanCount: counts.get(request.traceId) ?? 0 }
      : request;
  return {
    visits: response.visits.map((visit) => ({
      ...visit,
      requests: visit.requests.map(withCount),
    })),
  };
};

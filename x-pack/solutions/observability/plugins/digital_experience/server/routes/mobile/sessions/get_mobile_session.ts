/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { indicesOfSession, type DigitalExperienceIndices } from '../../../../common/indices';
import { CRASH_DELAY_MS } from '../../../../common/mobile/crash_time';
import { MOBILE_FIELDS, RESULT_COLUMNS } from '../../../../common/mobile/fields';
import {
  mobileSessionTimelineEvents,
  type MobileTimelineEventRow,
} from '../../../../common/mobile/session_events';
import {
  MOBILE_SESSION_TIMELINE_KINDS,
  MOBILE_SESSION_TIMELINE_LIMIT,
  type MobileSessionDetailResponse,
  type MobileSessionSummary,
  type MobileSessionTimelineCounts,
  type MobileSessionTimelineEvent,
} from '../../../../common/mobile/sessions';
import { runEsql } from '../../../lib/esql';
import { numberOr, stringOrNull } from '../../../lib/helpers/values';
import { getBackendTracesOfRequests } from '../../../lib/otel/backend_spans';
import { onCluster } from '../../network/otel/with_backend_spans';
import { SESSION_BACKEND_TRACES_MAX } from '../../sessions/with_backend_spans';
import { toMobileSessionSummary, type StoredMobileSessionDocument } from './list_mobile_sessions';

export interface GetMobileSessionParams {
  client: ElasticsearchClient;
  esClient: TracedElasticsearchClient;
  serviceName: string;
  sessionId: string;
  indices: DigitalExperienceIndices;
  getBackendIndices: () => Promise<string>;
  logger: Logger;
  isPartial: boolean;
}

const emptyCounts = (): MobileSessionTimelineCounts =>
  Object.fromEntries(
    MOBILE_SESSION_TIMELINE_KINDS.map((kind) => [kind, 0])
  ) as MobileSessionTimelineCounts;

export const getMobileSessionSummary = async (
  client: ElasticsearchClient,
  {
    serviceName,
    sessionId,
    indices,
  }: Pick<GetMobileSessionParams, 'serviceName' | 'sessionId' | 'indices'>
): Promise<MobileSessionSummary | null> => {
  const response = await client.search<StoredMobileSessionDocument>({
    index: indices.mobileSessions,
    ignore_unavailable: true,
    allow_no_indices: true,
    size: 1,
    query: {
      bool: {
        filter: [
          { term: { 'service.name': serviceName } },
          { term: { 'session.id': sessionId.toLowerCase() } },
        ],
      },
    },
  });

  const hit = response.hits.hits[0];
  if (!hit?._source?.session?.id || !hit._source.service?.name) {
    return null;
  }
  return toMobileSessionSummary(hit._source, hit._index);
};

const toTimelineEvent = (
  row: MobileTimelineEventRow,
  sessionStartMs: number
): MobileSessionTimelineEvent => {
  const timestamp = row.event_time;
  const timestampMs = Date.parse(timestamp);
  const offsetMs =
    Number.isFinite(timestampMs) && Number.isFinite(sessionStartMs)
      ? Math.max(0, timestampMs - sessionStartMs)
      : 0;
  const freezeKind =
    row.freeze_kind === 'anr' || row.freeze_kind === 'hang' ? row.freeze_kind : null;

  return {
    kind: row[RESULT_COLUMNS.eventKind],
    name: stringOrNull(row[RESULT_COLUMNS.name]) ?? row[RESULT_COLUMNS.eventKind],
    timestamp,
    reportedAt: stringOrNull(row[RESULT_COLUMNS.reportedAt]),
    offsetMs,
    page: stringOrNull(row[RESULT_COLUMNS.page]),
    detail: stringOrNull(row[RESULT_COLUMNS.detail]),
    stacktrace: stringOrNull(row[RESULT_COLUMNS.stacktrace]),
    traceId: stringOrNull(row[MOBILE_FIELDS.traceId]),
    spanId: stringOrNull(row[MOBILE_FIELDS.spanId]),
    statusCode: numberOr(row[RESULT_COLUMNS.statusCode], null),
    durationMs: numberOr(row[RESULT_COLUMNS.durationMs], null),
    failed: row.failed === true,
    severity: stringOrNull(row.severity),
    freezeKind,
    thresholdMs: numberOr(row[RESULT_COLUMNS.threshold], null),
    fatal:
      typeof row[RESULT_COLUMNS.fatal] === 'boolean'
        ? (row[RESULT_COLUMNS.fatal] as boolean)
        : null,
  };
};

/**
 * Fetches one mobile session summary and its chronological timeline events (including delayed
 * crash placement and backend trace span counts on HTTP requests). Returns `null` if the summary
 * does not exist.
 */
export const getMobileSession = async ({
  client,
  esClient,
  serviceName,
  sessionId,
  indices,
  getBackendIndices,
  logger,
  isPartial,
}: GetMobileSessionParams): Promise<MobileSessionDetailResponse | null> => {
  const session = await getMobileSessionSummary(client, { serviceName, sessionId, indices });
  if (!session) {
    return null;
  }

  const sessionIndices = indicesOfSession(indices, session.cluster ?? undefined);
  const endWithCrashDelay = new Date(Date.parse(session.endTime) + CRASH_DELAY_MS).toISOString();
  const rows = await runEsql<MobileTimelineEventRow>(
    esClient,
    'get_mobile_session_timeline',
    mobileSessionTimelineEvents({
      serviceName,
      sessionId: session.sessionId,
      startTime: session.startTime,
      endTime: session.endTime,
      limit: MOBILE_SESSION_TIMELINE_LIMIT,
      indices: sessionIndices,
    }),
    {
      range: {
        '@timestamp': {
          gte: session.startTime,
          lte: endWithCrashDelay,
        },
      },
    }
  );

  const eventsTruncated = rows.length > MOBILE_SESSION_TIMELINE_LIMIT;
  const sessionStartMs = Date.parse(session.startTime);
  const baseEvents = rows
    .slice(0, MOBILE_SESSION_TIMELINE_LIMIT)
    .map((row) => toTimelineEvent(row, sessionStartMs));

  const tracedRequests = baseEvents.flatMap((event) =>
    event.kind === 'request' && event.traceId
      ? [{ traceId: event.traceId, startTime: event.timestamp, durationMs: event.durationMs ?? 0 }]
      : []
  );

  const sessionCluster = session.cluster ?? undefined;
  const backendTraces =
    tracedRequests.length > 0
      ? await getBackendTracesOfRequests({
          esClient,
          getBackendIndices: sessionCluster
            ? async () => onCluster(await getBackendIndices(), sessionCluster)
            : getBackendIndices,
          logger,
          requests: tracedRequests,
          maxTraces: SESSION_BACKEND_TRACES_MAX,
          description: "the mobile session's traces",
          excludeServiceName: serviceName,
          cluster: sessionCluster,
        })
      : undefined;

  const counts = emptyCounts();
  let delayedCrashCount = 0;

  const events = baseEvents.map((event) => {
    counts[event.kind] += 1;
    if (event.kind === 'crash' && event.reportedAt) {
      delayedCrashCount += 1;
    }
    if (event.kind !== 'request' || !event.traceId || !backendTraces) {
      return event;
    }
    const backend = backendTraces.get(event.traceId);
    if (!backend) {
      return event;
    }
    return {
      ...event,
      backendSpanCount: backend.spanCount,
      openableInApm: backend.openableInApm,
      traceIndices: backend.traceIndices,
    };
  });

  return {
    session,
    events,
    eventsTruncated,
    counts,
    delayedCrashCount,
    isPartial,
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EVENT_OUTCOME,
  EXCEPTION_MESSAGE,
  EXCEPTION_TYPE,
  OTEL_EVENT_NAME,
  TELEMETRY_SDK_LANGUAGE,
  URL_FULL,
} from '@kbn/apm-types';
import type { QueryDslQueryContainer, SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { dateRangeQuery, termQuery } from '@kbn/es-query';
import { CORE_WEB_VITALS, type CoreWebVital } from '../../../common/core_web_vitals';
import {
  BROWSER_CSS_SELECTOR,
  BROWSER_NAVIGATION_SAME_DOCUMENT,
  BROWSER_SDK_LANGUAGE,
  CLICK_EVENTS,
  EVENT_DOCUMENT_LOAD,
  EVENT_EXCEPTION,
  EVENT_WEB_VITAL,
  EXCEPTION_STACKTRACE,
  FRUSTRATION_CLICK_COUNT,
  FRUSTRATION_EVENTS,
  OTEL_SPAN_NAME,
  PAGE_VIEW_EVENTS,
  WEB_VITAL_NAME,
  WEB_VITAL_VALUE,
  attributeField,
  resourceAttributeField,
} from '../../../common/otel_data';
import {
  SESSIONS_INDEX_PATTERN,
  SESSIONS_MAX_SESSION_MS,
  SESSIONS_SOURCE_INDICES,
  emptyWebVitals,
  toPagePath,
  type SessionDetailResponse,
  type SessionPageVisit,
  type SessionSummary,
  type SessionTimelineEvent,
  type SessionTimelineEventKind,
  type SessionTimelineException,
} from '../../../common/sessions';
import {
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import { totalHitsOf } from '../../lib/helpers/values';
import {
  attributeNumber,
  attributeString,
  fieldString,
  timestampMsOf,
  type OtelEventFields,
} from './event_fields';
import { toSessionSummary, type StoredSessionDocument } from './list_sessions';
import {
  REQUEST_FIELDS,
  SESSION_REQUESTS_SIZE,
  buildRequests,
  requestsQuery,
} from './session_requests';

export type { OtelEventFields } from './event_fields';

/** Max raw page views, clicks, errors and web vitals loaded for the session timeline. */
export const SESSION_TIMELINE_SIZE = 1000;

/** Events of the browser SDK, or of none: every other SDK names itself and is left out. */
export const NOT_ANOTHER_SDK: QueryDslQueryContainer = {
  bool: {
    should: [
      ...termQuery(TELEMETRY_SDK_LANGUAGE, BROWSER_SDK_LANGUAGE),
      { bool: { must_not: { exists: { field: TELEMETRY_SDK_LANGUAGE } } } },
    ],
    minimum_should_match: 1,
  },
};
/** Widens the raw event window so events just before the summary start are not cut off. */
const TIMELINE_SLACK_MS = 60_000;

const HTTP_URL = 'http.url';
const ERROR_TYPE = 'error.type';
const TARGET_XPATH = 'target_xpath';

/** The attributes the timeline shows, from the event or its resource. */
const TIMELINE_ATTRIBUTES = [
  URL_FULL,
  HTTP_URL,
  WEB_VITAL_NAME,
  WEB_VITAL_VALUE,
  EVENT_OUTCOME,
  EXCEPTION_MESSAGE,
  EXCEPTION_TYPE,
  ERROR_TYPE,
  EXCEPTION_STACKTRACE,
  BROWSER_CSS_SELECTOR,
  TARGET_XPATH,
  FRUSTRATION_CLICK_COUNT,
  BROWSER_NAVIGATION_SAME_DOCUMENT,
] as const;

/**
 * Only the fields the timeline uses, flattened by the `fields` option whatever their stored shape:
 * OTel attributes can be stored under dotted keys or as nested objects.
 */
const TIMELINE_FIELDS = [
  '@timestamp',
  OTEL_SPAN_NAME,
  OTEL_EVENT_NAME,
  'trace_id',
  'span_id',
  ...TIMELINE_ATTRIBUTES.flatMap((name) => [attributeField(name), resourceAttributeField(name)]),
];

const eventNameOf = (event: OtelEventFields): string =>
  fieldString(event, OTEL_EVENT_NAME) ?? fieldString(event, OTEL_SPAN_NAME) ?? '';

const isOneOf = (name: string, names: readonly string[]): boolean => names.includes(name);

const pageOf = (event: OtelEventFields): string | null =>
  toPagePath(attributeString(event, URL_FULL) ?? attributeString(event, HTTP_URL));

const webVitalOf = (event: OtelEventFields): { name: CoreWebVital; value: number } | null => {
  if (eventNameOf(event) !== EVENT_WEB_VITAL) {
    return null;
  }
  const name = attributeString(event, WEB_VITAL_NAME)?.toLowerCase();
  const value = attributeNumber(event, WEB_VITAL_VALUE);
  const vital = CORE_WEB_VITALS.find((candidate) => candidate === name);
  return vital && value != null ? { name: vital, value } : null;
};

/**
 * The kind of a raw event, or `null` for one the journey doesn't list. Errors are the exceptions the
 * summary's `js_error_count` counts, so the page journey and the summary above it agree; a failed
 * request is not one, and is counted separately.
 */
const classify = (event: OtelEventFields): SessionTimelineEventKind | null => {
  const name = eventNameOf(event);
  if (name === EVENT_WEB_VITAL) {
    return 'web_vital';
  }
  if (name === EVENT_EXCEPTION) {
    return 'error';
  }
  if (isOneOf(name, FRUSTRATION_EVENTS)) {
    return 'frustration';
  }
  if (isOneOf(name, CLICK_EVENTS)) {
    return 'click';
  }
  if (isOneOf(name, PAGE_VIEW_EVENTS)) {
    return 'page_view';
  }
  return null;
};

const detailOf = (kind: SessionTimelineEventKind, event: OtelEventFields): string | null => {
  switch (kind) {
    case 'error':
      return attributeString(event, EXCEPTION_MESSAGE) ?? attributeString(event, ERROR_TYPE);
    case 'click':
    case 'frustration':
      return attributeString(event, BROWSER_CSS_SELECTOR) ?? attributeString(event, TARGET_XPATH);
    case 'web_vital':
      return attributeString(event, WEB_VITAL_VALUE);
    default:
      return attributeString(event, URL_FULL) ?? attributeString(event, HTTP_URL);
  }
};

const displayNameOf = (kind: SessionTimelineEventKind, event: OtelEventFields): string => {
  if (kind === 'web_vital') {
    return attributeString(event, WEB_VITAL_NAME)?.toUpperCase() ?? 'Web vital';
  }
  if (kind === 'error') {
    return attributeString(event, EXCEPTION_TYPE) ?? 'Error';
  }
  return eventNameOf(event) || kind;
};

/** The uncaught exception a frustration signal names, as an error click does, if any. */
const exceptionOf = (event: OtelEventFields): SessionTimelineException | null => {
  const type = attributeString(event, EXCEPTION_TYPE);
  const message = attributeString(event, EXCEPTION_MESSAGE);
  if (type === null && message === null) {
    return null;
  }
  return { type, message, stacktrace: attributeString(event, EXCEPTION_STACKTRACE) };
};

const toTimelineEvent = (
  event: OtelEventFields,
  sessionStartMs: number
): SessionTimelineEvent | null => {
  const timestamp = fieldString(event, '@timestamp');
  const ms = timestamp ? Date.parse(timestamp) : NaN;
  if (!timestamp || !Number.isFinite(ms)) {
    return null;
  }
  const kind = classify(event);
  if (kind === null) {
    return null;
  }
  const exception = kind === 'frustration' ? exceptionOf(event) : null;
  return {
    kind,
    name: displayNameOf(kind, event),
    timestamp,
    offsetMs: Math.max(0, ms - sessionStartMs),
    page: pageOf(event),
    detail: detailOf(kind, event),
    clickCount: kind === 'frustration' ? attributeNumber(event, FRUSTRATION_CLICK_COUNT) : null,
    stacktrace: kind === 'error' ? attributeString(event, EXCEPTION_STACKTRACE) : null,
    traceId: fieldString(event, 'trace_id'),
    spanId: fieldString(event, 'span_id'),
    ...(exception ? { exception } : {}),
  };
};

export const buildTimeline = (
  events: OtelEventFields[],
  sessionStartMs: number
): SessionTimelineEvent[] =>
  events.flatMap((event) => toTimelineEvent(event, sessionStartMs) ?? []);

/**
 * The page view each `documentLoad` span starts, by their indices. EDOT Browser logs a page load's
 * `browser.navigation` at `DOMContentLoaded`, so without its span, whose timestamp is when the
 * navigation started, the errors the loading page throws would land on the page before it. A span
 * not followed by its page load's navigation starts none, as the summary doesn't count it, nor
 * does it take over an in-app navigation to the same page that comes after it.
 */
const pageLoadStarts = (
  events: OtelEventFields[]
): Map<number, { pageView: number; startTime: string }> => {
  const starts = new Map<number, { pageView: number; startTime: string }>();
  let nextPageView: number | undefined;
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    const startTime = fieldString(event, '@timestamp');
    if (classify(event) === 'page_view') {
      nextPageView = index;
    } else if (
      eventNameOf(event) === EVENT_DOCUMENT_LOAD &&
      startTime &&
      nextPageView !== undefined &&
      attributeString(events[nextPageView], BROWSER_NAVIGATION_SAME_DOCUMENT) === 'false' &&
      pageOf(events[nextPageView]) === pageOf(event)
    ) {
      starts.set(index, { pageView: nextPageView, startTime });
      nextPageView = undefined;
    }
  }
  return starts;
};

/** Splits the session into consecutive page visits, attributing events to the page they ran on. */
export const buildPageVisits = (
  events: OtelEventFields[],
  sessionStartMs: number,
  sessionEnd: string,
  /** The newest request record: a session can be active with nothing but background fetches. */
  latestRequestTime?: string
): SessionPageVisit[] => {
  const visits: SessionPageVisit[] = [];
  let current: SessionPageVisit | undefined;

  let lastEventTime: string | undefined;

  const close = (endTime: string) => {
    if (current) {
      current.endTime = endTime;
      current.durationMs = Math.max(0, Date.parse(endTime) - Date.parse(current.startTime)) || 0;
      visits.push(current);
    }
  };

  /**
   * The visit a web vital belongs to: the open one, unless the vital names a page of its own that
   * the visit before it was on. EDOT Browser settles LCP and INP when the page is left, so they
   * arrive after the next page view, with the URL they were measured on.
   */
  const visitOf = (page: string | null): SessionPageVisit | undefined => {
    if (!page || current?.page === page) {
      return current;
    }
    return [...visits].reverse().find((visit) => visit.page === page) ?? current;
  };

  const open = (page: string | null, url: string | null, startTime: string) => {
    close(startTime);
    current = {
      page,
      url,
      startTime,
      endTime: startTime,
      durationMs: 0,
      clickCount: 0,
      errorCount: 0,
      frustrationCount: 0,
      webVitals: emptyWebVitals(),
      load: null,
    };
  };

  const loadStarts = pageLoadStarts(events);
  const startedPageViews = new Set([...loadStarts.values()].map(({ pageView }) => pageView));

  for (const [index, event] of events.entries()) {
    const loadStart = loadStarts.get(index);
    if (loadStart) {
      const pageView = events[loadStart.pageView];
      open(pageOf(pageView), detailOf('page_view', pageView), loadStart.startTime);
      continue;
    }
    const timelineEvent = toTimelineEvent(event, sessionStartMs);
    if (!timelineEvent) {
      continue;
    }
    lastEventTime = timelineEvent.timestamp;
    const { page, kind } = timelineEvent;
    // Every page view opens a visit, so loading the same URL again is a visit of its own with its
    // own web vitals rather than being folded into the one before it, whose values it would
    // overwrite. It also keeps the visits and the summary's `page_view_count` in step, which is
    // why a page view with no URL opens one too, rather than leaving its events on the page
    // before it. Any other event only opens one when there is none, to place the events before
    // the first page view.
    if ((kind === 'page_view' && !startedPageViews.has(index)) || (page && !current)) {
      open(page, kind === 'page_view' ? timelineEvent.detail : null, timelineEvent.timestamp);
    }
    if (!current) {
      continue;
    }
    if (kind === 'click') {
      current.clickCount += 1;
    }
    if (kind === 'error') {
      current.errorCount += 1;
    }
    if (kind === 'frustration') {
      current.frustrationCount += 1;
    }
    const vital = webVitalOf(event);
    if (vital) {
      // EDOT Browser reports a final value per page; keep the latest one.
      const visit = visitOf(page);
      if (visit) {
        visit.webVitals[vital.name] = vital.value;
      }
    }
  }
  // Raw events can be newer than the summary, which is as fresh as the task's last run.
  const lastActivityMs = Math.max(
    lastEventTime ? Date.parse(lastEventTime) || -Infinity : -Infinity,
    latestRequestTime ? Date.parse(latestRequestTime) || -Infinity : -Infinity
  );
  const sessionEndMs = Date.parse(sessionEnd);
  const endsAfterSummary =
    Number.isFinite(lastActivityMs) &&
    (!Number.isFinite(sessionEndMs) || lastActivityMs > sessionEndMs);
  close(endsAfterSummary ? new Date(lastActivityMs).toISOString() : sessionEnd);
  return visits;
};

/** The summary's start time, or the first event's when the summary has none. */
const sessionStartOf = (startMs: number, events: OtelEventFields[]): number => {
  if (Number.isFinite(startMs)) {
    return startMs;
  }
  return (events[0] && timestampMsOf(events[0])) ?? 0;
};

/**
 * The event names the journey shows, from the logs or, as span names, the traces, and the page
 * load spans that start its visits.
 */
const JOURNEY_EVENT_NAMES = [
  ...PAGE_VIEW_EVENTS,
  EVENT_DOCUMENT_LOAD,
  ...CLICK_EVENTS,
  EVENT_EXCEPTION,
  EVENT_WEB_VITAL,
  ...FRUSTRATION_EVENTS,
];

/**
 * Only the events the journey shows: requests have a query of their own, so that a page that loads
 * many resources can't push the clicks and errors after it out of the timeline.
 */
const journeyQuery = (): QueryDslQueryContainer => ({
  bool: {
    should: [
      { terms: { [OTEL_EVENT_NAME]: JOURNEY_EVENT_NAMES } },
      { terms: { [OTEL_SPAN_NAME]: JOURNEY_EVENT_NAMES } },
    ],
    minimum_should_match: 1,
  },
});

/**
 * The raw events of the session: from just before its summarized start up to the longest a session
 * lasts, which also takes in the events newer than the summary.
 */
const timelineTimeRange = (startMs: number) =>
  Number.isFinite(startMs)
    ? dateRangeQuery(startMs - TIMELINE_SLACK_MS, startMs + SESSIONS_MAX_SESSION_MS)
    : [];

/** Loads a session summary and its raw events as the given (current) user. */
export const getSession = async (
  client: ElasticsearchClient,
  { serviceName, sessionId }: { serviceName: string; sessionId: string }
): Promise<SessionDetailResponse | null> => {
  const summaryResponse = await client.search<StoredSessionDocument>({
    index: SESSIONS_INDEX_PATTERN,
    ignore_unavailable: true,
    allow_no_indices: true,
    size: 1,
    sort: [{ end_time: 'desc' }],
    query: {
      bool: {
        filter: [...termQuery('service.name', serviceName), ...termQuery('session.id', sessionId)],
      },
    },
  });
  const doc = summaryResponse.hits.hits[0]?._source;
  if (!doc) {
    return null;
  }
  const session: SessionSummary = toSessionSummary(doc);
  const startMs = Date.parse(session.startTime);

  const sessionFilter = [
    ...termQuery(SOURCE_SESSION_ID_FIELD, sessionId),
    ...termQuery(SOURCE_SERVICE_NAME_FIELD, serviceName),
    // No other SDK's events: a backend sharing the service name and passing the session id
    // along would otherwise appear in the timeline. Events that name no SDK are kept, as
    // requiring the browser's would empty the whole timeline wherever the attribute is
    // dropped on the way in, rather than leave out the few events that aren't the browser's.
    NOT_ANOTHER_SDK,
    ...timelineTimeRange(startMs),
  ];
  const searchEvents = (size: number, fields: string[], query: QueryDslQueryContainer) =>
    client.search({
      index: [...SESSIONS_SOURCE_INDICES],
      ignore_unavailable: true,
      allow_no_indices: true,
      size,
      track_total_hits: size + 1,
      sort: [{ '@timestamp': 'asc' }],
      _source: false,
      fields,
      query: { bool: { filter: [...sessionFilter, query] } },
    });
  const [eventsResponse, requestsResponse] = await Promise.all([
    searchEvents(SESSION_TIMELINE_SIZE, TIMELINE_FIELDS, journeyQuery()),
    searchEvents(SESSION_REQUESTS_SIZE, REQUEST_FIELDS, requestsQuery()),
  ]);

  const fieldsOf = (response: SearchResponse): OtelEventFields[] =>
    response.hits.hits.flatMap(({ fields }) => (fields ? [fields] : []));
  const events = fieldsOf(eventsResponse);
  const timelineTruncated = totalHitsOf(eventsResponse.hits.total) > events.length;
  const requestEvents = fieldsOf(requestsResponse);
  const sessionStartMs = sessionStartOf(startMs, events);
  // A cut-off timeline ends where its last event does: a newer request record is no sign that
  // the last visit lasted until then.
  const latestRequestMs = timelineTruncated
    ? NaN
    : Math.max(...requestEvents.map((event) => timestampMsOf(event) ?? -Infinity));
  const pageVisits = buildPageVisits(
    events,
    sessionStartMs,
    session.endTime,
    Number.isFinite(latestRequestMs) ? new Date(latestRequestMs).toISOString() : undefined
  );
  const { requests: placedRequests, loads } = buildRequests(requestEvents, pageVisits);
  // The requests that started after a cut-off timeline's last event would fall back to its last
  // visit, and show on a page they were not made from. Judged by when they started, not when they
  // were reported: a page load's timings are reported after it, and belong to the visit.
  const lastEventMs = events.length > 0 ? timestampMsOf(events[events.length - 1]) : null;
  const requests =
    timelineTruncated && lastEventMs !== null
      ? placedRequests.filter(({ startTime }) => Date.parse(startTime) <= lastEventMs)
      : placedRequests;

  return {
    session,
    timeline: buildTimeline(events, sessionStartMs),
    timelineTruncated,
    pageVisits: pageVisits.map((visit, index) => ({ ...visit, load: loads.get(index) ?? null })),
    requests,
    requestsTruncated: totalHitsOf(requestsResponse.hits.total) > requestEvents.length,
  };
};

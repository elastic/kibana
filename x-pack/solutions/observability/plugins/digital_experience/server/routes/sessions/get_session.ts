/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AT_TIMESTAMP,
  EVENT_OUTCOME,
  EXCEPTION_MESSAGE,
  EXCEPTION_TYPE,
  HTTP_REQUEST_METHOD,
  OTEL_EVENT_NAME,
  TELEMETRY_SDK_LANGUAGE,
  URL_FULL,
} from '@kbn/apm-types';
import type {
  SearchSearchRequestBody,
  QueryDslQueryContainer,
  SearchRequest,
  SearchResponse,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { dateRangeQuery, termQuery } from '@kbn/es-query';
import { CORE_WEB_VITALS, type CoreWebVital } from '../../../common/core_web_vitals';
import {
  clusterOfIndex,
  resolveClusterIndices,
  toSources,
  type DigitalExperienceIndices,
} from '../../../common/indices';
import {
  BROWSER_CSS_SELECTOR,
  BROWSER_NAVIGATION_SAME_DOCUMENT,
  BROWSER_SDK_LANGUAGE,
  BROWSER_TAB_ID,
  CLICK_EVENTS,
  EVENT_DOCUMENT_LOAD,
  EVENT_EXCEPTION,
  EVENT_NAVIGATION_TIMING,
  EVENT_WEB_VITAL,
  RESOURCE_TIMING_INITIATOR_TYPE,
  EXCEPTION_STACKTRACE,
  FRUSTRATION_CLICK_COUNT,
  FRUSTRATION_EVENTS,
  OTEL_SPAN_NAME,
  PAGE_VIEW_EVENTS,
  RESOURCE_TIMING_TRANSFER_SIZE,
  WEB_VITAL_NAME,
  WEB_VITAL_VALUE,
  attributeField,
  resourceAttributeField,
} from '../../../common/otel_data';
import {
  SESSIONS_MAX_SESSION_MS,
  emptyWebVitals,
  toPagePath,
  type SessionActivityCounts,
  type SessionActivityKind,
  type SessionDetailResponse,
  type SessionPageVisit,
  type SessionReplayTab,
  type SessionSummary,
  type SessionTimelineEvent,
  type SessionTimelineEventKind,
  type SessionTimelineException,
  type SessionVisitMatchesResponse,
  type SessionVisitsResponse,
} from '../../../common/sessions';
import {
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import { totalHitsOf } from '../../lib/helpers/values';
import { failedRequests, httpRequestDocuments } from '../../lib/otel/queries';
import {
  attributeNumber,
  attributeString,
  fieldString,
  timestampMsOf,
  type OtelEventFields,
} from './event_fields';
import { toSessionSummary, type StoredSessionDocument } from './list_sessions';
import { REQUEST_FIELDS, buildRequests, requestsQuery } from './session_requests';
import { getReplayTabs } from './session_replay';

export type { OtelEventFields } from './event_fields';

/**
 * Max page views, page load spans and web vitals loaded to build the visits of a session: one
 * visit takes a few, so it is the page views that bound it, not what the session did.
 */
export const SESSION_SKELETON_SIZE = 10_000;
/** The most page visits shown, which the page views loaded are cut to. */
export const SESSION_MAX_VISITS = 5_000;
/** Max page loads, which give their visits how long they took to load. */
export const SESSION_PAGE_LOADS_SIZE = 5_000;
/** Max errors and frustration signals loaded for the markers of the waterfall. */
export const SESSION_MARKERS_SIZE = 2_000;
/** Max clicks loaded for the markers of the replay's timeline. */
export const SESSION_CLICK_MARKERS_SIZE = 1_000;
/** Max clicks, errors and frustration signals loaded for one page visit. */
export const SESSION_VISIT_EVENTS_SIZE = 1_000;
/** Max requests loaded for one page visit: resource and navigation timings, and fetch/XHR spans. */
export const SESSION_VISIT_REQUESTS_SIZE = 1_000;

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

/** What a click marker needs: when it happened and what was clicked. */
const CLICK_MARKER_FIELDS = [
  '@timestamp',
  OTEL_SPAN_NAME,
  OTEL_EVENT_NAME,
  ...[BROWSER_CSS_SELECTOR, TARGET_XPATH].flatMap((name) => [
    attributeField(name),
    resourceAttributeField(name),
  ]),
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
 * does it take over an in-app navigation to the same page that comes after it. An in-app
 * navigation a router makes before `DOMContentLoaded` leaves the page load's navigation pending.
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
      if (attributeString(event, BROWSER_NAVIGATION_SAME_DOCUMENT) === 'false') {
        nextPageView = index;
      }
    } else if (
      eventNameOf(event) === EVENT_DOCUMENT_LOAD &&
      startTime &&
      nextPageView !== undefined &&
      pageOf(events[nextPageView]) === pageOf(event)
    ) {
      starts.set(index, { pageView: nextPageView, startTime });
      nextPageView = undefined;
    }
  }
  return starts;
};

/** The visits of a session, and the events each holds before its details load: page views and web vitals. */
export interface BuiltPageVisits {
  visits: SessionPageVisit[];
  /** By visit, in the order of `visits`. */
  events: SessionTimelineEvent[][];
}

/**
 * The visit a web vital belongs to: the open one, unless the vital names a page of its own that
 * one of the visits before it was on. EDOT Browser settles LCP and INP when the page is left, so
 * they arrive after the next page view, with the URL they were measured on.
 */
const visitOwningVital = <T extends { page: string | null }>(
  closed: readonly T[],
  open: T | undefined,
  page: string | null
): T | undefined => {
  if (!page || open?.page === page) {
    return open;
  }
  return [...closed].reverse().find((visit) => visit.page === page) ?? open;
};

/**
 * Splits the session into consecutive page visits, attributing events to the page they ran on, and
 * returns the page views and web vitals each one holds.
 */
export const buildPageVisitsWithEvents = (
  events: OtelEventFields[],
  sessionStartMs: number,
  sessionEnd: string,
  /** The newest request record: a session can be active with nothing but background fetches. */
  latestRequestTime?: string
): BuiltPageVisits => {
  const visits: SessionPageVisit[] = [];
  const heldEvents = new Map<SessionPageVisit, SessionTimelineEvent[]>();
  let current: SessionPageVisit | undefined;

  let lastEventTime: string | undefined;

  const close = (endTime: string) => {
    if (current) {
      current.endTime = endTime;
      current.durationMs = Math.max(0, Date.parse(endTime) - Date.parse(current.startTime)) || 0;
      visits.push(current);
    }
  };

  const hold = (visit: SessionPageVisit, event: SessionTimelineEvent) => {
    const held = heldEvents.get(visit);
    if (held) {
      held.push(event);
    } else {
      heldEvents.set(visit, [event]);
    }
  };

  const visitOf = (page: string | null): SessionPageVisit | undefined =>
    visitOwningVital(visits, current, page);

  const open = (page: string | null, url: string | null, startTime: string): SessionPageVisit => {
    close(startTime);
    const visit: SessionPageVisit = {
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
      requestCount: 0,
      failedRequestCount: 0,
      transferSize: 0,
    };
    current = visit;
    return visit;
  };

  const loadStarts = pageLoadStarts(events);
  const startedPageViews = new Set([...loadStarts.values()].map(({ pageView }) => pageView));
  // The visit each page load's navigation belongs to, which an in-app navigation before it may
  // have closed by the time it is logged.
  const pageLoadVisits = new Map<number, SessionPageVisit>();

  for (const [index, event] of events.entries()) {
    const loadStart = loadStarts.get(index);
    if (loadStart) {
      const pageView = events[loadStart.pageView];
      pageLoadVisits.set(
        loadStart.pageView,
        open(pageOf(pageView), detailOf('page_view', pageView), loadStart.startTime)
      );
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
    if (kind === 'page_view') {
      hold(pageLoadVisits.get(index) ?? current, timelineEvent);
    } else if (kind === 'web_vital') {
      hold(visitOf(page) ?? current, timelineEvent);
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
  return { visits, events: visits.map((visit) => heldEvents.get(visit) ?? []) };
};

/** Splits the session into consecutive page visits, attributing events to the page they ran on. */
export const buildPageVisits = (
  events: OtelEventFields[],
  sessionStartMs: number,
  sessionEnd: string,
  latestRequestTime?: string
): SessionPageVisit[] =>
  buildPageVisitsWithEvents(events, sessionStartMs, sessionEnd, latestRequestTime).visits;

/** The summary's start time, or the first event's when the summary has none. */
const sessionStartOf = (startMs: number, events: OtelEventFields[]): number => {
  if (Number.isFinite(startMs)) {
    return startMs;
  }
  return (events[0] && timestampMsOf(events[0])) ?? 0;
};

/** Events by name, from the logs or, as span names, the traces. */
const namedQuery = (names: string[]): QueryDslQueryContainer => ({
  bool: {
    should: [{ terms: { [OTEL_EVENT_NAME]: names } }, { terms: { [OTEL_SPAN_NAME]: names } }],
    minimum_should_match: 1,
  },
});

/** What the visits are built from: the page views, the page load spans that start them, and the web vitals. */
const SKELETON_EVENT_NAMES = [...PAGE_VIEW_EVENTS, EVENT_DOCUMENT_LOAD, EVENT_WEB_VITAL];
/** The errors and frustration signals, which the waterfall marks. */
const MARKER_EVENT_NAMES = [EVENT_EXCEPTION, ...FRUSTRATION_EVENTS];
/** What a visit adds to its page views and web vitals when it is opened. */
const ACTIVITY_EVENT_NAMES = [...CLICK_EVENTS, ...MARKER_EVENT_NAMES];

/** Timing records of a fetch carry the span ID of its span. */
const SPAN_ID_FIELD = 'span_id';

/** The raw events of the cluster the session was found on: its traces and logs. */
const sourceSearch = ({ traces, logs }: DigitalExperienceIndices) => ({
  index: [...toSources(traces), ...toSources(logs)],
  ignore_unavailable: true,
  allow_no_indices: true,
});

const iso = (ms: number): string => new Date(ms).toISOString();

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

const numberOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

const docCountOf = (aggregate: unknown): number => numberOf(asRecord(aggregate).doc_count);

const fieldsOf = (response: { hits: SearchResponse['hits'] }): OtelEventFields[] =>
  response.hits.hits.flatMap(({ fields }) => (fields ? [fields] : []));

/** Whether the response holds more hits than it returned, as it was cut off at its size. */
const isCutOff = (response: { hits: SearchResponse['hits'] }): boolean =>
  totalHitsOf(response.hits.total) > response.hits.hits.length;

/** The events of the session, oldest first, with only the fields the journey uses. */
const eventsSearch = ({
  filter,
  query,
  size,
  fields,
}: {
  filter: QueryDslQueryContainer[];
  query: QueryDslQueryContainer[];
  size: number;
  fields: string[];
}): SearchSearchRequestBody => ({
  size,
  track_total_hits: size + 1,
  sort: [{ [AT_TIMESTAMP]: 'asc' }],
  _source: false,
  fields,
  query: { bool: { filter: [...filter, ...query] } },
});

/** Widens the raw event window so events just before the summary start are not cut off. */
const timelineTimeRange = (startMs: number): QueryDslQueryContainer[] =>
  Number.isFinite(startMs)
    ? dateRangeQuery(startMs - TIMELINE_SLACK_MS, startMs + SESSIONS_MAX_SESSION_MS)
    : [];

const timeRange = (from?: string, to?: string): QueryDslQueryContainer[] =>
  from || to
    ? [{ range: { [AT_TIMESTAMP]: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } }]
    : [];

interface LoadedSummary {
  session: SessionSummary;
  startMs: number;
  /** The indices of the cluster the session lives on, where its events and replay are read. */
  sources: DigitalExperienceIndices;
  /** Matches the events of the session, and no others. */
  filter: QueryDslQueryContainer[];
}

const loadSummary = async (
  client: ElasticsearchClient,
  { serviceName, sessionId, indices }: SessionParams
): Promise<LoadedSummary | null> => {
  const summaryResponse = await client.search<StoredSessionDocument>({
    index: indices.browserSessions,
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
  const [hit] = summaryResponse.hits.hits;
  const doc = hit?._source;
  if (!hit || !doc) {
    // A cluster the search skipped (`skip_unavailable`) answers with no hit, which would read as
    // "not found": the session may live there, so it is a failed read the page can retry.
    const unreachableClusters = Object.entries(summaryResponse._clusters?.details ?? {})
      .filter(([, { status }]) => status === 'skipped' || status === 'failed')
      .map(([name]) => name);
    if (unreachableClusters.length > 0) {
      throw new Error(
        `The session summary search skipped or failed on the clusters: ${unreachableClusters.join(', ')}`
      );
    }
    return null;
  }
  const session = toSessionSummary(doc, hit._index);
  const startMs = Date.parse(session.startTime);
  return {
    session,
    startMs,
    // A session lives on one cluster: the one its summary was found on, named by the hit's index.
    sources: resolveClusterIndices(clusterOfIndex(hit._index)),
    filter: [
      ...termQuery(SOURCE_SESSION_ID_FIELD, sessionId),
      ...termQuery(SOURCE_SERVICE_NAME_FIELD, serviceName),
      // No other SDK's events: a backend sharing the service name and passing the session id
      // along would otherwise appear in the timeline. Events that name no SDK are kept, as
      // requiring the browser's would empty the whole timeline wherever the attribute is
      // dropped on the way in, rather than leave out the few events that aren't the browser's.
      NOT_ANOTHER_SDK,
      ...timelineTimeRange(startMs),
    ],
  };
};

interface SessionParams {
  serviceName: string;
  sessionId: string;
  /** The tab whose recording the replay plays, when the session has it; else its first tab. */
  replayTabId?: string;
  /** The index expressions the session's summary is looked up in: all the clusters searched. */
  indices: DigitalExperienceIndices;
}

interface Skeleton extends BuiltPageVisits {
  sessionStartMs: number;
  truncated: boolean;
}

/**
 * The events a session's visits are built from. A session with none of the page views, page load
 * spans or web vitals the visits start from, only clicks or errors, would have no journey at all:
 * its first activity starts one, as it does when it is the first event with a page.
 */
const withFallbackEvent = async (
  client: ElasticsearchClient,
  sources: DigitalExperienceIndices,
  filter: QueryDslQueryContainer[],
  events: OtelEventFields[]
): Promise<OtelEventFields[]> => {
  if (events.length > 0) {
    return events;
  }
  const response = await client.search({
    ...sourceSearch(sources),
    ...eventsSearch({
      filter,
      query: [namedQuery(ACTIVITY_EVENT_NAMES)],
      size: 1,
      fields: TIMELINE_FIELDS,
    }),
  });
  return fieldsOf(response);
};

/**
 * The page visits of a session, from its page views, page load spans and web vitals alone: one
 * event per visit and a few more, however much else the session did.
 */
const loadSkeleton = async (
  client: ElasticsearchClient,
  { session, startMs, filter, sources }: LoadedSummary
): Promise<Skeleton> => {
  const [eventsResponse, latestResponse] = await Promise.all([
    client.search({
      ...sourceSearch(sources),
      ...eventsSearch({
        filter,
        query: [namedQuery(SKELETON_EVENT_NAMES)],
        size: SESSION_SKELETON_SIZE,
        fields: TIMELINE_FIELDS,
      }),
    }),
    client.search({
      ...sourceSearch(sources),
      size: 0,
      track_total_hits: false,
      query: { bool: { filter } },
      aggs: { latest: { max: { field: AT_TIMESTAMP } } },
    }),
  ]);
  const skeletonEvents = fieldsOf(eventsResponse);
  const eventsCutOff = isCutOff(eventsResponse);
  const events = await withFallbackEvent(client, sources, filter, skeletonEvents);
  const sessionStartMs = sessionStartOf(startMs, events);
  const lastEventMs = events.length > 0 ? timestampMsOf(events[events.length - 1]) : null;
  const latestMs = asRecord(latestResponse.aggregations?.latest).value;
  // A cut-off timeline ends where its last event does: the summary's end counts the events it
  // lacks, and a newer record is no sign that the last visit lasted until then. Closing the last
  // visit there would stretch it over the pages that came after.
  const built = buildPageVisitsWithEvents(
    events,
    sessionStartMs,
    eventsCutOff && lastEventMs !== null ? iso(lastEventMs) : session.endTime,
    !eventsCutOff && typeof latestMs === 'number' && Number.isFinite(latestMs)
      ? iso(latestMs)
      : undefined
  );
  const tooManyVisits = built.visits.length > SESSION_MAX_VISITS;
  return {
    visits: built.visits.slice(0, SESSION_MAX_VISITS),
    events: built.events.slice(0, SESSION_MAX_VISITS),
    sessionStartMs,
    truncated: eventsCutOff || tooManyVisits,
  };
};

/**
 * The requests of what matches `requestsQuery`, as the page lists them: a fetch is both a timing
 * record and a span, which are one request, so the requests are the distinct span IDs and the
 * records with none.
 */
const REQUEST_COUNT_AGGS = {
  linked: { cardinality: { field: SPAN_ID_FIELD } },
  unlinked: { filter: { bool: { must_not: [{ exists: { field: SPAN_ID_FIELD } }] } } },
};

const requestCountOf = (requests: unknown): number => {
  const { linked, unlinked } = asRecord(requests);
  return docCountOf(unlinked) + numberOf(asRecord(linked).value);
};

/** What each visit did, counted over the time between its start and the next one's. */
const VISIT_ROLLUP_AGGS = {
  clicks: { filter: namedQuery([...CLICK_EVENTS]) },
  errors: { filter: namedQuery([EVENT_EXCEPTION]) },
  frustration: { filter: namedQuery([...FRUSTRATION_EVENTS]) },
  requests: {
    filter: requestsQuery(),
    aggs: {
      ...REQUEST_COUNT_AGGS,
      bytes: { sum: { field: attributeField(RESOURCE_TIMING_TRANSFER_SIZE) } },
    },
  },
  failed: {
    filter: { bool: { filter: [...httpRequestDocuments(), failedRequests().filter] } },
  },
};

/**
 * What the whole session did, by the kinds of activity the journey filters on. Events are matched
 * by name or span name, as the journey lists them, so clicks that arrive as spans count too.
 */
const ACTIVITY_COUNT_FILTERS: Record<
  Exclude<keyof SessionActivityCounts, 'request'>,
  QueryDslQueryContainer
> = {
  click: namedQuery([...CLICK_EVENTS]),
  error: namedQuery([EVENT_EXCEPTION]),
  frustration: namedQuery([...FRUSTRATION_EVENTS]),
  web_vital: namedQuery([EVENT_WEB_VITAL]),
};

/**
 * The time between each visit's start and the next one's, as a range per visit. The first visit
 * takes the events before it, as it starts with the first one with a page.
 */
const visitRangesAgg = (visits: SessionPageVisit[]) => ({
  field: AT_TIMESTAMP,
  format: 'strict_date_optional_time',
  ranges: visits.map((visit, index) => ({
    ...(index > 0 ? { from: visit.startTime } : {}),
    ...(index + 1 < visits.length ? { to: visits[index + 1].startTime } : {}),
  })),
});

const rollupSearch = (
  sources: DigitalExperienceIndices,
  filter: QueryDslQueryContainer[],
  visits: SessionPageVisit[]
): SearchRequest => ({
  ...sourceSearch(sources),
  size: 0,
  track_total_hits: false,
  query: { bool: { filter } },
  aggs: {
    counts: { filters: { filters: ACTIVITY_COUNT_FILTERS } },
    requests: { filter: requestsQuery(), aggs: REQUEST_COUNT_AGGS },
    ...(visits.length > 0
      ? {
          visits: {
            date_range: visitRangesAgg(visits),
            aggs: VISIT_ROLLUP_AGGS,
          },
        }
      : {}),
  },
});

const rollupOf = (bucket: unknown) => {
  const { clicks, errors, frustration, requests, failed } = asRecord(bucket);
  return {
    clickCount: docCountOf(clicks),
    errorCount: docCountOf(errors),
    frustrationCount: docCountOf(frustration),
    requestCount: requestCountOf(requests),
    failedRequestCount: docCountOf(failed),
    transferSize: Math.round(numberOf(asRecord(asRecord(requests).bytes).value)),
  };
};

const countsOf = (response: SearchResponse): SessionActivityCounts => {
  const buckets = asRecord(asRecord(response.aggregations?.counts).buckets);
  return {
    request: requestCountOf(asRecord(response.aggregations).requests),
    click: docCountOf(buckets.click),
    error: docCountOf(buckets.error),
    frustration: docCountOf(buckets.frustration),
    web_vital: docCountOf(buckets.web_vital),
  };
};

/** The recording of a session: its tabs, the one played, and the clicks of that tab. */
interface LoadedReplay {
  tabs: SessionReplayTab[];
  tabId: string | null;
  clickMarkers: SearchResponse | undefined;
}

/**
 * The browser tabs that recorded the session, and the clicks to draw on the replay: those of the
 * tab whose recording the player plays, as the other tabs' clicks did not happen on the page it
 * shows. The tab played is the one asked for when the session has it, else the first. Without a
 * recording there is no tab, and no click is looked for.
 */
const loadReplay = async (
  client: ElasticsearchClient,
  { replayTabId, ...params }: SessionParams,
  { filter, sources }: Pick<LoadedSummary, 'filter' | 'sources'>
): Promise<LoadedReplay> => {
  const tabs = await getReplayTabs(client, { ...params, indices: sources });
  const tab = tabs.find(({ tabId }) => tabId === replayTabId) ?? tabs[0];
  if (!tab) {
    return { tabs, tabId: null, clickMarkers: undefined };
  }
  const clickMarkers = await client.search({
    ...sourceSearch(sources),
    ...eventsSearch({
      filter,
      query: [
        namedQuery([...CLICK_EVENTS]),
        ...termQuery(attributeField(BROWSER_TAB_ID), tab.tabId),
      ],
      size: SESSION_CLICK_MARKERS_SIZE,
      fields: CLICK_MARKER_FIELDS,
    }),
  });
  return { tabs, tabId: tab.tabId, clickMarkers };
};

/**
 * Loads a session summary and its page visits as the given (current) user: each visit with what it
 * did in numbers, and the errors and frustration signals for the waterfall. What happened in a
 * visit is loaded when it is opened, by `getSessionVisits`.
 */
export const getSession = async (
  client: ElasticsearchClient,
  params: SessionParams
): Promise<SessionDetailResponse | null> => {
  const summary = await loadSummary(client, params);
  if (!summary) {
    return null;
  }
  const { session, filter } = summary;
  const [skeleton, markersResponse, replay] = await Promise.all([
    loadSkeleton(client, summary),
    client.search({
      ...sourceSearch(summary.sources),
      ...eventsSearch({
        filter,
        query: [namedQuery(MARKER_EVENT_NAMES)],
        size: SESSION_MARKERS_SIZE,
        fields: TIMELINE_FIELDS,
      }),
    }),
    // Only the replay draws the clicks.
    session.hasReplay === true ? loadReplay(client, params, summary) : undefined,
  ]);
  const { visits, sessionStartMs } = skeleton;
  const [pageLoadsResponse, rollupsResponse] = await Promise.all([
    client.search({
      ...sourceSearch(summary.sources),
      ...eventsSearch({
        filter,
        query: termQuery(OTEL_EVENT_NAME, EVENT_NAVIGATION_TIMING),
        size: SESSION_PAGE_LOADS_SIZE,
        fields: REQUEST_FIELDS,
      }),
    }),
    client.search(rollupSearch(summary.sources, filter, visits)),
  ]);
  const { loads } = buildRequests(fieldsOf(pageLoadsResponse), visits);
  const rollupBuckets = asRecord(rollupsResponse.aggregations?.visits).buckets;
  const buckets = Array.isArray(rollupBuckets) ? rollupBuckets : [];

  return {
    session,
    pageVisits: visits.map((visit, index) => ({
      ...visit,
      ...rollupOf(buckets[index]),
      load: loads.get(index) ?? null,
    })),
    pageVisitsTruncated: skeleton.truncated,
    markers: buildTimeline(fieldsOf(markersResponse), sessionStartMs),
    markersTruncated: isCutOff(markersResponse),
    clickMarkers: replay?.clickMarkers
      ? buildTimeline(fieldsOf(replay.clickMarkers), sessionStartMs)
      : [],
    clickMarkersTruncated: replay?.clickMarkers ? isCutOff(replay.clickMarkers) : false,
    replayTabs: replay?.tabs ?? [],
    replayTabId: replay?.tabId ?? null,
    counts: countsOf(rollupsResponse),
  };
};

/** Starts a visit's requests are looked for before it, as a page load starts its requests just before its page view. */
const VISIT_REQUESTS_BEFORE_MS = 2_000;
/**
 * A request belongs to the visit it started in, and is reported when it ends or its page load does:
 * past the next visit's start by this much at most.
 */
const VISIT_REQUESTS_AFTER_MS = 2 * 60_000;

/**
 * Loads what happened in the given page visits of a session, named by their start times: their
 * clicks, errors, frustration signals and web vitals, and their requests. Visits that no longer
 * exist, as the session's page views changed, are left out.
 */
export const getSessionVisits = async (
  client: ElasticsearchClient,
  params: SessionParams,
  startTimes: string[]
): Promise<SessionVisitsResponse | null> => {
  const summary = await loadSummary(client, params);
  if (!summary) {
    return null;
  }
  const { filter } = summary;
  const { visits, events: heldEvents, sessionStartMs } = await loadSkeleton(client, summary);
  const indices = [...new Set(startTimes)].flatMap((startTime) => {
    const index = visits.findIndex((visit) => visit.startTime === startTime);
    return index >= 0 ? [index] : [];
  });
  if (indices.length === 0) {
    return { visits: [] };
  }

  const searches = indices.flatMap((index) => {
    const start = index > 0 ? visits[index].startTime : undefined;
    const next = visits[index + 1]?.startTime;
    const requestsFrom = start ? iso(Date.parse(start) - VISIT_REQUESTS_BEFORE_MS) : undefined;
    const requestsTo = next ? iso(Date.parse(next) + VISIT_REQUESTS_AFTER_MS) : undefined;
    return [
      sourceSearch(summary.sources),
      eventsSearch({
        filter,
        query: [...timeRange(start, next), namedQuery(ACTIVITY_EVENT_NAMES)],
        size: SESSION_VISIT_EVENTS_SIZE,
        fields: TIMELINE_FIELDS,
      }),
      sourceSearch(summary.sources),
      eventsSearch({
        filter,
        query: [...timeRange(requestsFrom, requestsTo), requestsQuery()],
        size: SESSION_VISIT_REQUESTS_SIZE,
        fields: REQUEST_FIELDS,
      }),
    ];
  });
  const { responses } = await client.msearch({ searches });
  const responseAt = (position: number) => {
    const response = responses[position];
    if ('error' in response) {
      throw new Error(response.error.reason ?? response.error.type);
    }
    return response;
  };

  return {
    visits: indices.map((visitIndex, position) => {
      const eventsResponse = responseAt(position * 2);
      const requestsResponse = responseAt(position * 2 + 1);
      const loaded = buildTimeline(fieldsOf(eventsResponse), sessionStartMs);
      // The page views and web vitals come first on a tie, as a page view starts its visit.
      const events = [...heldEvents[visitIndex], ...loaded].sort(
        (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
      );
      const requests = buildRequests(fieldsOf(requestsResponse), visits).requests.filter(
        (request) => request.visitIndex === visitIndex
      );
      return {
        startTime: visits[visitIndex].startTime,
        events,
        eventsTruncated: isCutOff(eventsResponse),
        requests,
        requestsTruncated: isCutOff(requestsResponse),
      };
    }),
  };
};

/** What each kind of activity is, to match a search within the kinds the journey shows. */
const KIND_QUERIES: Record<SessionActivityKind, QueryDslQueryContainer> = {
  request: requestsQuery(),
  ...ACTIVITY_COUNT_FILTERS,
};

const bothSources = (names: string[]): string[] =>
  names.flatMap((name) => [attributeField(name), resourceAttributeField(name)]);

/**
 * What a search looks in for each kind, which is what the journey shows of its rows and filters
 * them by, so that a visit it finds has the rows that match when it is opened. Keyword and
 * wildcard fields match as substrings, whatever their case.
 */
const KIND_SEARCH_FIELDS: Record<SessionActivityKind, string[]> = {
  request: bothSources([URL_FULL, HTTP_URL, HTTP_REQUEST_METHOD, RESOURCE_TIMING_INITIATOR_TYPE]),
  click: [OTEL_EVENT_NAME, ...bothSources([BROWSER_CSS_SELECTOR, TARGET_XPATH])],
  frustration: [
    OTEL_EVENT_NAME,
    ...bothSources([BROWSER_CSS_SELECTOR, TARGET_XPATH, EXCEPTION_TYPE]),
  ],
  error: bothSources([EXCEPTION_TYPE, ERROR_TYPE]),
  web_vital: bothSources([WEB_VITAL_NAME]),
};

/** Error messages are text, which a search matches by the words they start with. */
const KIND_SEARCH_TEXT_FIELDS: Record<SessionActivityKind, string[]> = {
  request: [],
  click: [],
  frustration: bothSources([EXCEPTION_MESSAGE]),
  error: bothSources([EXCEPTION_MESSAGE]),
  web_vital: [],
};

const escapeWildcard = (text: string): string => text.replace(/[\\*?]/g, '\\$&');

/** The activity of a kind that holds the search in what the journey shows of it. */
const kindSearchQuery = (kind: SessionActivityKind, search: string): QueryDslQueryContainer => ({
  bool: {
    filter: [
      KIND_QUERIES[kind],
      {
        bool: {
          should: [
            ...KIND_SEARCH_FIELDS[kind].map((field) => ({
              wildcard: {
                [field]: { value: `*${escapeWildcard(search)}*`, case_insensitive: true },
              },
            })),
            ...KIND_SEARCH_TEXT_FIELDS[kind].map((field) => ({
              match_phrase_prefix: { [field]: search },
            })),
          ],
          minimum_should_match: 1,
        },
      },
    ],
  },
});

/** The index of the visit open at a time: the last one that started by then, the first for earlier. */
const openVisitIndexAt = (visits: SessionPageVisit[], timeMs: number): number => {
  let index = 0;
  for (const [position, visit] of visits.entries()) {
    if (Date.parse(visit.startTime) > timeMs) {
      break;
    }
    index = position;
  }
  return index;
};

/**
 * The page visits of a session with activity of the given kinds that matches a search, as the
 * journey would list it: the whole session is searched, not only the visits that are open.
 */
export const getSessionVisitMatches = async (
  client: ElasticsearchClient,
  params: SessionParams,
  { search, kinds }: { search: string; kinds: SessionActivityKind[] }
): Promise<SessionVisitMatchesResponse | null> => {
  const summary = await loadSummary(client, params);
  if (!summary) {
    return null;
  }
  const { visits, sessionStartMs } = await loadSkeleton(client, summary);
  if (visits.length === 0 || kinds.length === 0) {
    return { startTimes: [] };
  }
  // A web vital belongs to the page it measured, which can be the one before the visit it was
  // reported in: its visit is found as the journey finds it, not by when it was reported.
  const searchesVitals = kinds.includes('web_vital');
  const timedKinds = kinds.filter((kind) => kind !== 'web_vital');
  const [timedResponse, vitalsResponse] = await Promise.all([
    timedKinds.length > 0
      ? client.search({
          ...sourceSearch(summary.sources),
          size: 0,
          track_total_hits: false,
          query: {
            bool: {
              filter: [
                ...summary.filter,
                {
                  bool: {
                    should: timedKinds.map((kind) => kindSearchQuery(kind, search)),
                    minimum_should_match: 1,
                  },
                },
              ],
            },
          },
          aggs: { visits: { date_range: visitRangesAgg(visits) } },
        })
      : undefined,
    searchesVitals
      ? client.search({
          ...sourceSearch(summary.sources),
          ...eventsSearch({
            filter: summary.filter,
            query: [kindSearchQuery('web_vital', search)],
            size: SESSION_PAGE_LOADS_SIZE,
            fields: TIMELINE_FIELDS,
          }),
        })
      : undefined,
  ]);

  const matched = new Set<number>();
  const buckets = asRecord(timedResponse?.aggregations?.visits).buckets;
  if (Array.isArray(buckets)) {
    visits.forEach((_, index) => {
      if (docCountOf(buckets[index]) > 0) {
        matched.add(index);
      }
    });
  }
  for (const vital of vitalsResponse
    ? buildTimeline(fieldsOf(vitalsResponse), sessionStartMs)
    : []) {
    const open = openVisitIndexAt(visits, Date.parse(vital.timestamp));
    const owner = visitOwningVital(visits.slice(0, open), visits[open], vital.page);
    if (owner) {
      matched.add(visits.indexOf(owner));
    }
  }
  return {
    startTimes: visits.filter((_, index) => matched.has(index)).map(({ startTime }) => startTime),
  };
};

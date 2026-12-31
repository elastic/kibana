/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import {
  DURATION,
  HTTP_REQUEST_METHOD,
  HTTP_RESPONSE_STATUS_CODE,
  KIND,
  OTEL_EVENT_NAME,
  STATUS_CODE,
  TELEMETRY_SDK_LANGUAGE,
} from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { snakeCase, uniq } from 'lodash';
import {
  CORE_WEB_VITALS,
  CORE_WEB_VITAL_THRESHOLDS,
  type CoreWebVital,
} from '../../../common/core_web_vitals';
import {
  BROWSER_NAVIGATION_SAME_DOCUMENT,
  BROWSER_SDK_LANGUAGE,
  CLICK_EVENTS,
  EVENT_DEAD_CLICK,
  EVENT_DOCUMENT_LOAD,
  EVENT_ERROR_CLICK,
  EVENT_EXCEPTION,
  EVENT_NAVIGATION_TIMING,
  EVENT_RAGE_CLICK,
  EVENT_REPLAY_EVENT,
  EVENT_REPLAY_START,
  EVENT_WEB_VITAL,
  FRUSTRATION_EVENTS,
  OTEL_BROWSER_SESSION_SOURCES,
  OTEL_REPLAY_LOGS_INDEX,
  OTEL_SPAN_NAME,
  PAGE_VIEW_EVENTS,
  SPAN_KIND_CLIENT,
  SPAN_STATUS_ERROR,
  attributeField,
} from '../../../common/otel_data';
import {
  SESSIONS_HISTOGRAM_MAX_SAMPLES,
  SESSIONS_ISSUE_TIMES,
  SESSIONS_FRUSTRATION_URL_CANDIDATES,
  SESSIONS_FRUSTRATION_VALUES,
  SESSIONS_JOURNEY_URL_CANDIDATES,
  SESSIONS_VISIT_CANDIDATES,
  SESSIONS_SOURCE_INDICES,
} from '../../../common/sessions';
import {
  SESSION_ATTRIBUTE_FIELDS,
  type SessionAttribute,
} from '../../../common/session_attribute_fields';
import { SESSION_RATE_COLUMN, sessionRateEval } from '../../../common/session_sampling';
import {
  NULLIFY_UNMAPPED_FIELDS,
  SOURCE_CSS_SELECTOR_FIELD,
  SOURCE_LOAD_EVENT_END_FIELD,
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_URL_FIELD,
  SOURCE_URL_TEMPLATE_FIELD,
  SOURCE_WEB_VITAL_NAME_FIELD,
  SOURCE_WEB_VITAL_VALUE_FIELD,
} from '../../../common/otel_source_fields';
import { cleanedValue } from '../../../common/esql_values';
import { ESQL_DEFAULT_MAX_ROWS } from './esql_max_rows';
import { pageRefOf } from './page_ref';
import { HASH_SPACE, hashPrefix, type HashRange } from './hash_ranges';

/**
 * Rows an ES|QL response holds, whatever the `LIMIT`: the cluster's
 * `esql.query.result_truncation_max_size`, read by `esqlMaxRows`. A batch whose response reaches
 * it is split and asked again, as the rows it would have held past the cut are gone silently.
 */
export const ESQL_MAX_ROWS = ESQL_DEFAULT_MAX_ROWS;

/** The window of new events whose sessions are rebuilt. */
export interface ChangedWindow {
  changedFrom: string;
  changedTo: string;
}

export interface SummaryQuery {
  query: string;
  params: estypes.EsqlNamedValue[];
  /** A Query DSL filter applied before the query, so long value lists stay out of its statement. */
  filter?: estypes.QueryDslQueryContainer;
}

const SOURCES = SESSIONS_SOURCE_INDICES.join(', ');

export const texts = (values: readonly string[]): string =>
  values.map(escapeStringValue).join(', ');

/**
 * Attributes read from the same event. Each group takes its latest event that has any of its
 * fields, so user agent and geo still resolve when different events carry them.
 */
export const SESSION_ATTRIBUTE_GROUPS = {
  environment: ['environment'],
  user: ['user'],
  user_agent: ['browser', 'browserVersion', 'os', 'device'],
  // Own group: an event with only this flag would otherwise blank the browser and OS.
  mobile: ['mobile'],
  geo: ['countryIso', 'region', 'city'],
  app: ['appVersion'],
} as const satisfies Record<string, readonly SessionAttribute[]>;

/** The `FROM` and `WHERE` of a platform's events, from `?from` up to `?to`. */
export type SessionEvents = (from: string, to: string, sources?: string) => string;

/** The events of `defaultSources` (or `sources` when narrowed) that `condition` keeps. */
export const sessionEventsOf =
  (condition: string, defaultSources: string = SOURCES): SessionEvents =>
  (from, to, sources = defaultSources) =>
    `FROM ${sources}
| WHERE @timestamp >= ?${from} AND @timestamp < ?${to}
  AND ${condition}
  AND ${SOURCE_SESSION_ID_FIELD} IS NOT NULL AND ${SOURCE_SESSION_ID_FIELD} != ""
  AND ${SOURCE_SERVICE_NAME_FIELD} IS NOT NULL AND ${SOURCE_SERVICE_NAME_FIELD} != ""`;

export const BROWSER_REPLAY_CONDITION = `${TELEMETRY_SDK_LANGUAGE} == ${escapeStringValue(
  BROWSER_SDK_LANGUAGE
)}`;

/**
 * The browser SDK telemetry events with a session and an application, excluding session replay
 * streams and mobile-only client streams. `has_replay` is read separately from
 * `logs-rum.replay.otel-*` via `browserReplayStartQuery` so the 7-branch FORK never scans replay
 * shards. The `event_name != "elastic.replay.event"` guard stays in case a collector writes replay
 * into a shared stream.
 */
export const browserSessionEvents = sessionEventsOf(
  `${BROWSER_REPLAY_CONDITION}
  AND (${OTEL_EVENT_NAME} IS NULL OR ${OTEL_EVENT_NAME} != ${escapeStringValue(
    EVENT_REPLAY_EVENT
  )})`,
  OTEL_BROWSER_SESSION_SOURCES
);

const windowParams = ({ changedFrom, changedTo }: ChangedWindow): estypes.EsqlNamedValue[] => [
  { changed_from: changedFrom },
  { changed_to: changedTo },
];

/** One event of the window, if it has any: `LIMIT 1` stops at the first, so it reads next to nothing. */
export const anyEventQuery = (window: ChangedWindow, events: SessionEvents): SummaryQuery => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
${events('changed_from', 'changed_to')}
| KEEP @timestamp
| LIMIT 1`,
  params: windowParams(window),
});

/** The newest event's time in the window, `null` without one. */
export const newestEventQuery = (window: ChangedWindow, events: SessionEvents): SummaryQuery => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
${events('changed_from', 'changed_to')}
| STATS newest = MAX(@timestamp)`,
  params: windowParams(window),
});

/** How many sessions have an event in the window, to size the hash ranges. */
export const changedSessionsCountQuery = (
  window: ChangedWindow,
  events: SessionEvents
): SummaryQuery => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
${events('changed_from', 'changed_to')}
| STATS sessions = COUNT_DISTINCT(${SOURCE_SESSION_ID_FIELD})`,
  params: windowParams(window),
});

const SESSION_ID = 'session_id';
const SESSION_HASH = 'session_hash';
/** The column of the changed session ids query: the ids of one hash bucket, multi-valued. */
export const SESSION_IDS_COLUMN = 'session_ids';
/** Hex digits of the hash that name a bucket: 4,096 buckets, well under the default row limit. */
const BUCKET_DIGITS = 3;

/**
 * Hex digits that name a bucket of the changed ids, so that every bucket is a row of the response:
 * a bucket past the cut takes its sessions with it, and nothing says it was left out. One digit
 * fewer is 16 times fewer buckets, and none at all puts every id in a single row.
 */
export const bucketDigitsOf = (maxRows: number): number => {
  let digits = BUCKET_DIGITS;
  while (digits > 0 && 16 ** digits > maxRows) {
    digits -= 1;
  }
  return digits;
};

/**
 * The ids of the sessions of `range` with an event in the window, a row per bucket of their hash:
 * ES|QL returns at most 10,000 rows, but a row can hold any number of ids, so one aggregation of
 * the window returns them all. The rebuild then filters on them as literals, which Elasticsearch
 * looks up in the index: a subquery would scan the whole lookback.
 */
export const changedSessionIdsQuery = (
  window: ChangedWindow,
  range: HashRange,
  events: SessionEvents,
  maxRows: number = ESQL_MAX_ROWS
): SummaryQuery => {
  const conditions = [
    ...(range.from > 0 ? [`${SESSION_HASH} >= ?hash_from`] : []),
    ...(range.to < HASH_SPACE ? [`${SESSION_HASH} < ?hash_to`] : []),
  ];
  const digits = bucketDigitsOf(maxRows);
  return {
    query: `${NULLIFY_UNMAPPED_FIELDS}
${events('changed_from', 'changed_to')}
| STATS BY ${SESSION_ID} = ${SOURCE_SESSION_ID_FIELD}
| EVAL ${SESSION_HASH} = HASH("sha256", ${SESSION_ID})${
      conditions.length > 0 ? `\n| WHERE ${conditions.join(' AND ')}` : ''
    }
| STATS ${SESSION_IDS_COLUMN} = VALUES(${SESSION_ID})${
      digits > 0 ? ` BY bucket = SUBSTRING(${SESSION_HASH}, 1, ${digits})` : ''
    }
| LIMIT ${maxRows}`,
    params: [
      ...windowParams(window),
      ...(range.from > 0 ? [{ hash_from: hashPrefix(range.from) }] : []),
      ...(range.to < HASH_SPACE ? [{ hash_to: hashPrefix(range.to) }] : []),
    ],
  };
};

/** The column of an attribute in the summary query's rows, e.g. `attribute_browser_version`. */
export const attributeColumn = (attribute: string): string => `attribute_${snakeCase(attribute)}`;
const seenColumn = (group: string): string => `seen_${group}`;
/** The column of a source field's value on the latest event of its group, e.g. `raw_attributes_user_id`. */
export const RAW_PREFIX = 'raw_';
const rawColumn = (field: string): string => `${RAW_PREFIX}${field.replace(/\./g, '_')}`;
export const CLEANED_PREFIX = 'c_raw_';
const cleanedColumn = (field: string): string => `${CLEANED_PREFIX}${field.replace(/\./g, '_')}`;

/** A column of the summary and the aggregation that computes it. */
export type Stat = readonly [column: string, aggregation: string];

/** Candidate source fields per attribute, in priority order. */
type AttributeFields = Readonly<Record<string, readonly string[]>>;

/**
 * What reads each attribute from its group's latest event by `rank`: the `seenEvals` that time
 * each group, the `stats` that keep its fields as they are on that event, the `cleanedEvals` that
 * clean each raw field once, and the `evals` that select the first value for each attribute.
 */
export const attributeQueryParts = <TFields extends AttributeFields>(
  fields: TFields,
  groups: Readonly<Record<string, ReadonlyArray<keyof TFields & string>>>,
  rank: string = '@timestamp'
): { seenEvals: string[]; stats: Stat[]; cleanedEvals: string[]; evals: string[] } => {
  const groupFields = (attributes: ReadonlyArray<keyof TFields & string>): string[] => [
    ...new Set(attributes.flatMap((attribute) => fields[attribute])),
  ];
  return {
    // A group's timestamp only on the events that carry any of its fields, which LAST() then
    // picks from: it skips rows without a timestamp, and keeps a null value of the latest one.
    seenEvals: Object.entries(groups).map(
      ([group, attributes]) =>
        `${seenColumn(group)} = CASE(${groupFields(attributes)
          .map((field) => `TO_STRING(${field}) IS NOT NULL`)
          .join(' OR ')}, ${rank}, null)`
    ),
    // Clean only after the last stage: cleaning every event's fields took about 40% of the query.
    stats: Object.entries(groups).flatMap(([group, attributes]) =>
      groupFields(attributes).map((field): Stat => [
        rawColumn(field),
        `LAST(TO_STRING(${field}), ${seenColumn(group)})`,
      ])
    ),
    // Plain COALESCE arguments use the eager evaluator; function arguments use the slower lazy one.
    cleanedEvals: [...new Set(Object.values(fields).flat())].map(
      (field) => `${cleanedColumn(field)} = ${cleanedValue(rawColumn(field))}`
    ),
    evals: Object.entries(fields).map(
      ([attribute, candidates]) =>
        `${attributeColumn(attribute)} = COALESCE(${candidates.map(cleanedColumn).join(', ')})`
    ),
  };
};

const {
  seenEvals: SEEN_EVALS,
  stats: ATTRIBUTE_STATS,
  cleanedEvals: CLEANED_EVALS,
  evals: ATTRIBUTE_EVALS,
} = attributeQueryParts(SESSION_ATTRIBUTE_FIELDS, SESSION_ATTRIBUTE_GROUPS);

/**
 * The thresholds as `float` fields store them: EDOT Browser's `browser.web_vital.value` is a float,
 * so a CLS of 0.1 reads back as 0.10000000149011612 and must still be good.
 */
const asFloat = (value: number): string => String(Math.fround(value));

// A column per web vital, so that its stats need no filter and compare a number, not a string.
const VITAL_EVALS = CORE_WEB_VITALS.map(
  (vital) => `${vital} = CASE(vital == ${escapeStringValue(vital)}, vital_value, null)`
);

/**
 * A session's latest values of `column`, up to `SESSIONS_HISTOGRAM_MAX_SAMPLES`, for its histogram:
 * a longer session keeps its latest ones, not its lowest.
 */
const samplesOf = (column: string): string =>
  `TOP(@timestamp, ${SESSIONS_HISTOGRAM_MAX_SAMPLES}, "desc", ${column}) WHERE ${column} IS NOT NULL`;

const vitalStatsOf = (vital: CoreWebVital): Stat[] => {
  const { good, needsImprovement } = CORE_WEB_VITAL_THRESHOLDS[vital];
  return [
    [`${vital}_p75`, `PERCENTILE(${vital}, 75)`],
    [`${vital}_samples`, `COUNT(${vital})`],
    [`${vital}_good`, `COUNT(*) WHERE ${vital} <= ${asFloat(good)}`],
    [`${vital}_up_to_needs_improvement`, `COUNT(*) WHERE ${vital} <= ${asFloat(needsImprovement)}`],
    [`${vital}_values`, samplesOf(vital)],
  ];
};

/** The `is_http_request` and `no_response` columns that `HTTP_REQUEST_STATS` count. */
export const HTTP_REQUEST_EVALS = `is_http_request = COALESCE(${KIND} == ${escapeStringValue(
  SPAN_KIND_CLIENT
)}, false) AND TO_STRING(${HTTP_REQUEST_METHOD}) IS NOT NULL,
       no_response = COALESCE(${STATUS_CODE} == ${escapeStringValue(SPAN_STATUS_ERROR)}, false)`;

/**
 * The requests with a known outcome, and the failed ones, as the applications list counts them.
 * A filter already counts null as false: a `COALESCE` of the status made the mobile query 3x
 * slower, as it filters every column of the page for each event without a status. `TO_LONG`
 * resolves a mapping conflict when a log stream dynamically maps the status code as another type,
 * and folds away to a no-op when every index maps it as `long`.
 */
export const HTTP_REQUEST_CONDITIONS = {
  http_request_count: `is_http_request AND (TO_LONG(${HTTP_RESPONSE_STATUS_CODE}) IS NOT NULL OR no_response)`,
  http_failed_request_count: `is_http_request AND (TO_LONG(${HTTP_RESPONSE_STATUS_CODE}) >= 400 OR no_response)`,
};

export const HTTP_REQUEST_STATS: Stat[] = Object.entries(HTTP_REQUEST_CONDITIONS).map(
  ([column, condition]): Stat => [column, `COUNT(*) WHERE ${condition}`]
);

const SESSION_STATS: Stat[] = [
  ['start_time', 'MIN(@timestamp)'],
  ['end_time', 'MAX(@timestamp)'],
  ['event_count', 'COUNT(*)'],
  ['page_view_count', 'COUNT(*) WHERE is_page_view'],
  ['page_load_count', `COUNT(*) WHERE event == ${escapeStringValue(EVENT_NAVIGATION_TIMING)}`],
  ['click_count', 'COUNT(*) WHERE is_click'],
  ['js_error_count', `COUNT(*) WHERE event == ${escapeStringValue(EVENT_EXCEPTION)}`],
  ['rage_click_count', `COUNT(*) WHERE event == ${escapeStringValue(EVENT_RAGE_CLICK)}`],
  ['dead_click_count', `COUNT(*) WHERE event == ${escapeStringValue(EVENT_DEAD_CLICK)}`],
  ['error_click_count', `COUNT(*) WHERE event == ${escapeStringValue(EVENT_ERROR_CLICK)}`],
  ['frustration_count', 'COUNT(*) WHERE is_frustration'],
  ...HTTP_REQUEST_STATS,
  // When the latest JS errors and failed requests happened, to tell the journey pages they were on.
  ['js_error_times', `TOP(js_error_time, ${SESSIONS_ISSUE_TIMES}, "desc")`],
  ['failed_request_times', `TOP(failed_request_time, ${SESSIONS_ISSUE_TIMES}, "desc")`],
  // The duration of the HTTP requests that report one, in nanoseconds, as the spans store it: the
  // Overview's average request latency adds these up over sessions.
  ['http_request_duration_sum', `SUM(${DURATION}) WHERE is_http_request`],
  ['http_timed_request_count', `COUNT(${DURATION}) WHERE is_http_request`],
  // The share of sessions EDOT Browser records, which the session keeps. Its events without one,
  // such as the replay records, read as 1, so the lowest is the session's.
  ['sampling_rate', `MIN(${SESSION_RATE_COLUMN})`],
  ...ATTRIBUTE_STATS,
];

const FRUSTRATION_FILTER = `${OTEL_EVENT_NAME} IN (${texts(FRUSTRATION_EVENTS)})`;

const VITAL_STATS: Stat[] = CORE_WEB_VITALS.flatMap(vitalStatsOf);

const LOAD_TIME_STATS: Stat[] = [
  ['load_time_p75', 'PERCENTILE(load_time, 75)'],
  ['load_time_samples', 'COUNT(load_time)'],
  ['load_time_values', samplesOf('load_time')],
];

// A session without a web vital or a timed page load has no row in that branch.
const BRANCH_COUNT_EVALS = [...VITAL_STATS, ...LOAD_TIME_STATS].flatMap(([column, aggregation]) =>
  aggregation.startsWith('COUNT(') ? [`${column} = COALESCE(${column}, 0)`] : []
);

// Only one branch has each of these columns, so its row is the only non-null value. The samples
// are lists, which `TOP` keeps whole, duplicates included, where `MAX` would keep the highest.
const MERGED_STATS: Stat[] = [...SESSION_STATS, ...VITAL_STATS, ...LOAD_TIME_STATS].map(
  ([column, aggregation]) => [
    column,
    aggregation.startsWith('TOP(')
      ? `TOP(${column}, ${SESSIONS_HISTOGRAM_MAX_SAMPLES}, "asc")`
      : `MAX(${column})`,
  ]
);

// The branch filters are on the source fields: the COALESCE of `event` and `span` keeps Lucene
// from applying them. Dynamically mapped numeric values are filtered after `TO_DOUBLE(...)` so a
// `long`/`float` mapping conflict across backing indices does not fail the query.
const PAGE_VIEW_FILTER = `${OTEL_EVENT_NAME} IN (${texts(PAGE_VIEW_EVENTS)})`;
const DOCUMENT_LOAD = escapeStringValue(EVENT_DOCUMENT_LOAD);
const SAME_DOCUMENT = attributeField(BROWSER_NAVIGATION_SAME_DOCUMENT);
const WEB_VITAL_FILTER = `${OTEL_EVENT_NAME} == ${escapeStringValue(
  EVENT_WEB_VITAL
)} OR ${OTEL_SPAN_NAME} == ${escapeStringValue(EVENT_WEB_VITAL)}`;
// Page loads without a load event are counted but have no load time, as in the Overview.
const LOAD_TIME_FILTER = `${OTEL_EVENT_NAME} == ${escapeStringValue(EVENT_NAVIGATION_TIMING)}`;

export const renderStats = (stats: readonly Stat[], indent: string): string =>
  stats.map(([column, aggregation]) => `${column} = ${aggregation}`).join(`,\n${indent}`);

/** The sessions' events a summary query reads: from up to the longest session before the window. */
export interface RebuildWindow {
  changedTo: string;
  rebuildFrom: string;
}

/** The query that rebuilds the summaries of `sessionIds`, one row per session. */
export type SummaryQueryOf = (
  window: RebuildWindow,
  sessionIds: readonly string[],
  maxRows?: number,
  sources?: string
) => SummaryQuery;

/** A session as the summary query's rows key it: its service and lowercased id. */
export interface SessionKey {
  service: string;
  session: string;
}

/**
 * A query whose rows join the summary query's, read for exactly the sessions the summary query
 * returned (`keys`), so a summary response cut at the row limit never joins another session's row.
 * `sessionIds` are the batch's ids of those sessions as the events have them, to find their events.
 */
export type SupplementQueryOf = (
  window: RebuildWindow,
  sessionIds: readonly string[],
  keys: readonly SessionKey[],
  maxRows?: number,
  sources?: string
) => SummaryQuery;

/** The column a companion's rows are sorted on, which a next page starts after. */
export const PAGE_KEY_COLUMN = 'page_key';

/**
 * A companion's summary query: several rows per session, sorted on `PAGE_KEY_COLUMN`, and only
 * those after `after` when given.
 */
export type CompanionQueryOf = (
  window: RebuildWindow,
  sessionIds: readonly string[],
  maxRows?: number,
  after?: string,
  sources?: string
) => SummaryQuery;

/**
 * One row per session of `sessionIds`, rebuilt from its events since `?rebuild_from`: its counts,
 * times, latest attributes, web vitals and load time, and its journey. Distinct URLs keep revisits
 * from crowding out the journey; a separate branch keeps recent visits for issue attribution.
 * LAST takes the ordered lists intact from the only row with a visit count.
 */
export const sessionSummaryQuery: SummaryQueryOf = (
  { changedTo, rebuildFrom },
  sessionIds,
  maxRows = ESQL_MAX_ROWS,
  sources
) => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
${browserSessionEvents('rebuild_from', 'changed_to', sources)}
  AND ${SOURCE_SESSION_ID_FIELD} IN (${texts(sessionIds)})
| EVAL event = COALESCE(${OTEL_EVENT_NAME}, ""), span = COALESCE(${OTEL_SPAN_NAME}, "")
| EVAL is_page_view = event IN (${texts(PAGE_VIEW_EVENTS)}),
       is_click = event IN (${texts(CLICK_EVENTS)}) OR span IN (${texts(CLICK_EVENTS)}),
       is_frustration = event IN (${texts(FRUSTRATION_EVENTS)}),
       ${HTTP_REQUEST_EVALS},
       ${sessionRateEval()},
       ${SEEN_EVALS.join(',\n       ')}
| EVAL js_error_time = CASE(event == ${escapeStringValue(EVENT_EXCEPTION)}, @timestamp, null),
       failed_request_time = CASE(${HTTP_REQUEST_CONDITIONS.http_failed_request_count}, @timestamp, null)
| FORK (STATS ${renderStats(SESSION_STATS, '              ')}
          BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = ${SOURCE_SESSION_ID_FIELD})
       (WHERE ${FRUSTRATION_FILTER} AND ${SOURCE_CSS_SELECTOR_FIELD} IS NOT NULL
        | STATS target_signals = COUNT(*)
            BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = ${SOURCE_SESSION_ID_FIELD}, target = ${SOURCE_CSS_SELECTOR_FIELD})
       (WHERE ${FRUSTRATION_FILTER} AND ${SOURCE_URL_FIELD} IS NOT NULL
        | STATS url_signals = COUNT(*)
            BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = ${SOURCE_SESSION_ID_FIELD}, frustration_url = ${SOURCE_URL_FIELD})
       (WHERE ${PAGE_VIEW_FILTER}
        | STATS first_view = MIN(@timestamp), last_view = MAX(@timestamp)
            BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = ${SOURCE_SESSION_ID_FIELD}, page_url = ${SOURCE_URL_FIELD}, page_route = ${SOURCE_URL_TEMPLATE_FIELD})
       (WHERE ${PAGE_VIEW_FILTER} OR ${OTEL_SPAN_NAME} == ${DOCUMENT_LOAD}
        | EVAL visit_url = ${pageRefOf(SOURCE_URL_TEMPLATE_FIELD, SOURCE_URL_FIELD)}
        | STATS visit_count = COUNT(*) WHERE is_page_view,
                visit_urls = TOP(@timestamp, ${SESSIONS_VISIT_CANDIDATES}, "desc", visit_url) WHERE is_page_view,
                visit_starts = TOP(@timestamp, ${SESSIONS_VISIT_CANDIDATES}, "desc") WHERE is_page_view,
                load_navigations = TOP(@timestamp, ${SESSIONS_VISIT_CANDIDATES}, "desc") WHERE is_page_view AND TO_STRING(${SAME_DOCUMENT}) == "false",
                document_urls = TOP(@timestamp, ${SESSIONS_VISIT_CANDIDATES}, "desc", visit_url) WHERE span == ${DOCUMENT_LOAD},
                document_starts = TOP(@timestamp, ${SESSIONS_VISIT_CANDIDATES}, "desc") WHERE span == ${DOCUMENT_LOAD}
            BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = ${SOURCE_SESSION_ID_FIELD})
       (WHERE ${WEB_VITAL_FILTER}
        | EVAL vital = TO_LOWER(TO_STRING(${SOURCE_WEB_VITAL_NAME_FIELD})), vital_value = TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD})
        | WHERE vital_value IS NOT NULL
        | EVAL ${VITAL_EVALS.join(', ')}
        | STATS ${renderStats(VITAL_STATS, '                ')}
            BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = ${SOURCE_SESSION_ID_FIELD})
       (WHERE ${LOAD_TIME_FILTER}
        | EVAL load_time = TO_DOUBLE(${SOURCE_LOAD_EVENT_END_FIELD})
        | WHERE load_time IS NOT NULL
        | STATS ${renderStats(LOAD_TIME_STATS, '                ')}
            BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = ${SOURCE_SESSION_ID_FIELD})
| EVAL page_ref = ${pageRefOf('page_route', 'page_url')}
| STATS ${renderStats(MERGED_STATS, '        ')},
        frustration_targets = TOP(target_signals, ${SESSIONS_FRUSTRATION_VALUES}, "desc", target) WHERE target IS NOT NULL,
        frustration_urls = TOP(url_signals, ${SESSIONS_FRUSTRATION_URL_CANDIDATES}, "desc", frustration_url) WHERE frustration_url IS NOT NULL,
        pages = TOP(first_view, ${SESSIONS_JOURNEY_URL_CANDIDATES}, "asc", page_ref) WHERE page_url IS NOT NULL,
        visit_urls = LAST(visit_urls, visit_count),
        visit_starts = LAST(visit_starts, visit_count),
        load_navigations = LAST(load_navigations, visit_count),
        document_urls = LAST(document_urls, visit_count),
        document_starts = LAST(document_starts, visit_count),
        visit_count = MAX(visit_count),
        exit = LAST(page_ref, last_view) WHERE page_url IS NOT NULL
  BY service, session
| EVAL ${CLEANED_EVALS.join(',\n       ')}
| EVAL ${ATTRIBUTE_EVALS.join(',\n       ')}
| EVAL ${BRANCH_COUNT_EVALS.join(', ')}
| DROP ${RAW_PREFIX}*, ${CLEANED_PREFIX}*
| LIMIT ${maxRows}`,
  params: [{ rebuild_from: rebuildFrom }, { changed_to: changedTo }],
});

/**
 * Counts `elastic.replay.start` records in `logs-rum.replay.otel-*` for the sessions a browser
 * summary batch returned, so the 7-branch summary FORK never scans session replay shards.
 */
export const browserReplayStartQuery: SupplementQueryOf = (
  { changedTo, rebuildFrom },
  sessionIds,
  keys,
  maxRows = ESQL_MAX_ROWS
) => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
FROM ${OTEL_REPLAY_LOGS_INDEX}
| WHERE @timestamp >= ?rebuild_from AND @timestamp < ?changed_to
  AND ${BROWSER_REPLAY_CONDITION}
  AND ${OTEL_EVENT_NAME} == ${escapeStringValue(EVENT_REPLAY_START)}
  AND ${SOURCE_SESSION_ID_FIELD} IS NOT NULL AND ${SOURCE_SESSION_ID_FIELD} != ""
  AND ${SOURCE_SERVICE_NAME_FIELD} IS NOT NULL AND ${SOURCE_SERVICE_NAME_FIELD} != ""
| STATS replay_start_count = COUNT(*)
  BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = ${SOURCE_SESSION_ID_FIELD}
| LIMIT ${maxRows}`,
  params: [{ rebuild_from: rebuildFrom }, { changed_to: changedTo }],
  filter: {
    bool: {
      filter: [
        { terms: { [SOURCE_SESSION_ID_FIELD]: [...sessionIds] } },
        { terms: { [SOURCE_SERVICE_NAME_FIELD]: uniq(keys.map(({ service }) => service)) } },
      ],
    },
  },
});

const MINUTE_MS = 60 * 1000;

/** Formats a bucket width in ms as an ES|QL time span literal. */
const esqlBucketInterval = (bucketMs: number): string =>
  bucketMs % MINUTE_MS === 0
    ? `${bucketMs / MINUTE_MS} minutes`
    : `${Math.max(1, Math.round(bucketMs / 1000))} seconds`;

/** Per-bucket raw event counts over `[changedFrom, changedTo)` using the platform's exact filter. */
export const bucketEventCountsQuery = (
  window: ChangedWindow,
  events: SessionEvents,
  bucketMs: number,
  maxRows: number = ESQL_MAX_ROWS
): SummaryQuery => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
${events('changed_from', 'changed_to')}
| STATS events = COUNT(*) BY bucket = BUCKET(@timestamp, ${esqlBucketInterval(bucketMs)})
| LIMIT ${maxRows}`,
  params: windowParams(window),
});

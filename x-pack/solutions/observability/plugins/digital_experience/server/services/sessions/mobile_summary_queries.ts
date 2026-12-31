/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BasicPrettyPrinter, esql, type ESQLAstExpression } from '@elastic/esql';
import {
  DURATION,
  HTTP_RESPONSE_STATUS_CODE,
  KIND,
  OTEL_EVENT_NAME,
  TELEMETRY_SDK_LANGUAGE,
} from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { uniq } from 'lodash';
import {
  CRASH_EVENTS,
  DATA_STREAM_TYPE,
  EVENT_DEVICE_APP_LIFECYCLE,
  EVENT_REPLAY_EVENT,
  EVENT_REPLAY_START,
  EVENT_SCREEN_CLICK,
  EVENT_WIDGET_CLICK,
  LOGS_DATA_STREAM_TYPE,
  OS_NAME,
  OTEL_MOBILE_SESSION_SOURCES,
  OTEL_MOBILE_TELEMETRY_LOGS_INDEX,
  OTEL_MOBILE_TRACES_INDEX,
  OTEL_REPLAY_LOGS_INDEX,
  OTEL_SCOPE_NAME,
  OTEL_SPAN_ID,
  OTEL_SPAN_NAME,
  OTEL_TRACE_ID,
  SCREEN_LOAD_SPAN,
  SPAN_KIND_CLIENT,
  TELEMETRY_DISTRO_NAME,
  VIEW_CONTROLLER_SCOPE,
  resourceAttributeField,
} from '../../../common/otel_data';
import {
  APP_START_EVENT,
  MAX_APP_START_MS,
  START_TYPE_LIST,
} from '../../../common/mobile/app_starts';
import { CRASH_TIME, SENT_LATE } from '../../../common/mobile/crash_time';
import { mobileSelector } from '../../../common/mobile/selector';
import {
  JAVASCRIPT_EXCEPTION_SOURCE,
  JAVASCRIPT_EXCEPTION_SUFFIX,
  reportOsVersion,
  reportRelease,
} from '../../../common/mobile/crash_fingerprint';
import { FREEZE_KINDS, MOBILE_FIELDS, nonEmpty } from '../../../common/mobile/fields';
import {
  HTTP_CANCELLED_ERROR_TYPES,
  httpRequestFailedCondition,
} from '../../../common/mobile/network';
import { BOUNDED_HANG_BINS, HANG_DURATION_BINS } from '../../../common/mobile/freezes';
import { MOBILE_MAX_CRASH_DELAY_HOURS, SESSIONS_MAX_SESSION_HOURS } from '../../../common/sessions';
import { SESSION_ATTRIBUTE_FIELDS } from '../../../common/session_attribute_fields';
import {
  NULLIFY_UNMAPPED_FIELDS,
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import {
  CLEANED_PREFIX,
  ESQL_MAX_ROWS,
  HTTP_REQUEST_EVALS,
  RAW_PREFIX,
  attributeQueryParts,
  renderStats,
  sessionEventsOf,
  texts,
  type Stat,
  type SummaryQueryOf,
  type SupplementQueryOf,
} from './summary_queries';

/** Candidate source fields per mobile attribute, in priority order. */
export const MOBILE_SESSION_ATTRIBUTE_FIELDS = {
  environment: SESSION_ATTRIBUTE_FIELDS.environment,
  user: SESSION_ATTRIBUTE_FIELDS.user,
  appVersion: ['resource.attributes.service.version'],
  // EDOT iOS writes `service.build` with its legacy attribute names.
  appBuildId: ['resource.attributes.app.build_id', 'resource.attributes.service.build'],
  // A random id per install, which both SDKs send, unlike the opt-in user.
  appInstallationId: ['resource.attributes.app.installation.id'],
  // The identifier both SDKs send, such as `iPhone15,2`: marketing names in the same column would
  // count one device twice.
  deviceModel: ['resource.attributes.device.model.identifier'],
  deviceManufacturer: ['resource.attributes.device.manufacturer'],
  os: ['resource.attributes.os.name'],
  osVersion: ['resource.attributes.os.version'],
  networkConnectionType: ['attributes.network.connection.type'],
  countryIso: SESSION_ATTRIBUTE_FIELDS.countryIso,
  region: SESSION_ATTRIBUTE_FIELDS.region,
  city: SESSION_ATTRIBUTE_FIELDS.city,
} as const;

export type MobileSessionAttribute = keyof typeof MOBILE_SESSION_ATTRIBUTE_FIELDS;

/** Attributes read from the same event, as `SESSION_ATTRIBUTE_GROUPS`. */
export const MOBILE_SESSION_ATTRIBUTE_GROUPS = {
  environment: ['environment'],
  user: ['user'],
  app: ['appVersion', 'appBuildId', 'appInstallationId'],
  device: ['deviceModel', 'deviceManufacturer', 'os', 'osVersion'],
  network: ['networkConnectionType'],
  geo: ['countryIso', 'region', 'city'],
} as const satisfies Record<string, readonly MobileSessionAttribute[]>;

/**
 * Both SDKs send a crash on the next launch, with that launch's app, OS and network, so a crash
 * only decides the attributes of a session without any other event: a century back, it ranks
 * below every other event the query reads.
 */
const ATTRIBUTE_RANK = `attribute_rank = CASE(is_crash, @timestamp - 100 years, @timestamp)`;

const {
  seenEvals: SEEN_EVALS,
  stats: ATTRIBUTE_STATS,
  cleanedEvals: CLEANED_EVALS,
  evals: ATTRIBUTE_EVALS,
} = attributeQueryParts(
  MOBILE_SESSION_ATTRIBUTE_FIELDS,
  MOBILE_SESSION_ATTRIBUTE_GROUPS,
  'attribute_rank'
);

/**
 * How far before its window a changed mobile session is rebuilt from: a crash sent up to
 * `MOBILE_MAX_CRASH_DELAY_HOURS` late still sees every other event of its session.
 */
export const MOBILE_REBUILD_HOURS = SESSIONS_MAX_SESSION_HOURS + MOBILE_MAX_CRASH_DELAY_HOURS;

const NANOSECONDS_PER_MILLISECOND = 1_000_000;

const LATE_CRASH = `COALESCE(${OTEL_EVENT_NAME} IN (${texts(
  CRASH_EVENTS
)}) AND ${SENT_LATE}, false)`;

// The events of the indices' own resource attributes, which is where the sessions are read from.
const MOBILE_SDK = BasicPrettyPrinter.print(
  mobileSelector({
    distroName: esql.col(resourceAttributeField(TELEMETRY_DISTRO_NAME)),
    osName: esql.col(resourceAttributeField(OS_NAME)),
    sdkLanguage: esql.col(resourceAttributeField(TELEMETRY_SDK_LANGUAGE)),
  })
);

export const MOBILE_REPLAY_CONDITION = MOBILE_SDK;

/**
 * The EDOT Android and EDOT iOS telemetry events with a session and an application, excluding late
 * crashes, session replay streams, and browser-only streams. `has_replay` is read separately from
 * `logs-rum.replay.otel-*` via `mobileReplayStartQuery`.
 */
const MOBILE_SESSION_CONDITION = `${MOBILE_SDK}
  AND NOT ${LATE_CRASH}
  AND (${OTEL_EVENT_NAME} IS NULL OR ${OTEL_EVENT_NAME} != ${escapeStringValue(
    EVENT_REPLAY_EVENT
  )})`;

export const mobileSessionEvents = sessionEventsOf(
  MOBILE_SESSION_CONDITION,
  OTEL_MOBILE_SESSION_SOURCES
);

/** `mobileSessionEvents` of the telemetry logs alone, which hold every crash and freeze. */
export const mobileSessionLogEvents = sessionEventsOf(
  MOBILE_SESSION_CONDITION,
  OTEL_MOBILE_TELEMETRY_LOGS_INDEX
);

/** `mobileSessionEvents` of the traces alone, which hold every HTTP request span. */
export const mobileSessionTraceEvents = sessionEventsOf(
  MOBILE_SESSION_CONDITION,
  OTEL_MOBILE_TRACES_INDEX
);

// A span can carry `elastic.error.kind` too, but only a log record is a freeze report, as the crash
// groups and their detail read them.
const IS_LOG_RECORD = `${DATA_STREAM_TYPE} == ${escapeStringValue(LOGS_DATA_STREAM_TYPE)}`;

const {
  errorKind: ERROR_KIND,
  errorDuration: ERROR_DURATION,
  errorThreshold: ERROR_THRESHOLD,
  errorUserPerceived: ERROR_USER_PERCEIVED,
  exceptionType: EXCEPTION_TYPE_FIELD,
  exceptionSource: EXCEPTION_SOURCE_FIELD,
  startType: START_TYPE_FIELD,
  appStartDuration: APP_START_DURATION,
} = MOBILE_FIELDS;

const IOS_APP_STATE = 'attributes.ios.app.state';
const ANDROID_APP_STATE = 'attributes.android.app.state';

/**
 * The `app.state` values of a lifecycle event that show the app in front of the user, or out of
 * sight, per SDK: they tell a foreground session from a background-only one. EDOT Android's
 * `created` counts as foreground, as it comes before an activity resumes, so a start that only
 * runs in the background, e.g. for a push message, is a foreground session if the SDK reports it
 * `created`.
 */
const FOREGROUND_APP_STATES = {
  ios: ['active', 'inactive', 'foreground'],
  android: ['created', 'foreground'],
} as const;
const BACKGROUND_APP_STATES = {
  ios: ['background', 'terminate'],
  android: ['background'],
} as const;

/** `is_foreground_lifecycle` or `is_background_lifecycle`: a lifecycle event of one of the states. */
const lifecycleCondition = (states: typeof FOREGROUND_APP_STATES | typeof BACKGROUND_APP_STATES) =>
  `event == ${escapeStringValue(EVENT_DEVICE_APP_LIFECYCLE)} AND COALESCE(TO_STRING(${IOS_APP_STATE}) IN (${texts(
    states.ios
  )}) OR TO_STRING(${ANDROID_APP_STATE}) IN (${texts(states.android)}), false)`;

/** The hang duration bins as conditions over `hang_duration_ms`: each from the end of the last. */
const HANG_BIN_CONDITIONS = HANG_DURATION_BINS.map((bin) => {
  const index = BOUNDED_HANG_BINS.findIndex((bounded) => bounded.bin === bin);
  const previous = index < 0 ? BOUNDED_HANG_BINS.length - 1 : index - 1;
  const from = previous >= 0 ? BOUNDED_HANG_BINS[previous].endMs : 0;
  const upTo = index >= 0 ? ` AND hang_duration_ms < ${BOUNDED_HANG_BINS[index].endMs}` : '';
  return { bin, condition: `is_hang AND hang_duration_ms >= ${from}${upTo}` };
});

/** `start_cold_ms` and `start_warm_ms`: the duration of a start of that type, null elsewhere. */
const START_EVALS = START_TYPE_LIST.map(
  (type) => `start_${type}_ms = CASE(
         event == ${escapeStringValue(APP_START_EVENT)}
           AND TO_STRING(${START_TYPE_FIELD}) == ${escapeStringValue(type)}
           AND TO_DOUBLE(${APP_START_DURATION}) >= 0
           AND TO_DOUBLE(${APP_START_DURATION}) <= ${MAX_APP_START_MS},
         TO_DOUBLE(${APP_START_DURATION}),
         null)`
);

const fromIosReport = (field: string, value: ESQLAstExpression): string =>
  `${field} = COALESCE(${BasicPrettyPrinter.expression(nonEmpty(value))}, ${field})`;

// An EDOT iOS report carries the release and OS that crashed, which the launch sending it may have
// updated: a session with nothing but the report must not take the next launch's.
const IOS_REPORT_EVALS = [
  fromIosReport(MOBILE_SESSION_ATTRIBUTE_FIELDS.appVersion[0], reportRelease()),
  fromIosReport(MOBILE_SESSION_ATTRIBUTE_FIELDS.osVersion[0], reportOsVersion()),
];

/**
 * The requests with a known outcome, and the failed ones, as the Network tab classifies them: a
 * 4xx or 5xx status, or no status with an error span status. The status 0 counts as none, as no
 * response came back. The browser's summaries count any status of 400 or more, or any error span
 * status, as failed. A filter counts null as false.
 */
const MOBILE_HTTP_STATUS = `TO_LONG(${HTTP_RESPONSE_STATUS_CODE})`;
const MOBILE_HTTP_REQUEST_CONDITIONS = {
  http_request_count: `is_http_request AND ((${MOBILE_HTTP_STATUS} IS NOT NULL AND ${MOBILE_HTTP_STATUS} != 0) OR no_response)`,
  http_failed_request_count: `is_http_request AND ${httpRequestFailedCondition({
    status: MOBILE_HTTP_STATUS,
    hasNoResponse: 'no_response',
  })}`,
};

const MOBILE_SESSION_STATS: Stat[] = [
  ['start_time', 'MIN(event_time)'],
  ['end_time', 'MAX(event_time)'],
  ['event_count', 'COUNT(@timestamp)'],
  ['crash_count', 'COUNT(*) WHERE is_crash'],
  ['exception_count', `COUNT(${EXCEPTION_TYPE_FIELD})`],
  ['native_crash_count', 'COUNT(*) WHERE is_native_crash'],
  ['anr_count', 'COUNT(*) WHERE is_anr'],
  ['perceived_anr_count', 'COUNT(*) WHERE is_perceived_anr'],
  ['hang_count', 'COUNT(*) WHERE is_hang'],
  ...HANG_BIN_CONDITIONS.map(({ bin, condition }): Stat => [
    `hang_bin_${bin}`,
    `COUNT(*) WHERE ${condition}`,
  ]),
  ['hang_thresholds_ms', 'VALUES(hang_threshold_ms) WHERE is_hang'],
  ...START_TYPE_LIST.flatMap((type): Stat[] => [
    [`start_${type}_sum_ms`, `SUM(start_${type}_ms)`],
    [`start_${type}_count`, `COUNT(start_${type}_ms)`],
  ]),
  ['screen_view_count', 'COUNT(*) WHERE is_screen_view'],
  // The screens the session showed, as the events name them, for the Overview's screen filter.
  ['screen_names', `VALUES(${MOBILE_FIELDS.screenName})`],
  ['tap_count', `COUNT(*) WHERE event IN (${texts([EVENT_WIDGET_CLICK, EVENT_SCREEN_CLICK])})`],
  ['foreground_lifecycle_count', 'COUNT(*) WHERE is_foreground_lifecycle'],
  ['background_lifecycle_count', 'COUNT(*) WHERE is_background_lifecycle'],
  // EDOT Android and EDOT iOS export from a disk buffer at least once, so a retried export can
  // store the same span twice.
  ...Object.entries(MOBILE_HTTP_REQUEST_CONDITIONS).map(([column, condition]): Stat => [
    column,
    `COUNT_DISTINCT(${OTEL_SPAN_ID}) WHERE ${condition}`,
  ]),
  ...ATTRIBUTE_STATS,
];

/**
 * Leaves the requests the SDKs mark as cancelled out of the session's HTTP request counts and
 * durations, as the Network tab drops them. No clause at all while no marker is agreed.
 */
export const cancelledRequestEval = (
  cancelledErrorTypes: readonly string[] = HTTP_CANCELLED_ERROR_TYPES
): string =>
  cancelledErrorTypes.length > 0
    ? `\n| EVAL is_http_request = is_http_request AND NOT COALESCE(${
        MOBILE_FIELDS.errorType
      } IN (${texts(cancelledErrorTypes)}), false)`
    : '';

/**
 * Each id with its lowercase and uppercase: the sessions are keyed by the lowercased id, while the
 * events keep the case their SDK sent, and `IN` compares case-sensitively.
 */
export const sessionIdVariants = (sessionIds: readonly string[]): string[] => [
  ...new Set(sessionIds.flatMap((id) => [id, id.toLowerCase(), id.toUpperCase()])),
];

/**
 * One row per session of `sessionIds`, rebuilt from its events since `?rebuild_from`: its counts,
 * times and latest attributes. A crash counts at the time it happened, as the Crashes tab does.
 */
export const mobileSessionSummaryQuery: SummaryQueryOf = (
  { changedTo, rebuildFrom },
  sessionIds,
  maxRows = ESQL_MAX_ROWS,
  sources
) => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
${mobileSessionEvents('rebuild_from', 'changed_to', sources)}
  AND ${SOURCE_SESSION_ID_FIELD} IN (${texts(sessionIdVariants(sessionIds))})
| EVAL ${IOS_REPORT_EVALS.join(',\n       ')}
| EVAL event = COALESCE(${OTEL_EVENT_NAME}, "")
| EVAL is_crash = event IN (${texts(CRASH_EVENTS)}),
       is_screen_view = COALESCE(${OTEL_SCOPE_NAME} == ${escapeStringValue(
         VIEW_CONTROLLER_SCOPE
       )} OR ${OTEL_SPAN_NAME} == ${escapeStringValue(SCREEN_LOAD_SPAN)}, false),
       is_foreground_lifecycle = ${lifecycleCondition(FOREGROUND_APP_STATES)},
       is_background_lifecycle = ${lifecycleCondition(BACKGROUND_APP_STATES)},
       is_native_crash = is_crash AND NOT COALESCE(${EXCEPTION_TYPE_FIELD} LIKE ${escapeStringValue(
         `*${JAVASCRIPT_EXCEPTION_SUFFIX}`
       )} OR ${EXCEPTION_SOURCE_FIELD} == ${escapeStringValue(JAVASCRIPT_EXCEPTION_SOURCE)}, false),
       error_kind = TO_STRING(${ERROR_KIND}),
       ${HTTP_REQUEST_EVALS},
       ${ATTRIBUTE_RANK},
       ${SEEN_EVALS.join(',\n       ')}${cancelledRequestEval()}
| EVAL is_anr = ${IS_LOG_RECORD} AND error_kind == ${escapeStringValue(FREEZE_KINDS.anr)},
       is_hang = ${IS_LOG_RECORD} AND error_kind == ${escapeStringValue(FREEZE_KINDS.hang)}
| EVAL is_perceived_anr = is_anr AND COALESCE(TO_BOOLEAN(${ERROR_USER_PERCEIVED}), true),
       hang_duration_ms = TO_DOUBLE(${ERROR_DURATION}),
       hang_threshold_ms = TO_LONG(${ERROR_THRESHOLD}),
       ${START_EVALS.join(',\n       ')}
| EVAL event_time = CASE(is_crash, ${CRASH_TIME}, @timestamp)
| STATS ${renderStats(MOBILE_SESSION_STATS, '        ')}
  BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = TO_LOWER(${SOURCE_SESSION_ID_FIELD})
| EVAL ${CLEANED_EVALS.join(',\n       ')}
| EVAL ${ATTRIBUTE_EVALS.join(',\n       ')}
| DROP ${RAW_PREFIX}*, ${CLEANED_PREFIX}*
| LIMIT ${maxRows}`,
  params: [{ rebuild_from: rebuildFrom }, { changed_to: changedTo }],
});

/**
 * One row per session of `keys`, the sessions of `sessionIds` the summary query returned, with the
 * summed duration and count of its timed HTTP requests, each request once: a retried export can
 * store a span twice, so the durations are taken per trace and span id first. Requests without a
 * span id are left out, as the request counts leave them out. The sessions and services are a
 * Query DSL filter, so the statement does not grow with the batch. Its events are a subset of the
 * summary query's, which returns every service and session of the batch unless one session filled
 * it, so each row joins a summary row by `service` and `session`.
 */
export const mobileSessionRequestDurationQuery: SupplementQueryOf = (
  { changedTo, rebuildFrom },
  sessionIds,
  keys,
  maxRows = ESQL_MAX_ROWS,
  sources
) => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
${mobileSessionTraceEvents('rebuild_from', 'changed_to', sources)}
  AND ${KIND} == ${escapeStringValue(SPAN_KIND_CLIENT)}
  AND TO_DOUBLE(${DURATION}) >= 0 AND ${OTEL_SPAN_ID} IS NOT NULL
| EVAL ${HTTP_REQUEST_EVALS}${cancelledRequestEval()}
| WHERE is_http_request
| STATS http_duration_ms = MAX(TO_DOUBLE(${DURATION}) / ${NANOSECONDS_PER_MILLISECOND})
  BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = TO_LOWER(${SOURCE_SESSION_ID_FIELD}),
     trace = ${OTEL_TRACE_ID}, span = ${OTEL_SPAN_ID}
| STATS http_request_duration_sum_ms = SUM(http_duration_ms),
        http_request_duration_count = COUNT(*)
  BY service, session
| LIMIT ${maxRows}`,
  params: [{ rebuild_from: rebuildFrom }, { changed_to: changedTo }],
  filter: {
    bool: {
      filter: [
        { terms: { [SOURCE_SESSION_ID_FIELD]: sessionIdVariants(sessionIds) } },
        { terms: { [SOURCE_SERVICE_NAME_FIELD]: uniq(keys.map(({ service }) => service)) } },
      ],
    },
  },
});

/**
 * Counts `elastic.replay.start` records in `logs-rum.replay.otel-*` for the sessions a mobile
 * summary batch returned, so the mobile summary query never scans session replay shards.
 */
export const mobileReplayStartQuery: SupplementQueryOf = (
  { changedTo, rebuildFrom },
  sessionIds,
  keys,
  maxRows = ESQL_MAX_ROWS
) => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
FROM ${OTEL_REPLAY_LOGS_INDEX}
| WHERE @timestamp >= ?rebuild_from AND @timestamp < ?changed_to
  AND ${MOBILE_REPLAY_CONDITION}
  AND ${OTEL_EVENT_NAME} == ${escapeStringValue(EVENT_REPLAY_START)}
  AND ${SOURCE_SESSION_ID_FIELD} IS NOT NULL AND ${SOURCE_SESSION_ID_FIELD} != ""
  AND ${SOURCE_SERVICE_NAME_FIELD} IS NOT NULL AND ${SOURCE_SERVICE_NAME_FIELD} != ""
| STATS replay_start_count = COUNT(*)
  BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = TO_LOWER(${SOURCE_SESSION_ID_FIELD})
| LIMIT ${maxRows}`,
  params: [{ rebuild_from: rebuildFrom }, { changed_to: changedTo }],
  filter: {
    bool: {
      filter: [
        { terms: { [SOURCE_SESSION_ID_FIELD]: sessionIdVariants(sessionIds) } },
        { terms: { [SOURCE_SERVICE_NAME_FIELD]: uniq(keys.map(({ service }) => service)) } },
      ],
    },
  },
});

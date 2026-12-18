/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BasicPrettyPrinter, Builder, esql, type ComposerQuery } from '@elastic/esql';
import {
  CRASH_EVENTS,
  DATA_STREAM_TYPE,
  EVENT_EXCEPTION,
  EVENT_SCREEN_CLICK,
  EVENT_WIDGET_CLICK,
  LOGS_DATA_STREAM_TYPE,
  OTEL_SEVERITY_WARN,
  SCREEN_LOAD_SPAN,
  SPAN_KIND_CLIENT,
  SPAN_STATUS_ERROR,
  VIEW_CONTROLLER_SCOPE,
} from '../otel_data';
import { toSources, type DigitalExperienceIndices } from '../indices';
import type { MobileSessionEventKind } from '../sessions';
import { CRASH_DELAY_MS, CRASH_TIME } from './crash_time';
import { mobileDocuments } from './documents';
import type { FreezeKind, MOBILE_FIELDS, RESULT_COLUMNS } from './fields';
import { FREEZE_KINDS, inValues, mobileColumn, resultColumn } from './fields';
import { HTTP_CANCELLED_ERROR_TYPES, httpRequestFailedCondition } from './network';
import type { MobileSessionTimelineKind } from './sessions';

/** Events "Before the crash" lists. */
export const SESSION_EVENTS_BEFORE_CRASH = 20;

export interface SessionEventsParams {
  serviceName: string;
  sessionId: string;
  /** Only events before this time, ISO 8601. */
  before: string;
  limit: number;
  /** The index expressions the events are read from, remote clusters' included. */
  indices: DigitalExperienceIndices;
}

const KIND = {
  request: 'request',
  screen: 'screen',
  tap: 'tap',
  error: 'error',
  log: 'log',
} as const satisfies Record<MobileSessionEventKind, MobileSessionEventKind>;

/**
 * `severity_text` of a warning or worse, uppercased, for a log without a `severity_number`
 * (`SEVERE` in `java.util.logging`, `FAULT` in Apple `OSLog`).
 */
const WARNING_OR_WORSE_TEXTS = [
  'WARN',
  'WARN2',
  'WARN3',
  'WARN4',
  'WARNING',
  'ERR',
  'ERROR',
  'ERROR2',
  'ERROR3',
  'ERROR4',
  'SEVERE',
  'FAULT',
  'FATAL',
  'FATAL2',
  'FATAL3',
  'FATAL4',
  'CRITICAL',
] as const;

/**
 * Whether a log is a warning or worse: by its `severity_number` when set, as 0 is unspecified,
 * else by its `severity_text`.
 */
const isWarningOrWorse = () => {
  const severityNumber = mobileColumn('severityNumber');
  const isWarningText = Builder.expression.func.binary('in', [
    esql.exp`TO_UPPER(${mobileColumn('severity')})`,
    Builder.expression.list.tuple({
      values: WARNING_OR_WORSE_TEXTS.map((text) => Builder.expression.literal.string(text)),
    }),
  ]);
  return esql.exp`CASE(
    ${severityNumber} > 0,
    ${severityNumber} >= ${OTEL_SEVERITY_WARN},
    ${isWarningText}
  )`;
};

/**
 * The kind of a mobile event, or `null` for one a session timeline doesn't list. Logs are listed
 * from warnings up, so chatty debug and info logs can't push the screens, taps and requests out.
 */
const eventKind = () =>
  esql.exp`CASE(
    ${mobileColumn('spanKind')} == ${SPAN_KIND_CLIENT} AND TO_STRING(${mobileColumn(
      'httpMethod'
    )}) IS NOT NULL,
    ${KIND.request},
    ${mobileColumn('scopeName')} == ${VIEW_CONTROLLER_SCOPE}
      OR ${mobileColumn('spanName')} == ${SCREEN_LOAD_SPAN},
    ${KIND.screen},
    ${inValues('eventName', [EVENT_WIDGET_CLICK, EVENT_SCREEN_CLICK])},
    ${KIND.tap},
    ${mobileColumn('eventName')} == ${EVENT_EXCEPTION},
    ${KIND.error},
    ${mobileColumn('eventName')} IS NULL AND ${isWarningOrWorse()},
    ${KIND.log},
    NULL
  )`;

/**
 * The mobile documents of one session of an application: the id as the crash has it, and in either
 * case, as EDOT iOS writes `session.id` in uppercase. The timeline and its Discover link both read
 * the session this way, so they show the same events.
 */
export const mobileSessionDocuments = (
  { serviceName, sessionId }: Pick<SessionEventsParams, 'serviceName' | 'sessionId'>,
  documents: ComposerQuery = mobileDocuments()
): ComposerQuery =>
  documents.pipe`WHERE ${mobileColumn('serviceName')} == ${{
    service_name: serviceName,
  }}`.pipe`WHERE ${mobileColumn('sessionId')} IN (${{ session_id: sessionId }}, ${{
    session_id_lower: sessionId.toLowerCase(),
  }}, ${{ session_id_upper: sessionId.toUpperCase() }})`;

/**
 * Events read from spans: an SDK can send a span again, as another document with its trace and span
 * ids. A span id is only unique within its trace.
 */
const SPAN_KINDS: readonly MobileSessionEventKind[] = ['request', 'screen'];

/**
 * The latest events of a mobile session before a time, newest first: requests, screens, taps,
 * handled errors and logs. A span sent twice is listed once, before the limit is applied: the
 * copy whose index and document id come first, as a document id is only unique within an index.
 * Only the spans need that, so the other events are a `FORK` branch of their own, sorted and cut
 * without grouping the session's documents first.
 */
export const sessionEventsBefore = ({
  serviceName,
  sessionId,
  before,
  limit,
  indices,
}: SessionEventsParams): ComposerQuery => {
  const eventKindColumn = resultColumn('eventKind');
  const is = (value: MobileSessionEventKind) => esql.exp`${eventKindColumn} == ${value}`;
  const traceId = mobileColumn('traceId');
  const spanId = mobileColumn('spanId');
  const documentKey = resultColumn('documentKey');
  const keptKey = resultColumn('keptKey');
  const isSpan = Builder.expression.func.binary('in', [
    eventKindColumn,
    Builder.expression.list.tuple({
      values: SPAN_KINDS.map((kind) => Builder.expression.literal.string(kind)),
    }),
  ]);
  return mobileSessionDocuments(
    { serviceName, sessionId },
    mobileDocuments({
      indices: [...toSources(indices.traces), ...toSources(indices.logs)],
      metadataFields: ['_index', '_id'],
    })
  ).pipe`WHERE @timestamp < TO_DATETIME(${{
    before,
  }})`.pipe`EVAL ${eventKindColumn} = ${eventKind()},
      http_method = TO_STRING(${mobileColumn('httpMethod')}),
      http_status_code = TO_LONG(${mobileColumn('httpStatusCode')})`
    .pipe`WHERE ${eventKindColumn} IS NOT NULL`.pipe`FORK
      (WHERE NOT ${isSpan} | SORT @timestamp DESC | LIMIT ${limit})
      (WHERE ${isSpan}
        | EVAL ${documentKey} = CONCAT(_index, "/", _id)
        | INLINE STATS ${keptKey} = MIN(${documentKey}) BY ${traceId}, ${spanId}, ${eventKindColumn}
        | WHERE ${traceId} IS NULL OR ${spanId} IS NULL OR ${documentKey} == ${keptKey}
        | SORT @timestamp DESC
        | LIMIT ${limit})`.pipe`SORT @timestamp DESC`.pipe`LIMIT ${limit}`.pipe`EVAL
      ${resultColumn('name')} = COALESCE(CASE(
        ${is(KIND.request)}, http_method,
        ${is(KIND.error)}, ${mobileColumn('exceptionType')},
        ${is(KIND.log)}, ${mobileColumn('severity')},
        ${is(KIND.screen)}, COALESCE(${mobileColumn('screenName')}, ${mobileColumn('spanName')}),
        COALESCE(${mobileColumn('widgetName')}, ${mobileColumn('widgetId')}, ${mobileColumn(
          'screenName'
        )})
      ), ${eventKindColumn}),
      ${resultColumn('detail')} = CASE(
        ${is(KIND.request)}, ${mobileColumn('urlFull')},
        COALESCE(${mobileColumn('exceptionMessage')}, ${mobileColumn('logBody')})
      ),
      ${resultColumn('stacktrace')} = CASE(${is(KIND.error)}, ${mobileColumn(
        'exceptionStacktrace'
      )}, NULL),
      ${resultColumn('statusCode')} = CASE(${is(KIND.request)}, http_status_code, NULL),
      ${resultColumn('durationMs')} = CASE(${is(KIND.request)}, ${mobileColumn(
        'spanDuration'
      )} / 1000000.0, NULL),
      ${resultColumn('page')} = ${mobileColumn('screenName')}`.pipe`KEEP @timestamp, ${[
    eventKindColumn,
    resultColumn('name'),
    resultColumn('page'),
    resultColumn('detail'),
    resultColumn('stacktrace'),
    mobileColumn('traceId'),
    mobileColumn('spanId'),
    resultColumn('statusCode'),
    resultColumn('durationMs'),
  ]}`;
};

/** The row of `sessionEventsBefore`: a timeline event's fields, by kind. */
export interface SessionEventRow {
  '@timestamp': string;
  [RESULT_COLUMNS.eventKind]: MobileSessionEventKind;
  [RESULT_COLUMNS.name]: string;
  [RESULT_COLUMNS.page]?: string | null;
  [RESULT_COLUMNS.detail]?: string | null;
  [RESULT_COLUMNS.stacktrace]?: string | null;
  [MOBILE_FIELDS.traceId]?: string | null;
  [MOBILE_FIELDS.spanId]?: string | null;
  [RESULT_COLUMNS.statusCode]?: number | null;
  [RESULT_COLUMNS.durationMs]?: number | null;
}

export interface MobileSessionTimelineParams {
  serviceName: string;
  sessionId: string;
  /** Session start time (ISO 8601). */
  startTime: string;
  /** Session end time (ISO 8601). Delayed iOS crashes are read up to 24h after this time. */
  endTime: string;
  limit: number;
  indices: DigitalExperienceIndices;
}

const TIMELINE_KIND = {
  crash: 'crash',
  freeze: 'freeze',
  request: 'request',
  screen: 'screen',
  tap: 'tap',
  error: 'error',
  log: 'log',
} as const satisfies Record<MobileSessionTimelineKind, MobileSessionTimelineKind>;

const isTimelineFreeze = () =>
  esql.exp`${esql.col(DATA_STREAM_TYPE)} == ${LOGS_DATA_STREAM_TYPE}
    AND TO_STRING(${mobileColumn('errorKind')}) IN (${FREEZE_KINDS.anr}, ${FREEZE_KINDS.hang})`;

/**
 * Classifies every timeline-relevant event of a mobile session, including crashes and freezes.
 * Crashes and freezes precede `error` so they are never misclassified as handled exceptions even
 * when they carry `exception.type`.
 */
const timelineEventKind = () =>
  esql.exp`CASE(
    ${inValues('eventName', CRASH_EVENTS)},
    ${TIMELINE_KIND.crash},
    ${isTimelineFreeze()},
    ${TIMELINE_KIND.freeze},
    ${mobileColumn('spanKind')} == ${SPAN_KIND_CLIENT} AND TO_STRING(${mobileColumn(
      'httpMethod'
    )}) IS NOT NULL,
    ${TIMELINE_KIND.request},
    ${mobileColumn('scopeName')} == ${VIEW_CONTROLLER_SCOPE}
      OR ${mobileColumn('spanName')} == ${SCREEN_LOAD_SPAN},
    ${TIMELINE_KIND.screen},
    ${inValues('eventName', [EVENT_WIDGET_CLICK, EVENT_SCREEN_CLICK])},
    ${TIMELINE_KIND.tap},
    ${mobileColumn('eventName')} == ${EVENT_EXCEPTION}
      OR ${mobileColumn('exceptionType')} IS NOT NULL,
    ${TIMELINE_KIND.error},
    ${mobileColumn('eventName')} IS NULL AND ${isWarningOrWorse()},
    ${TIMELINE_KIND.log},
    NULL
  )`;

/**
 * The kinds a session is investigated for, which the timeline keeps whatever its cap cuts: a
 * session cut short usually ends in the crash, and the earliest events alone would drop it.
 */
export const TIMELINE_ISSUE_KINDS = [
  TIMELINE_KIND.crash,
  TIMELINE_KIND.freeze,
  TIMELINE_KIND.error,
] as const satisfies readonly MobileSessionTimelineKind[];

/**
 * Full chronological timeline for a single mobile session (`event_time ASC`), up to `limit + 1`
 * events so the caller can tell whether results were truncated. Crashes are placed at occurrence
 * time (`CRASH_TIME`) and expose `reported_at` when exported later (EDOT iOS next-launch reports).
 * Duplicate retried spans (`request`, `screen`) are deduplicated before applying the limit.
 *
 * The cap keeps every crash, freeze and error (`TIMELINE_ISSUE_KINDS`) first, then the earliest of
 * the other events. Each kind is a `FORK` branch of its own, so a session of more events than the
 * cap still lists them, and the extra row is always an event of another kind.
 */
export const mobileSessionTimelineEvents = ({
  serviceName,
  sessionId,
  startTime,
  endTime,
  limit,
  indices,
}: MobileSessionTimelineParams): ComposerQuery => {
  const fetchLimit = limit + 1;
  const endWithCrashDelay = new Date(Date.parse(endTime) + CRASH_DELAY_MS).toISOString();
  const eventKindColumn = resultColumn('eventKind');
  const is = (value: MobileSessionTimelineKind) => esql.exp`${eventKindColumn} == ${value}`;
  const traceId = mobileColumn('traceId');
  const spanId = mobileColumn('spanId');
  const documentKey = resultColumn('documentKey');
  const keptKey = resultColumn('keptKey');
  const crashTime = esql.exp(CRASH_TIME);
  // A request is red as the Network tab and the summaries count it failed, cancelled ones apart.
  const requestFailed = esql.exp(
    `COALESCE(${httpRequestFailedCondition({
      status: 'http_status_code',
      hasNoResponse: `${BasicPrettyPrinter.print(mobileColumn('spanStatus'))} == "${SPAN_STATUS_ERROR}"`,
    })}, false)`
  );
  const failedRequest =
    HTTP_CANCELLED_ERROR_TYPES.length > 0
      ? esql.exp`${requestFailed} AND NOT COALESCE(${inValues('errorType', HTTP_CANCELLED_ERROR_TYPES)}, false)`
      : requestFailed;
  const isKindOf = (kinds: readonly MobileSessionTimelineKind[]) =>
    Builder.expression.func.binary('in', [
      eventKindColumn,
      Builder.expression.list.tuple({
        values: kinds.map((kind) => Builder.expression.literal.string(kind)),
      }),
    ]);
  const isSpan = isKindOf(SPAN_KINDS);
  const isIssue = isKindOf(TIMELINE_ISSUE_KINDS);

  return mobileSessionDocuments(
    { serviceName, sessionId },
    mobileDocuments({
      indices: [...toSources(indices.traces), ...toSources(indices.logs)],
      metadataFields: ['_index', '_id'],
    })
  ).pipe`WHERE @timestamp >= TO_DATETIME(${{ start_time: startTime }})
      AND @timestamp <= TO_DATETIME(${{ end_time_with_delay: endWithCrashDelay }})`
    .pipe`EVAL ${eventKindColumn} = ${timelineEventKind()},
      http_method = TO_STRING(${mobileColumn('httpMethod')}),
      http_status_code = TO_LONG(${mobileColumn('httpStatusCode')}),
      freeze_kind_raw = TO_STRING(${mobileColumn('errorKind')}),
      event_time = CASE(${inValues('eventName', CRASH_EVENTS)}, ${crashTime}, @timestamp)`
    .pipe`WHERE ${eventKindColumn} IS NOT NULL`.pipe`FORK
      (WHERE ${isIssue} | SORT event_time ASC | LIMIT ${fetchLimit})
      (WHERE NOT ${isIssue} AND NOT ${isSpan} | SORT event_time ASC | LIMIT ${fetchLimit})
      (WHERE ${isSpan}
        | EVAL ${documentKey} = CONCAT(_index, "/", _id)
        | INLINE STATS ${keptKey} = MIN(${documentKey}) BY ${traceId}, ${spanId}, ${eventKindColumn}
        | WHERE ${traceId} IS NULL OR ${spanId} IS NULL OR ${documentKey} == ${keptKey}
        | SORT event_time ASC
        | LIMIT ${fetchLimit})`.pipe`EVAL issue_rank = CASE(${isIssue}, 0, 1)`
    .pipe`SORT issue_rank ASC, event_time ASC`.pipe`LIMIT ${fetchLimit}`.pipe`SORT event_time ASC`
    .pipe`EVAL
      ${resultColumn('reportedAt')} = CASE(
        ${is(TIMELINE_KIND.crash)} AND @timestamp > event_time,
        @timestamp,
        NULL
      ),
      ${resultColumn('name')} = COALESCE(CASE(
        ${is(TIMELINE_KIND.crash)}, COALESCE(${mobileColumn('exceptionType')}, "Crash"),
        ${is(TIMELINE_KIND.freeze)}, CASE(freeze_kind_raw == ${FREEZE_KINDS.anr}, "ANR", "Hang"),
        ${is(TIMELINE_KIND.request)}, http_method,
        ${is(TIMELINE_KIND.error)}, ${mobileColumn('exceptionType')},
        ${is(TIMELINE_KIND.log)}, ${mobileColumn('severity')},
        ${is(TIMELINE_KIND.screen)}, COALESCE(${mobileColumn('screenName')}, ${mobileColumn('spanName')}),
        COALESCE(${mobileColumn('widgetName')}, ${mobileColumn('widgetId')}, ${mobileColumn(
          'screenName'
        )})
      ), ${eventKindColumn}),
      ${resultColumn('detail')} = CASE(
        ${is(TIMELINE_KIND.request)}, ${mobileColumn('urlFull')},
        COALESCE(${mobileColumn('exceptionMessage')}, ${mobileColumn('logBody')})
      ),
      ${resultColumn('stacktrace')} = CASE(
        ${is(TIMELINE_KIND.crash)} OR ${is(TIMELINE_KIND.freeze)} OR ${is(TIMELINE_KIND.error)},
        ${mobileColumn('exceptionStacktrace')},
        NULL
      ),
      ${resultColumn('statusCode')} = CASE(${is(TIMELINE_KIND.request)}, http_status_code, NULL),
      ${resultColumn('durationMs')} = CASE(
        ${is(TIMELINE_KIND.request)} OR ${is(TIMELINE_KIND.screen)}, ${mobileColumn(
          'spanDuration'
        )} / 1000000.0,
        ${is(TIMELINE_KIND.freeze)}, TO_DOUBLE(${mobileColumn('errorDuration')}),
        NULL
      ),
      failed = CASE(
        ${is(TIMELINE_KIND.request)},
          ${failedRequest},
        ${is(TIMELINE_KIND.crash)} OR ${is(TIMELINE_KIND.freeze)} OR ${is(TIMELINE_KIND.error)},
          true,
        false
      ),
      severity = CASE(${is(TIMELINE_KIND.log)}, ${mobileColumn('severity')}, NULL),
      freeze_kind = CASE(${is(TIMELINE_KIND.freeze)}, freeze_kind_raw, NULL),
      ${resultColumn('threshold')} = CASE(
        ${is(TIMELINE_KIND.freeze)},
        TO_LONG(${mobileColumn('errorThreshold')}),
        NULL
      ),
      ${resultColumn('fatal')} = CASE(
        ${is(TIMELINE_KIND.freeze)},
        TO_BOOLEAN(${mobileColumn('errorFatal')}),
        NULL
      ),
      ${resultColumn('page')} = ${mobileColumn('screenName')}`.pipe`KEEP event_time, ${[
    resultColumn('reportedAt'),
    eventKindColumn,
    resultColumn('name'),
    resultColumn('page'),
    resultColumn('detail'),
    resultColumn('stacktrace'),
    mobileColumn('traceId'),
    mobileColumn('spanId'),
    resultColumn('statusCode'),
    resultColumn('durationMs'),
    esql.col('failed'),
    esql.col('severity'),
    esql.col('freeze_kind'),
    resultColumn('threshold'),
    resultColumn('fatal'),
  ]}`;
};

export interface MobileTimelineEventRow {
  event_time: string;
  [RESULT_COLUMNS.reportedAt]?: string | null;
  [RESULT_COLUMNS.eventKind]: MobileSessionTimelineKind;
  [RESULT_COLUMNS.name]: string;
  [RESULT_COLUMNS.page]?: string | null;
  [RESULT_COLUMNS.detail]?: string | null;
  [RESULT_COLUMNS.stacktrace]?: string | null;
  [MOBILE_FIELDS.traceId]?: string | null;
  [MOBILE_FIELDS.spanId]?: string | null;
  [RESULT_COLUMNS.statusCode]?: number | null;
  [RESULT_COLUMNS.durationMs]?: number | null;
  failed?: boolean | null;
  severity?: string | null;
  freeze_kind?: FreezeKind | null;
  [RESULT_COLUMNS.threshold]?: number | null;
  [RESULT_COLUMNS.fatal]?: boolean | null;
}

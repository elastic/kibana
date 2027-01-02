/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Builder, esql } from '@elastic/esql';
import type { ESQLAstExpression, ESQLBinaryExpression, ESQLColumn } from '@elastic/esql/types';
import {
  ERROR_TYPE,
  EXCEPTION_MESSAGE,
  EXCEPTION_TYPE,
  HTTP_REQUEST_METHOD,
  HTTP_RESPONSE_STATUS_CODE,
  KIND,
  OTEL_EVENT_NAME,
  RESOURCE_ATTRIBUTES_DEPLOYMENT_ENVIRONMENT_NAME,
  SERVICE_ENVIRONMENT,
  SERVICE_NAME,
  SERVER_ADDRESS,
  SERVICE_VERSION,
  SESSION_ID,
  STATUS_CODE,
  TELEMETRY_SDK_LANGUAGE,
  URL_PATH,
} from '@kbn/apm-types';
import {
  APP_INSTALLATION_ID,
  APP_SCREEN_NAME,
  APP_WIDGET_ID,
  APP_WIDGET_NAME,
  EXCEPTION_STACKTRACE,
  OS_NAME,
  OTEL_LOG_BODY,
  OTEL_SCOPE_NAME,
  OTEL_SEVERITY_NUMBER,
  OTEL_SEVERITY_TEXT,
  OTEL_SPAN_DURATION,
  OTEL_SPAN_ID,
  OTEL_SPAN_NAME,
  OTEL_TRACE_ID,
  TELEMETRY_DISTRO_NAME,
  attributeField,
  resourceAttributeField,
} from '../otel_data';
import type { MobilePlatform } from '../types/applications';

/** The fields the mobile queries read, as stored in the OTel indices. */
export const MOBILE_FIELDS = {
  distroName: resourceAttributeField(TELEMETRY_DISTRO_NAME),
  osName: resourceAttributeField(OS_NAME),
  sdkLanguage: TELEMETRY_SDK_LANGUAGE,
  serviceName: SERVICE_NAME,
  /** The release, as the SDKs send it; the build is in `app.build_id`. */
  serviceVersion: SERVICE_VERSION,
  sessionId: attributeField(SESSION_ID),
  /** One per install of the app, so it counts users. */
  installationId: resourceAttributeField(APP_INSTALLATION_ID),
  exceptionType: attributeField(EXCEPTION_TYPE),
  exceptionMessage: attributeField(EXCEPTION_MESSAGE),
  exceptionStacktrace: attributeField(EXCEPTION_STACKTRACE),
  /** `javascript` on the crash records EDOT React Native sends for uncaught JavaScript errors. */
  exceptionSource: attributeField('elastic.exception.source'),
  /** A crash's group, once ingest stores one; no SDK or pipeline writes it yet. */
  exceptionFingerprint: attributeField('elastic.error.grouping_key'),
  /** `anr` on an EDOT Android ANR, `hang` on an EDOT iOS hang; see `FREEZE_KINDS`. */
  errorKind: attributeField('elastic.error.kind'),
  /** Of a freeze, in milliseconds: how long the main thread was blocked. Proposed to the SDKs. */
  errorDuration: attributeField('elastic.error.duration'),
  /** Of a freeze, in milliseconds: how long a block takes for the SDK to report it. Proposed. */
  errorThreshold: attributeField('elastic.error.threshold'),
  /** Of a freeze: whether the app was killed during it. Proposed to the SDKs. */
  errorFatal: attributeField('elastic.error.fatal'),
  /** Of an ANR: false when the user couldn't see it, e.g. in a broadcast receiver. Proposed. */
  errorUserPerceived: attributeField('elastic.error.user_perceived'),
  eventName: OTEL_EVENT_NAME,
  /** `react-native` on EDOT React Native data; native apps don't send it. */
  frameworkName: resourceAttributeField('elastic.app.framework.name'),
  osVersion: resourceAttributeField('os.version'),
  /** EDOT iOS sends the marketing name, EDOT Android only the identifier, e.g. `Pixel 8`. */
  deviceModelName: resourceAttributeField('device.model.name'),
  deviceModelIdentifier: resourceAttributeField('device.model.identifier'),
  spanKind: KIND,
  spanName: OTEL_SPAN_NAME,
  spanDuration: OTEL_SPAN_DURATION,
  traceId: OTEL_TRACE_ID,
  spanId: OTEL_SPAN_ID,
  scopeName: OTEL_SCOPE_NAME,
  httpMethod: attributeField(HTTP_REQUEST_METHOD),
  httpStatusCode: attributeField(HTTP_RESPONSE_STATUS_CODE),
  urlFull: attributeField('url.full'),
  serverAddress: attributeField(SERVER_ADDRESS),
  urlPath: attributeField(URL_PATH),
  /** The route template an instrumentation reports, e.g. `/users/{id}`; it needs no normalizing. */
  urlTemplate: attributeField('url.template'),
  errorType: attributeField(ERROR_TYPE),
  /** The connection an event was sent on, e.g. `wifi` or `cell`; `exception` span events have none. */
  networkConnectionType: attributeField('network.connection.type'),
  carrierName: attributeField('network.carrier.name'),
  /** The span status: `Error` when the operation failed. */
  spanStatus: STATUS_CODE,
  /**
   * From GeoIP at ingest, on the event or its resource, as the session summaries read it: the ECS
   * names of an Elasticsearch ingest pipeline, then the OTel names of the collector's processor.
   */
  countryIso: attributeField('client.geo.country_iso_code'),
  resourceCountryIso: resourceAttributeField('client.geo.country_iso_code'),
  otelCountryIso: attributeField('geo.country.iso_code'),
  otelResourceCountryIso: resourceAttributeField('geo.country.iso_code'),
  screenName: attributeField(APP_SCREEN_NAME),
  /** Of an `elastic.app.screen.rendering` event: the frames of a screen view, the first excluded. */
  frameCount: attributeField('elastic.app.screen.frame.count'),
  /** Of a rendering event: frames over 16 ms up to 700 ms. Proposed to the SDKs. */
  frameSlowCount: attributeField('elastic.app.screen.frame.slow.count'),
  /** Of a rendering event: frames over 700 ms. Slow and frozen frames don't overlap. Proposed. */
  frameFrozenCount: attributeField('elastic.app.screen.frame.frozen.count'),
  widgetName: attributeField(APP_WIDGET_NAME),
  widgetId: attributeField(APP_WIDGET_ID),
  logBody: OTEL_LOG_BODY,
  severity: OTEL_SEVERITY_TEXT,
  severityNumber: OTEL_SEVERITY_NUMBER,
  /** `cold` or `warm` on an `elastic.app.start` event; `hot` is reserved. */
  startType: attributeField('start.type'),
  /** Of an `elastic.app.start` event, in milliseconds: until the first frame. */
  appStartDuration: attributeField('elastic.app.start.duration'),
  environment: SERVICE_ENVIRONMENT,
  environmentName: RESOURCE_ATTRIBUTES_DEPLOYMENT_ENVIRONMENT_NAME,
} as const;

/** A field the mobile queries read, as an ES|QL column. */
export const mobileColumn = (field: keyof typeof MOBILE_FIELDS): ESQLColumn =>
  esql.col(MOBILE_FIELDS[field]);

/**
 * The columns the mobile queries compute, which their row types are keyed on, so a rename here
 * fails the type check where a row is read.
 */
export const RESULT_COLUMNS = {
  platform: 'platform',
  platforms: 'platforms',
  frameworks: 'frameworks',
  docs: 'docs',
  sessions: 'sessions',
  users: 'users',
  exceptions: 'exceptions',
  crashedSessions: 'crashed_sessions',
  crashedUsers: 'crashed_users',
  frustratedSessions: 'frustrated_sessions',
  toleratingSessions: 'tolerating_sessions',
  lastSeen: 'last_seen',
  release: 'release',
  osVersion: 'os_version',
  deviceModel: 'device_model',
  latestRelease: 'latest_release',
  numericRelease: 'numeric_release',
  newestRelease: 'newest_release',
  firstSeen: 'first_seen',
  appFirstSeen: 'app_first_seen',
  lastFirstSeen: 'last_first_seen',
  releaseGroup: 'release_group',
  bucket: 'bucket',
  osName: 'os_name',
  environments: 'environments',
  crashTime: 'crash_time',
  releaseEnd: 'release_end',
  crashRelease: 'crash_release',
  crashOsVersion: 'crash_os_version',
  isCrash: 'is_crash',
  reportedAt: 'reported_at',
  fingerprint: 'fingerprint',
  events: 'events',
  exceptionType: 'exception_type',
  message: 'message',
  topFrame: 'top_frame',
  firstRelease: 'first_release',
  lastRelease: 'last_release',
  releases: 'releases',
  unversioned: 'unversioned',
  iosReports: 'ios_reports',
  javascriptCrashes: 'javascript_crashes',
  storedFingerprint: 'stored_fingerprint',
  computedFingerprint: 'computed_fingerprint',
  computedFrames: 'computed_frames',
  value: 'value',
  count: 'count',
  total: 'total',
  stacktrace: 'stacktrace',
  sessionId: 'session_id',
  eventKind: 'event_kind',
  name: 'name',
  detail: 'detail',
  statusCode: 'status_code',
  durationMs: 'duration_ms',
  page: 'page',
  documentKey: 'document_key',
  keptKey: 'kept_key',
  coldStart: 'cold_start',
  coldStarts: 'cold_starts',
  warmStart: 'warm_start',
  warmStarts: 'warm_starts',
  failedHttpRequests: 'failed_http_requests',
  requestLatency: 'request_latency',
  freezes: 'freezes',
  kind: 'kind',
  anrUser: 'anr_user',
  anrUsers: 'anr_users',
  ratedUsers: 'rated_users',
  ratedAnrUsers: 'rated_anr_users',
  anrs: 'anrs',
  rate: 'rate',
  hangUsers: 'hang_users',
  hangSessions: 'hang_sessions',
  anrSessions: 'anr_sessions',
  androidSessions: 'android_sessions',
  iosSessions: 'ios_sessions',
  threshold: 'threshold',
  thresholds: 'thresholds',
  fatal: 'fatal',
  hangs: 'hangs',
  endpoint: 'endpoint',
  method: 'method',
  host: 'host',
  p95: 'p95',
  average: 'average',
  timeSpent: 'time_spent',
  withOutcome: 'with_outcome',
  clientErrors: 'client_errors',
  serverErrors: 'server_errors',
  networkFailures: 'network_failures',
  failureRate: 'failure_rate',
  slowestSample: 'slowest_sample',
  slowestDurationMs: 'slowest_duration_ms',
  slowestFailedSample: 'slowest_failed_sample',
  slowestFailedDurationMs: 'slowest_failed_duration_ms',
  connectionType: 'connection_type',
  carrier: 'carrier',
  screen: 'screen',
  loads: 'loads',
  errors: 'errors',
  averageLoadMs: 'average_load_ms',
  crashes: 'crashes',
  visits: 'visits',
  frozenVisits: 'frozen_visits',
  slowFrames: 'slow_frames',
  totalFrames: 'total_frames',
} as const;

/** The `elastic.error.kind` values of a freeze: an ANR on Android, a hang on iOS. */
export const FREEZE_KINDS = { anr: 'anr', hang: 'hang' } as const;

export type FreezeKind = (typeof FREEZE_KINDS)[keyof typeof FREEZE_KINDS];

/** A column the mobile queries compute, as an ES|QL column. */
export const resultColumn = (column: keyof typeof RESULT_COLUMNS): ESQLColumn =>
  esql.col(RESULT_COLUMNS[column]);

/** `column`, or `NULL` when empty. */
export const nonEmpty = (column: ESQLAstExpression): ESQLAstExpression =>
  esql.exp`CASE(${column} != "", ${column}, NULL)`;

/** A field as session attributes keep it: trimmed, and empty or the literal `null` as missing. */
export const cleanedValueOf = (column: ESQLAstExpression): ESQLAstExpression =>
  esql.exp`CASE(TRIM(TO_STRING(${column})) IN ("", "null"), NULL, TRIM(TO_STRING(${column})))`;

/**
 * `column` unless it's empty or missing, else `fallback`. One `CASE` rather than `COALESCE` over
 * `nonEmpty`, which Elasticsearch evaluates about ten times slower on every document.
 */
export const nonEmptyOr = (
  column: ESQLAstExpression,
  fallback: ESQLAstExpression
): ESQLAstExpression => esql.exp`CASE(${column} != "", ${column}, ${fallback})`;

/** The device's model: its name, or its identifier where the name is missing or empty. */
export const deviceModelOf = (): ESQLAstExpression =>
  esql.exp`COALESCE(${nonEmpty(mobileColumn('deviceModelName'))}, ${nonEmpty(
    mobileColumn('deviceModelIdentifier')
  )})`;

/** `value IN (values)`, the values as escaped string literals. */
export const isAnyOf = (
  value: ESQLAstExpression,
  values: readonly string[]
): ESQLBinaryExpression =>
  Builder.expression.func.binary('in', [
    value,
    Builder.expression.list.tuple({
      values: values.map((item) => Builder.expression.literal.string(item)),
    }),
  ]);

/** `field IN (values)`, the values as escaped string literals. */
export const inValues = (
  field: keyof typeof MOBILE_FIELDS,
  values: readonly string[]
): ESQLBinaryExpression => isAnyOf(mobileColumn(field), values);

/**
 * The resource `os.name` of each platform. Not `os.type`, which can't tell them apart (Android
 * sends `linux`, iOS `darwin`).
 */
export const OS_NAMES_BY_PLATFORM: Readonly<Record<MobilePlatform, readonly string[]>> = {
  android: ['Android'],
  ios: ['iOS', 'iPadOS'],
};

export const MOBILE_OS_NAMES = Object.values(OS_NAMES_BY_PLATFORM).flat();

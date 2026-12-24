/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OtelScope } from '../otel_logs';
import { generateLongId, generateShortId } from '../utils/generate_id';
import {
  LOGS_INDEX,
  SEVERITY_ERROR,
  SEVERITY_FATAL,
  EVENT_EXCEPTION,
  EVENT_WIDGET_CLICK,
  SEVERITY_WARN,
  TRACES_INDEX,
} from '../edot_shared/constants';
import { EdotLog } from '../edot_shared/edot_log';
import { EdotSpan } from '../edot_shared/edot_span';
import {
  ATTR_APP_START_DURATION,
  ATTR_ERROR_DURATION,
  ATTR_ERROR_FATAL,
  ATTR_ERROR_KIND,
  ATTR_ERROR_THRESHOLD,
  ATTR_ERROR_USER_PERCEIVED,
  ATTR_FRAME_COUNT,
  ATTR_FRAME_FROZEN_COUNT,
  ATTR_FRAME_SLOW_COUNT,
  ATTR_SCREEN_NAME,
  ATTR_SESSION_PREVIOUS_ID,
  ATTR_START_TYPE,
  ERROR_KIND_ANR,
  EVENT_APP_START,
  EVENT_SCREEN_CLICK,
  EVENT_SCREEN_RENDERING,
  EVENT_SESSION_END,
  EVENT_SESSION_START,
  SPAN_SCREEN_LOAD,
  type AppStartType,
  type FreezeKind,
} from '../edot_shared/proposed_signals';
import { asFloat } from '../edot_shared/as_float';
import {
  EVENT_FEATURE_FLAG_EVALUATION,
  featureFlagAttributes,
  type FeatureFlagEvaluation,
} from '../edot_shared/feature_flags';
import { geoAttributes, type EdotGeo, type GeoFieldNames } from '../edot_shared/geo_attributes';
import type { MobilePlatform } from './device_profiles';
import type { EdotAndroidClient } from './edot_android_client';
import type { EdotIosClient } from './edot_ios_client';
import {
  MOBILE_SPAN_KIND,
  MOBILE_SPAN_STATUS,
  type EdotReactNativeSpan,
  type EdotReactNativeSpanDocument,
  type EdotReactNativeSpanKind,
  type EdotReactNativeSpanStatus,
} from './edot_react_native_span';

const BRIDGE_SCOPE: OtelScope = { name: '@elastic/otel-react-native' };
const INTERACTIONS_SCOPE: OtelScope = { name: '@elastic/otel-react-native.interactions' };
const NATIVE_INTERACTIONS_SCOPE: OtelScope = { name: 'co.elastic.otel.mobile.interactions' };
const SESSION_SCOPE: OtelScope = { name: 'io.opentelemetry.sessions' };
const APP_START_SCOPE: OtelScope = { name: 'co.elastic.otel.mobile.startup' };
const SCREEN_SCOPE: OtelScope = { name: 'co.elastic.otel.mobile.screen' };
const BACKEND_SCOPE: OtelScope = { name: 'io.opentelemetry.http-server' };
const ERRORS_SCOPE: OtelScope = { name: 'co.elastic.otel.mobile.errors' };
// The instrumentation of upstream OpenTelemetry Android that reports dropped frames
const SLOW_RENDERING_SCOPE: OtelScope = { name: 'io.opentelemetry.slow-rendering' };
// The OpenTelemetry semantic conventions event of frames that took longer than a threshold
const EVENT_APP_JANK = 'app.jank';
// The OpenFeature hook that reports flag evaluations through the app's OTel logger
const FEATURE_FLAG_SCOPE: OtelScope = { name: 'dev.openfeature.contrib.hooks.otel' };
const SEVERITY_TEXT: Readonly<Record<number, string>> = {
  [SEVERITY_WARN]: 'WARN',
  [SEVERITY_ERROR]: 'ERROR',
  [SEVERITY_FATAL]: 'FATAL',
};

/** Shared RUM session replay data stream (`logs-rum.replay.otel-*`). */
export const MOBILE_REPLAY_INDEX = 'logs-rum.replay.otel-default';
export const MOBILE_REPLAY_FORMAT_MP4_H264 = 'mp4/h264';
/** Video segment custom event type (`VIDEO_EVENT_TYPE = 5`, matches rrweb Custom). */
export const MOBILE_REPLAY_VIDEO_EVENT_TYPE = 5;

export type NetworkConnectionType = 'wifi' | 'cell' | 'unavailable' | 'unknown';

export interface NetworkConnection {
  type: NetworkConnectionType;
  /** The cellular technology, uppercase like both SDKs write it, e.g. `LTE` or `NR`. */
  subtype?: string;
  carrier?: { name: string; icc: string; mcc: string; mnc: string };
}

export interface EdotReactNativeClientOptions {
  /** Written as `resource.attributes.app.installation.id`. */
  installationId: string;
  /** Written as `attributes.session.id` on every log and span when set. */
  sessionId?: string;
  /** The iOS `identifierForVendor`, written as `device.id`. EDOT Android doesn't write it. */
  deviceId?: string;
  network?: NetworkConnection;
  /**
   * Where GeoIP locates the installation from its client address. With `geoFieldNames: 'ecs'`, an
   * ingest pipeline's names, it is written as `attributes.client.geo.*` on every log and span; with
   * `'otel'`, a collector's `geoip` processor names, as `resource.attributes.geo.*`. The SDKs send
   * no location: leave it out for an address that has none.
   */
  geo?: EdotGeo;
  /** The names `geo` is written under. Defaults to `'ecs'`. */
  geoFieldNames?: GeoFieldNames;
  /** Multiplies how long the device takes to launch and show screens. */
  slowdown?: number;
  /** Multiplies how often the device freezes, with proposed signals. */
  freezeFactor?: number;
  /** Whether the device reports frames, so that screen views write a rendering event. */
  reportsFrames?: boolean;
  /** Multiplies how often frames are slow or frozen. */
  jankFactor?: number;
}

export interface HttpRequestOptions {
  method: string;
  url: string;
  /** Omitted for a request that got no response. */
  statusCode?: number;
  /** The exception class on Android, the runtime class of the error on iOS (e.g. `NSURLError`). */
  errorType?: string;
  /**
   * Written as `http.request.body.size`. Only EDOT iOS writes it: EDOT Android turns off the
   * experimental OkHttp telemetry that records body sizes.
   */
  requestBodySize?: number;
  /**
   * Written as `http.response.body.size` for a request that got a response. Only EDOT iOS writes
   * it: EDOT Android turns off the experimental OkHttp telemetry that records body sizes.
   */
  responseBodySize?: number;
  traceId?: string;
  spanId?: string;
  /** The span the request is a child of, e.g. the screen load span. */
  parentSpanId?: string;
}

export interface FreezeOptions {
  /** How long the main thread was blocked, in milliseconds. */
  durationMs: number;
  /**
   * How long the main thread must be blocked for the SDK to report it, in milliseconds: the
   * system's input timeout on Android, the configured hang threshold on iOS.
   */
  thresholdMs: number;
  /** Whether the app was killed during the freeze. */
  fatal?: boolean;
  /**
   * Android only: whether the user could see the ANR, rather than one in a broadcast receiver or
   * service running in the background.
   */
  userPerceived?: boolean;
  /**
   * The app's frames that blocked the main thread, innermost first: `Class.method(File.kt:line)` on
   * Android, the symbol on iOS. Without them the main thread is idle in its run loop.
   */
  frames?: readonly string[];
}

export interface BackendSpanOptions {
  /** The `service.name` of the backend. */
  service: string;
  method: string;
  url: string;
  statusCode: number;
  traceId: string;
  /** The span id of the client span that called the backend. */
  parentSpanId: string;
  spanId?: string;
}

export interface HttpExceptionEventOptions {
  traceId: string;
  spanId: string;
  statusCode?: number;
  errorType?: string;
  errorMessage?: string;
}

export interface CrashOptions {
  type: string;
  message: string;
  stacktrace: string;
}

export interface SpanOptions {
  name: string;
  kind: EdotReactNativeSpanKind;
  scope: OtelScope;
  status?: EdotReactNativeSpanStatus;
  attributes: Record<string, unknown>;
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  /** Replaces the app's resource attributes, for spans of other services. */
  resourceAttributes?: Record<string, unknown>;
}

/** The builders both platforms share; `EdotAndroidClient` and `EdotIosClient` follow their SDK. */
export abstract class EdotReactNativeClientBase {
  public abstract readonly platform: MobilePlatform;
  private memoizedResourceAttributes?: Readonly<Record<string, unknown>>;

  constructor(
    private readonly appResourceAttributes: Readonly<Record<string, unknown>>,
    protected readonly options: EdotReactNativeClientOptions,
    /** Android application ID and iOS bundle ID, which the SDKs don't write as an attribute. */
    protected readonly appId: string,
    /** Whether the app is built with the native SDK directly, without React Native. */
    public readonly native: boolean = false,
    /** The environment the app is configured with, which its backends share. */
    private readonly environment?: string
  ) {}

  /** Whether the SDK adds the cellular details to every span, not only to HTTP spans. */
  protected abstract readonly cellularOnAllSpans: boolean;

  /** Instrumentation scope name for session replay logs emitted by this platform SDK. */
  protected abstract readonly replayScopeName: string;

  /** How the SDK writes the UUIDs it generates. */
  protected abstract formatUuid(uuid: string): string;

  /** An HTTP request of the app's `fetch`. */
  abstract httpRequest(options: HttpRequestOptions): EdotReactNativeSpan;

  /** The `exception` span event of a failed HTTP request, or undefined when the SDK adds none. */
  abstract httpExceptionEvent(options: HttpExceptionEventOptions): EdotLog | undefined;

  /** A crash as the platform's crash reporter records it. */
  abstract crash(options: CrashOptions): EdotLog;

  /** The ERROR log of a frozen main thread: an ANR on Android, a hang on iOS. */
  abstract freeze(options: FreezeOptions): EdotLog;

  /** The device resource attributes the SDK adds itself. */
  protected deviceAttributes(): Record<string, string> {
    return {};
  }

  // Built lazily, as the constructor runs before the subclass fields are initialized
  protected get resourceAttributes(): Readonly<Record<string, unknown>> {
    this.memoizedResourceAttributes ??= {
      ...this.appResourceAttributes,
      'app.installation.id': this.formatUuid(this.options.installationId),
      ...this.deviceAttributes(),
      ...(this.otelGeo ? geoAttributes(this.otelGeo, 'otel') : {}),
    };
    return this.memoizedResourceAttributes;
  }

  /** The scope of the app's own spans and logs: the bridge, or the app's own tracer and logger. */
  private get appScope(): OtelScope {
    return this.native ? { name: this.appId } : BRIDGE_SCOPE;
  }

  private get interactionsScope(): OtelScope {
    return this.native ? NATIVE_INTERACTIONS_SCOPE : INTERACTIONS_SCOPE;
  }

  /** The installation ID as the SDK writes it, e.g. the targeting key of its flag evaluations. */
  public get installationId(): string {
    return this.formatUuid(this.options.installationId);
  }

  public get sessionId(): string | undefined {
    return this.options.sessionId ? this.formatUuid(this.options.sessionId) : undefined;
  }

  public get slowdown(): number {
    return this.options.slowdown ?? 1;
  }

  public get freezeFactor(): number {
    return this.options.freezeFactor ?? 1;
  }

  private get otelGeo(): EdotGeo | undefined {
    const { geo, geoFieldNames } = this.options;
    return geoFieldNames === 'otel' ? geo : undefined;
  }

  private get ecsGeoAttributes(): Record<string, unknown> {
    const { geo, geoFieldNames } = this.options;
    return geo && geoFieldNames !== 'otel' ? geoAttributes(geo, 'ecs') : {};
  }

  public get reportsFrames(): boolean {
    return this.options.reportsFrames ?? false;
  }

  public get jankFactor(): number {
    return this.options.jankFactor ?? 1;
  }

  protected get network(): NetworkConnection {
    return this.options.network ?? { type: 'wifi' };
  }

  protected get cellularAttributes(): Record<string, string> {
    const { subtype, carrier } = this.network;
    return {
      ...(subtype ? { 'network.connection.subtype': subtype } : {}),
      ...(carrier
        ? {
            'network.carrier.name': carrier.name,
            'network.carrier.icc': carrier.icc,
            'network.carrier.mcc': carrier.mcc,
            'network.carrier.mnc': carrier.mnc,
          }
        : {}),
    };
  }

  /** What the SDK adds to every log record. */
  protected get logAttributes(): Record<string, unknown> {
    const { sessionId } = this;
    return {
      ...(sessionId ? { 'session.id': sessionId } : {}),
      'network.connection.type': this.network.type,
      ...this.ecsGeoAttributes,
    };
  }

  /** What the SDK adds to every span. */
  protected spanAttributes(): Record<string, unknown> {
    return {
      ...this.logAttributes,
      type: 'mobile',
      ...(this.cellularOnAllSpans ? this.cellularAttributes : {}),
    };
  }

  /** What the SDK adds to every HTTP span. */
  protected httpSpanAttributes(): Record<string, unknown> {
    return { ...this.logAttributes, type: 'mobile', ...this.cellularAttributes };
  }

  protected log(
    scope: OtelScope,
    attributes: Record<string, unknown>,
    { eventName, severityNumber }: { eventName?: string; severityNumber?: number } = {}
  ): EdotLog {
    const log = new EdotLog({ _index: LOGS_INDEX })
      .scope(scope)
      .addResourceAttributes(this.resourceAttributes)
      .addAttributes(attributes);
    if (eventName) {
      log.eventName(eventName);
    }
    if (severityNumber !== undefined) {
      log.severity(severityNumber, SEVERITY_TEXT[severityNumber] ?? 'ERROR');
    }
    return log;
  }

  /** An `exception` span event, stored by the Elasticsearch exporter as a log linked to the span. */
  protected exceptionEvent(
    scope: OtelScope,
    exception: Record<string, string>,
    { traceId, spanId }: { traceId: string; spanId: string }
  ): EdotLog {
    return this.log(scope, exception, { eventName: EVENT_EXCEPTION }).traceContext({
      traceId,
      spanId,
    });
  }

  /** An exception the app caught and reported, as a WARN `exception` event without a span. */
  handledError({ type, message, stacktrace }: CrashOptions): EdotLog {
    return this.log(
      ERRORS_SCOPE,
      {
        'exception.type': type,
        'exception.message': message,
        'exception.stacktrace': stacktrace,
        ...this.logAttributes,
      },
      { eventName: EVENT_EXCEPTION, severityNumber: SEVERITY_WARN }
    );
  }

  protected span({
    name,
    kind,
    scope,
    status = MOBILE_SPAN_STATUS.UNSET,
    attributes,
    traceId = generateLongId(),
    spanId = generateShortId(),
    parentSpanId,
    resourceAttributes = this.resourceAttributes,
  }: SpanOptions): EdotReactNativeSpan {
    return new EdotSpan<EdotReactNativeSpanDocument>({
      _index: TRACES_INDEX,
      trace_id: traceId,
      span_id: spanId,
      ...(parentSpanId !== undefined ? { parent_span_id: parentSpanId } : {}),
      name,
      kind,
      status: { code: status },
      scope,
      resource: { attributes: { ...resourceAttributes } },
      attributes,
    });
  }

  /** The `exception.*` attributes of a frozen main thread, which each SDK words its own way. */
  protected freezeLog(
    scope: OtelScope,
    kind: FreezeKind,
    exception: { type: string; message: string; stacktrace: string },
    { durationMs, thresholdMs, fatal = false, userPerceived }: FreezeOptions
  ): EdotLog {
    return this.log(
      scope,
      {
        'exception.type': exception.type,
        'exception.message': exception.message,
        'exception.stacktrace': exception.stacktrace,
        [ATTR_ERROR_KIND]: kind,
        [ATTR_ERROR_DURATION]: asFloat(durationMs),
        [ATTR_ERROR_THRESHOLD]: thresholdMs,
        [ATTR_ERROR_FATAL]: fatal,
        ...(kind === ERROR_KIND_ANR && userPerceived !== undefined
          ? { [ATTR_ERROR_USER_PERCEIVED]: userPerceived }
          : {}),
        ...this.logAttributes,
      },
      { severityNumber: SEVERITY_ERROR }
    );
  }

  /** A log event with the `otel.event.name` attribute and the event name. */
  private event(scope: OtelScope, name: string, attributes: Record<string, unknown> = {}): EdotLog {
    return this.log(
      scope,
      { 'otel.event.name': name, ...attributes, ...this.logAttributes },
      { eventName: name }
    );
  }

  /** The start of the session, with the previous session of the installation when there is one. */
  sessionStart({ previousSessionId }: { previousSessionId?: string } = {}): EdotLog {
    return this.event(
      SESSION_SCOPE,
      EVENT_SESSION_START,
      previousSessionId ? { [ATTR_SESSION_PREVIOUS_ID]: this.formatUuid(previousSessionId) } : {}
    );
  }

  sessionEnd(): EdotLog {
    return this.event(SESSION_SCOPE, EVENT_SESSION_END);
  }

  /** A launch of the app, with the time it took until the first screen, in milliseconds. */
  appStart({ type, durationMs }: { type: AppStartType; durationMs: number }): EdotLog {
    return this.event(APP_START_SCOPE, EVENT_APP_START, {
      [ATTR_START_TYPE]: type,
      [ATTR_APP_START_DURATION]: asFloat(durationMs),
    });
  }

  /** A tap that hit no widget. */
  screenClick(): EdotLog {
    return this.event(this.interactionsScope, EVENT_SCREEN_CLICK);
  }

  /** The frames of a screen view, written when the user leaves it. */
  screenRendering({
    screenName,
    frames,
    slow,
    frozen,
  }: {
    screenName: string;
    frames: number;
    slow: number;
    frozen: number;
  }): EdotLog {
    return this.event(SCREEN_SCOPE, EVENT_SCREEN_RENDERING, {
      [ATTR_SCREEN_NAME]: screenName,
      [ATTR_FRAME_COUNT]: frames,
      [ATTR_FRAME_SLOW_COUNT]: slow,
      [ATTR_FRAME_FROZEN_COUNT]: frozen,
    });
  }

  /** A screen loading, from the start of the view until it has appeared. */
  screenLoad({
    screenName,
    traceId,
    spanId,
  }: {
    screenName: string;
    traceId?: string;
    spanId?: string;
  }): EdotReactNativeSpan {
    return this.span({
      name: SPAN_SCREEN_LOAD,
      kind: MOBILE_SPAN_KIND.INTERNAL,
      scope: SCREEN_SCOPE,
      attributes: { ...this.spanAttributes(), [ATTR_SCREEN_NAME]: screenName },
      traceId,
      spanId,
    });
  }

  /** The SERVER span of a backend that answered a request of the app, in the app's environment. */
  backendSpan({
    service,
    method,
    url,
    statusCode,
    traceId,
    parentSpanId,
    spanId,
  }: BackendSpanOptions): EdotReactNativeSpan {
    const { pathname } = new URL(url);
    return this.span({
      name: `${method} ${pathname}`,
      kind: MOBILE_SPAN_KIND.SERVER,
      scope: BACKEND_SCOPE,
      status: statusCode >= 500 ? MOBILE_SPAN_STATUS.ERROR : MOBILE_SPAN_STATUS.UNSET,
      attributes: {
        'http.request.method': method,
        'url.path': pathname,
        'http.response.status_code': statusCode,
      },
      traceId,
      spanId,
      parentSpanId,
      resourceAttributes: {
        'service.name': service,
        ...(this.environment !== undefined
          ? { 'deployment.environment.name': this.environment }
          : {}),
      },
    });
  }

  /** A span the app creates itself, with `startSpan()` of the bridge or its own tracer. */
  manualSpan({
    name,
    traceId,
    spanId,
  }: {
    name: string;
    traceId?: string;
    spanId?: string;
  }): EdotReactNativeSpan {
    return this.span({
      name,
      kind: MOBILE_SPAN_KIND.INTERNAL,
      scope: this.appScope,
      attributes: this.spanAttributes(),
      traceId,
      spanId,
    });
  }

  /** An error log of the app, from `emitLog(message, 'error')` of the bridge or its own logger. */
  errorLog(message: string): EdotLog {
    return this.log(this.appScope, this.logAttributes, { severityNumber: SEVERITY_ERROR }).message(
      message
    );
  }

  /**
   * An `app.jank` event: `frameCount` frames took longer than `thresholdSeconds` to render during
   * the last `periodSeconds`.
   */
  jank({
    frameCount,
    periodSeconds,
    thresholdSeconds,
  }: {
    frameCount: number;
    periodSeconds: number;
    thresholdSeconds: number;
  }): EdotLog {
    return this.event(SLOW_RENDERING_SCOPE, EVENT_APP_JANK, {
      'app.jank.frame_count': Math.round(frameCount),
      'app.jank.period': asFloat(periodSeconds, 3),
      'app.jank.threshold': asFloat(thresholdSeconds, 3),
    });
  }

  /** A `feature_flag.evaluation` event of the OpenFeature OTel hook, once per evaluation. */
  featureFlagEvaluation(evaluation: FeatureFlagEvaluation): EdotLog {
    return this.event(
      FEATURE_FLAG_SCOPE,
      EVENT_FEATURE_FLAG_EVALUATION,
      featureFlagAttributes(evaluation)
    );
  }

  /** A tap recorded by the Babel plugin of `@elastic/otel-react-native`, or `recordWidgetClick()`. */
  widgetClick({ id, name }: { id: string; name?: string }): EdotLog {
    return this.event(this.interactionsScope, EVENT_WIDGET_CLICK, {
      'app.widget.id': id,
      ...(name ? { 'app.widget.name': name } : {}),
    });
  }

  private replayLog(eventName: string, attributes: Record<string, unknown>): EdotLog {
    const distroVersion = this.resourceAttributes['telemetry.distro.version'];
    return new EdotLog({ _index: MOBILE_REPLAY_INDEX })
      .eventName(eventName)
      .scope({
        name: this.replayScopeName,
        ...(typeof distroVersion === 'string' ? { version: distroVersion } : {}),
      })
      .addResourceAttributes(this.resourceAttributes)
      .addAttributes({ ...this.logAttributes, ...attributes });
  }

  /** Emits `elastic.replay.start` when a mobile B2 (`mp4/h264`) replay segment begins. */
  replayStart({
    segmentId,
    trigger,
    format = MOBILE_REPLAY_FORMAT_MP4_H264,
    screenName,
  }: {
    segmentId: string;
    trigger: 'sampled' | 'error';
    format?: string;
    screenName?: string;
  }): EdotLog {
    return this.replayLog('elastic.replay.start', {
      'elastic.replay.segment.id': this.formatUuid(segmentId),
      'elastic.replay.trigger': trigger,
      'elastic.replay.format': format,
      ...(screenName ? { 'screen.name': screenName } : {}),
    });
  }

  /** Emits one `elastic.replay.event` record (or one UTF-8 chunk of a large video envelope). */
  replayEvent({
    segmentId,
    sequence,
    eventType = MOBILE_REPLAY_VIDEO_EVENT_TYPE,
    format = MOBILE_REPLAY_FORMAT_MP4_H264,
    body,
    screenName,
    chunk,
    packed = false,
  }: {
    segmentId: string;
    sequence: number;
    eventType?: number;
    format?: string;
    body: string;
    screenName?: string;
    chunk?: { index: number; count: number };
    packed?: boolean;
  }): EdotLog {
    return this.replayLog('elastic.replay.event', {
      'elastic.replay.segment.id': this.formatUuid(segmentId),
      'elastic.replay.sequence': sequence,
      'elastic.replay.event.type': eventType,
      'elastic.replay.format': format,
      ...(screenName ? { 'screen.name': screenName } : {}),
      ...(chunk
        ? {
            'elastic.replay.chunk.index': chunk.index,
            'elastic.replay.chunk.count': chunk.count,
          }
        : {}),
      ...(packed ? { 'elastic.replay.packed': true } : {}),
    }).message(body);
  }
}

/** One installation of an EDOT React Native app on one device; narrow it with `platform`. */
export type EdotReactNativeClient = EdotAndroidClient | EdotIosClient;

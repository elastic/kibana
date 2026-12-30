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
  BROWSER_LOGS_INDEX,
  BROWSER_TRACES_INDEX,
  REPLAY_INDEX,
  SEVERITY_ERROR,
  SEVERITY_INFO,
  TRACES_INDEX,
} from '../edot_shared/constants';
import { EdotLog } from '../edot_shared/edot_log';
import { EdotSpan } from '../edot_shared/edot_span';
import { asFloat } from '../edot_shared/as_float';
import { resolveEdotBrowserClickName } from './click_name';
import {
  EVENT_FEATURE_FLAG_EVALUATION,
  featureFlagAttributes,
  type FeatureFlagEvaluation,
} from '../edot_shared/feature_flags';
import { geoAttributes, type GeoFieldNames } from '../edot_shared/geo_attributes';
import type { EdotBackendSpan, EdotBackendSpanDocument } from './edot_backend_span';
import type { EdotBrowserSpan, EdotBrowserSpanDocument } from './edot_browser_span';
import type { EdotBrowserGeo } from './geo_profiles';
import { getWebVitalRating, type WebVitalName } from './health_profiles';

const SCOPE_PREFIX = '@opentelemetry/browser-instrumentation';
const DISTRO_SCOPE_NAME = '@elastic/opentelemetry-browser';
const REPLAY_SCOPE_NAME = `${DISTRO_SCOPE_NAME}/replay`;
// The OpenFeature web SDK hook that reports flag evaluations through the app's OTel logger
const FEATURE_FLAG_SCOPE: OtelScope = { name: '@openfeature/open-telemetry-hooks' };
// Version of the instrumentations, which EDOT Browser's `^0.8.0` range resolves to
const SCOPE_VERSION = '0.8.2';

const prefixed = (
  prefix: string,
  attributes: EdotBrowserCustomAttributes = {}
): Record<string, string | number | boolean> =>
  Object.fromEntries(Object.entries(attributes).map(([key, value]) => [`${prefix}${key}`, value]));

const HTTP_PORT_FROM_PROTOCOL: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443 };

export type EdotBrowserFrustrationKind = 'rage_click' | 'dead_click' | 'error_click';

/** The signed-in user, as an app passes it to EDOT Browser's `setUser()`. */
export interface EdotBrowserUser {
  id: string;
  email?: string;
  /** Written as `user.full_name`, which `setUser()` takes as `name`. */
  fullName?: string;
  /** The user's organization or tenant, written as `elastic.user.account`. */
  account?: string;
  /** Written as `elastic.user.attributes.<key>`, which `setUser()` takes as `attributes`. */
  attributes?: EdotBrowserCustomAttributes;
}

/** What an app passes to EDOT Browser's `setAttributes()`: a value per key. */
export type EdotBrowserCustomAttributes = Readonly<Record<string, string | number | boolean>>;

export interface EdotBrowserClientOptions {
  /** Written as `attributes.session.id` on every log and span when set. */
  sessionId?: string;
  /**
   * Written as `attributes.session.sampling_rate` when below 1: the share of sessions the SDK keeps,
   * which tells the backend how many sessions each one stands for. Needs `sessionId`.
   */
  sessionSamplingRate?: number;
  /** Written as `attributes.session.previous_id` when the session follows another one. Needs `sessionId`. */
  previousSessionId?: string;
  /**
   * Written as `attributes.browser.tab.id` on every log and span, one per browser tab. It is written
   * without `sessionId` too, like the telemetry of a tab whose session expired.
   */
  tabId?: string;
  /**
   * Written as `attributes.user.*` on every log and span, like EDOT Browser's `setUser()` does. It
   * isn't tied to the session, so a tab whose session expired keeps it.
   */
  user?: EdotBrowserUser;
  /**
   * Written as `attributes.elastic.attributes.<key>` on every log and span, like EDOT Browser's
   * `setAttributes()` does. They survive page loads while the session does, so every visit of a
   * session carries them, and they don't depend on a signed-in user.
   */
  attributes?: EdotBrowserCustomAttributes;
  /**
   * Written as `attributes.client.geo.*` on every log and span, like the GeoIP ingest processor does
   * from the client address, or as `resource.attributes.geo.*` with `geoFieldNames: 'otel'`, like the
   * `geoip` processor of an OTel Collector does by default. The SDK sends no location: it comes from
   * the client address a collector or the managed endpoint sets. Leave it out for a visitor whose
   * address has no location.
   */
  geo?: EdotBrowserGeo;
  /** The names `geo` is written under: ECS, as an ingest pipeline does, or OTel, as a collector does. */
  geoFieldNames?: GeoFieldNames;
  /**
   * Writes the web-vitals attribution as a JSON string body on `browser.web_vital` events, like the
   * experimental `includeRawAttribution` option of the web-vitals instrumentation. Off by default.
   */
  includeRawAttribution?: boolean;
  /**
   * Records an `action.<name>` event, as EDOT Browser's `addAction` does, after a click on an
   * element with a `data-otel-action` attribute works, named after the attribute. Off by default.
   */
  customActions?: boolean;
}

/**
 * Timings relative to the time origin, in milliseconds, plus byte sizes. A timing of 0 means the
 * phase didn't happen (e.g. `secureConnectionStart` on a reused connection).
 */
export interface ResourceTimingValues {
  duration: number;
  fetchStart: number;
  domainLookupStart: number;
  domainLookupEnd: number;
  connectStart: number;
  connectEnd: number;
  secureConnectionStart: number;
  requestStart: number;
  responseStart: number;
  responseEnd: number;
  transferSize: number;
  encodedBodySize: number;
  decodedBodySize: number;
}

export interface NavigationTimingValues {
  domInteractive: number;
  domContentLoadedEventStart: number;
  domContentLoadedEventEnd: number;
  domComplete: number;
  loadEventStart: number;
  loadEventEnd: number;
  unloadEventStart: number;
  unloadEventEnd: number;
  redirectCount: number;
}

export type NavigationTimingType = 'navigate' | 'reload' | 'back_forward' | 'prerender';
export type SoftNavigationType = 'push' | 'replace' | 'traverse' | 'reload';
export type HttpInstrumentation = 'fetch' | 'xhr';
export type MouseButton = 'left' | 'middle' | 'right';

const INTEGER_TIMING_KEYS: ReadonlySet<string> = new Set([
  'transferSize',
  'encodedBodySize',
  'decodedBodySize',
  'redirectCount',
]);

const toSnakeCase = (key: string) => key.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);

const toTimingAttributes = (
  prefix: string,
  values: ResourceTimingValues | NavigationTimingValues
): Record<string, number> =>
  Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) => {
      const attributeKey = `${prefix}.${toSnakeCase(key)}`;
      if (INTEGER_TIMING_KEYS.has(key)) {
        return [[attributeKey, Math.round(value)]];
      }
      // Like the instrumentation, phases that didn't happen are written as a plain 0
      return [[attributeKey, value === 0 ? 0 : asFloat(value)]];
    })
  );

/** A single browser running an EDOT Browser-instrumented app; one builder per signal. */
export class EdotBrowserClient {
  constructor(
    private readonly resourceAttributes: Readonly<Record<string, unknown>>,
    private readonly options: EdotBrowserClientOptions = {}
  ) {}

  public get isMobile(): boolean {
    return this.resourceAttributes['browser.mobile'] === true;
  }

  /** Whether the app records custom actions with `addAction` (see `customActions`). */
  public get recordsActions(): boolean {
    return this.options.customActions === true;
  }

  /** Only Chromium-based browsers implement `navigator.userAgentData`, and with it brands. */
  private get isChromium(): boolean {
    return 'browser.brands' in this.resourceAttributes;
  }

  /**
   * The JavaScript engine, which decides how the browser writes stack traces. A browser that isn't
   * Chromium or Firefox is taken for Safari, the other one that is still around. One that EDOT
   * Browser can't identify still runs an engine, which its user agent tells.
   */
  public get browserEngine(): 'chromium' | 'firefox' | 'webkit' {
    if (this.isChromium) {
      return 'chromium';
    }
    const name = this.resourceAttributes['browser.name'];
    if (name === undefined) {
      const userAgent = String(this.resourceAttributes['user_agent.original'] ?? '');
      if (/Firefox\//.test(userAgent)) {
        return 'firefox';
      }
      return /Chrome\/|Edg\//.test(userAgent) ? 'chromium' : 'webkit';
    }
    return name === 'Firefox' ? 'firefox' : 'webkit';
  }

  public get hasSession(): boolean {
    return Boolean(this.options.sessionId);
  }

  /** The same browser once the app has called `setUser()`, or `clearUser()` without a user. */
  public withUser(user?: EdotBrowserUser): EdotBrowserClient {
    return new EdotBrowserClient(this.resourceAttributes, { ...this.options, user });
  }

  /**
   * What EDOT Browser's span and log processors add to every record, the session and the user, and
   * the location that the GeoIP processor adds on ingest.
   */
  private get processorAttributes(): Record<string, unknown> {
    const {
      sessionId,
      sessionSamplingRate,
      previousSessionId,
      tabId,
      user,
      attributes,
      geo,
      geoFieldNames,
    } = this.options;
    return {
      ...(sessionId ? { 'session.id': sessionId } : {}),
      ...(sessionId && sessionSamplingRate !== undefined && sessionSamplingRate < 1
        ? { 'session.sampling_rate': sessionSamplingRate }
        : {}),
      ...(sessionId && previousSessionId ? { 'session.previous_id': previousSessionId } : {}),
      ...(tabId ? { 'browser.tab.id': tabId } : {}),
      ...(user
        ? {
            'user.id': user.id,
            ...(user.email ? { 'user.email': user.email } : {}),
            ...(user.fullName ? { 'user.full_name': user.fullName } : {}),
            ...(user.account ? { 'elastic.user.account': user.account } : {}),
            ...prefixed('elastic.user.attributes.', user.attributes),
          }
        : {}),
      ...prefixed('elastic.attributes.', attributes),
      ...(geo && geoFieldNames !== 'otel' ? geoAttributes(geo, 'ecs') : {}),
    };
  }

  /** The resource of every record: the app's, and the location a collector's `geoip` processor adds. */
  private get resourceWithGeo(): Record<string, unknown> {
    const { geo, geoFieldNames } = this.options;
    return {
      ...this.resourceAttributes,
      ...(geo && geoFieldNames === 'otel' ? geoAttributes(geo, 'otel') : {}),
    };
  }

  private logWithScope(
    eventName: string,
    scope: OtelScope,
    attributes: Record<string, unknown>,
    severityNumber: number = SEVERITY_INFO
  ): EdotLog {
    return new EdotLog({ _index: BROWSER_LOGS_INDEX })
      .eventName(eventName)
      .severity(severityNumber)
      .scope(scope)
      .addResourceAttributes(this.resourceWithGeo)
      .addAttributes({ ...attributes, ...this.processorAttributes });
  }

  private log(
    eventName: string,
    instrumentation: string,
    attributes: Record<string, unknown>,
    severityNumber: number = SEVERITY_INFO
  ): EdotLog {
    return this.logWithScope(
      eventName,
      { name: `${SCOPE_PREFIX}/${instrumentation}`, version: SCOPE_VERSION },
      attributes,
      severityNumber
    );
  }

  /**
   * A record of the replay logger. Its scope version is the version of EDOT Browser, it has no
   * severity and, like every record of the SDK, the session and user attributes of the log
   * processors.
   */
  private replayLog(eventName: string, attributes: Record<string, unknown>): EdotLog {
    const distroVersion = this.resourceAttributes['telemetry.distro.version'];
    return new EdotLog({ _index: REPLAY_INDEX })
      .eventName(eventName)
      .scope({
        name: REPLAY_SCOPE_NAME,
        ...(typeof distroVersion === 'string' ? { version: distroVersion } : {}),
      })
      .addResourceAttributes(this.resourceWithGeo)
      .addAttributes({ ...attributes, ...this.processorAttributes });
  }

  /**
   * Emitted when a segment starts recording, once per page load that records. Its timestamp is the
   * one of the segment's first rrweb event.
   */
  replayStart({
    segmentId,
    trigger,
    format = 'rrweb/2',
  }: {
    segmentId: string;
    /** `sampled` when recording started with the page, `error` when an error started it. */
    trigger: 'sampled' | 'error';
    format?: string;
  }) {
    return this.replayLog('elastic.replay.start', {
      'elastic.replay.segment.id': segmentId,
      'elastic.replay.trigger': trigger,
      'elastic.replay.format': format,
    });
  }

  /**
   * One rrweb event, or one chunk of a large one: `body` is the event's JSON, or the piece of it.
   * Chunk and packed attributes are only written when they differ from their defaults, like the
   * SDK does.
   */
  replayEvent({
    segmentId,
    sequence,
    eventType,
    body,
    chunk,
    packed = false,
  }: {
    segmentId: string;
    /** Position of the event in its segment, from 0. All chunks of an event share it. */
    sequence: number;
    /** rrweb's event type. */
    eventType: number;
    body: string;
    /** Set for the chunks of a split event, `index` counting from 0. */
    chunk?: { index: number; count: number };
    /** The body is `@rrweb/packer` output instead of plain JSON. */
    packed?: boolean;
  }) {
    return this.replayLog('elastic.replay.event', {
      'elastic.replay.segment.id': segmentId,
      'elastic.replay.sequence': sequence,
      'elastic.replay.event.type': eventType,
      ...(chunk
        ? { 'elastic.replay.chunk.index': chunk.index, 'elastic.replay.chunk.count': chunk.count }
        : {}),
      ...(packed ? { 'elastic.replay.packed': true } : {}),
    }).message(body);
  }

  /**
   * Emitted by the distro when a session starts, at page load. Its attributes are the session
   * ones, so it needs a `sessionId`.
   */
  sessionStart() {
    const distroVersion = this.resourceAttributes['telemetry.distro.version'];
    return this.logWithScope(
      'session.start',
      {
        name: DISTRO_SCOPE_NAME,
        ...(typeof distroVersion === 'string' ? { version: distroVersion } : {}),
      },
      {}
    );
  }

  navigation({
    url,
    sameDocument,
    hashChange = false,
    type,
  }: {
    url: string;
    sameDocument: boolean;
    hashChange?: boolean;
    /** Only set for soft (same-document) navigations. */
    type?: SoftNavigationType;
  }) {
    return this.log('browser.navigation', 'navigation', {
      'url.full': url,
      'browser.navigation.same_document': sameDocument,
      'browser.navigation.hash_change': hashChange,
      ...(type ? { 'browser.navigation.type': type } : {}),
    });
  }

  navigationTiming({
    url,
    type,
    timings,
    resourceTimings,
  }: {
    url: string;
    type: NavigationTimingType;
    timings: NavigationTimingValues;
    resourceTimings: ResourceTimingValues;
  }) {
    return this.log('browser.navigation_timing', 'navigation-timing', {
      'url.full': url,
      'browser.navigation_timing.type': type,
      ...toTimingAttributes('browser.navigation_timing', timings),
      ...toTimingAttributes('browser.resource_timing', resourceTimings),
    });
  }

  resourceTiming({
    url,
    initiatorType,
    timings,
    nextHopProtocol,
    renderBlockingStatus,
  }: {
    url: string;
    initiatorType: string;
    timings: ResourceTimingValues;
    nextHopProtocol?: string;
    renderBlockingStatus?: 'blocking' | 'non-blocking';
  }) {
    return this.log('browser.resource_timing', 'resource-timing', {
      'url.full': url,
      'browser.resource_timing.initiator_type': initiatorType,
      ...toTimingAttributes('browser.resource_timing', timings),
      // Redirects and service workers aren't simulated
      'browser.resource_timing.redirect_start': 0,
      'browser.resource_timing.redirect_end': 0,
      'browser.resource_timing.worker_start': 0,
      ...(nextHopProtocol ? { 'browser.resource_timing.next_hop_protocol': nextHopProtocol } : {}),
      // Only Chromium-based browsers report the render-blocking status
      ...(renderBlockingStatus && this.isChromium
        ? { 'browser.resource_timing.render_blocking_status': renderBlockingStatus }
        : {}),
    });
  }

  webVital({
    name,
    value,
    delta = value,
    id,
    navigationType,
    attribution,
  }: {
    name: WebVitalName;
    value: number;
    delta?: number;
    id: string;
    navigationType: string;
    attribution?: Record<string, unknown>;
  }) {
    // CLS is unitless and small, all other vitals are milliseconds
    const decimals = name === 'cls' ? 4 : 1;
    const log = this.log('browser.web_vital', 'web-vitals', {
      'browser.web_vital.name': name,
      'browser.web_vital.value': asFloat(value, decimals),
      'browser.web_vital.delta': asFloat(delta, decimals),
      'browser.web_vital.rating': getWebVitalRating(name, value),
      'browser.web_vital.id': id,
      'browser.web_vital.navigation_type': navigationType,
    });
    return attribution && this.options.includeRawAttribution
      ? log.message(JSON.stringify(attribution))
      : log;
  }

  click({
    pageX,
    pageY,
    tagName,
    cssSelector,
    button = 'left',
    otelAttributes = {},
    label,
    text,
  }: {
    pageX: number;
    pageY: number;
    tagName: string;
    /** Unset when the instrumentation can't build a selector for the element. */
    cssSelector?: string;
    button?: MouseButton;
    /** The element's `data-otel-*` attributes, without the prefix. */
    otelAttributes?: Record<string, string>;
    /** The `aria-label` of a button or link. */
    label?: string;
    /** The visible text of a button or link. */
    text?: string;
  }) {
    // EDOT Browser names every click: `data-otel-action`, the label or text of a button or link,
    // or else the selector.
    const name = resolveEdotBrowserClickName({
      otelAttributes,
      ariaLabel: label,
      text,
      cssSelector,
    });
    return this.log('browser.user_action.click', 'user-action', {
      'browser.page.x': Math.round(pageX),
      'browser.page.y': Math.round(pageY),
      'browser.tag_name': tagName,
      'browser.element.attributes': otelAttributes,
      'browser.mouse_event.button': button,
      ...(cssSelector !== undefined ? { 'browser.css_selector': cssSelector } : {}),
      ...(name
        ? { 'browser.user_action.name': name.name, 'browser.user_action.name_source': name.source }
        : {}),
    });
  }

  /**
   * An app-defined event of EDOT Browser's `addAction`, a log of the distro's logger named
   * `action.<name>`, with the attributes the app passes and the page URL.
   */
  action({
    name,
    url,
    attributes = {},
  }: {
    name: string;
    /** The page URL when the app recorded it. */
    url: string;
    attributes?: Record<string, string | number | boolean>;
  }) {
    const distroVersion = this.resourceAttributes['telemetry.distro.version'];
    return new EdotLog({ _index: BROWSER_LOGS_INDEX })
      .eventName(`action.${name}`)
      .severity(SEVERITY_INFO)
      .scope({
        name: DISTRO_SCOPE_NAME,
        ...(typeof distroVersion === 'string' ? { version: distroVersion } : {}),
      })
      .addResourceAttributes(this.resourceWithGeo)
      .addAttributes({ ...attributes, 'url.full': url, ...this.processorAttributes });
  }

  /**
   * A rage, dead or error click, which EDOT Browser's frustration detection reports with the
   * distro's logger, without a severity. Its timestamp is the one of the first click.
   */
  frustration({
    kind,
    pageX,
    pageY,
    tagName,
    cssSelector,
    url,
    clickCount,
    exception,
  }: {
    kind: EdotBrowserFrustrationKind;
    pageX: number;
    pageY: number;
    tagName: string;
    cssSelector?: string;
    /** The page URL when the user clicked. */
    url: string;
    /** Rage clicks only: the number of clicks in the burst. */
    clickCount?: number;
    /** Error clicks only: the first uncaught exception after the click. */
    exception?: { type?: string; message: string };
  }) {
    const distroVersion = this.resourceAttributes['telemetry.distro.version'];
    return new EdotLog({ _index: BROWSER_LOGS_INDEX })
      .eventName(`elastic.frustration.${kind}`)
      .scope({
        name: DISTRO_SCOPE_NAME,
        ...(typeof distroVersion === 'string' ? { version: distroVersion } : {}),
      })
      .addResourceAttributes(this.resourceWithGeo)
      .addAttributes({
        ...(cssSelector !== undefined ? { 'browser.css_selector': cssSelector } : {}),
        'browser.tag_name': tagName,
        'browser.page.x': Math.round(pageX),
        'browser.page.y': Math.round(pageY),
        'url.full': url,
        ...(clickCount !== undefined ? { 'elastic.frustration.click_count': clickCount } : {}),
        ...(exception?.type ? { 'exception.type': exception.type } : {}),
        ...(exception ? { 'exception.message': exception.message } : {}),
        ...this.processorAttributes,
      });
  }

  /**
   * A `feature_flag.evaluation` event of the OpenFeature OTel hook. It goes through EDOT Browser's
   * log processors, so it carries the session and the user like every record of the page.
   */
  featureFlagEvaluation(evaluation: FeatureFlagEvaluation) {
    return this.logWithScope(
      EVENT_FEATURE_FLAG_EVALUATION,
      FEATURE_FLAG_SCOPE,
      featureFlagAttributes(evaluation)
    );
  }

  /**
   * An uncaught exception. Only errors have a type and a stack trace: a thrown string or a rejected
   * promise with a plain value has a message and nothing else.
   */
  exception({
    type,
    message,
    stacktrace,
  }: {
    type?: string;
    message: string;
    stacktrace?: string;
  }) {
    return this.log(
      'exception',
      'errors',
      {
        ...(type !== undefined ? { 'exception.type': type } : {}),
        'exception.message': message,
        ...(stacktrace !== undefined ? { 'exception.stacktrace': stacktrace } : {}),
      },
      SEVERITY_ERROR
    );
  }

  /**
   * A fetch/XHR request. Omit `statusCode` and pass `errorType` for requests that never received
   * a response (network errors).
   */
  httpRequest({
    method,
    url,
    statusCode,
    errorType,
    requestBodySize,
    instrumentation = 'fetch',
    traceId = generateLongId(),
    spanId = generateShortId(),
  }: {
    method: string;
    url: string;
    statusCode?: number;
    errorType?: string;
    /** Size in bytes of a request body of known length, which fetch reports for e.g. JSON POSTs. */
    requestBodySize?: number;
    instrumentation?: HttpInstrumentation;
    traceId?: string;
    spanId?: string;
  }): EdotBrowserSpan {
    const parsedUrl = new URL(url);
    const serverPort = Number(parsedUrl.port) || HTTP_PORT_FROM_PROTOCOL[parsedUrl.protocol];
    const isError = statusCode === undefined || statusCode >= 400 || errorType !== undefined;
    const resolvedErrorType =
      errorType ?? (statusCode !== undefined ? String(statusCode) : undefined);

    return new EdotSpan<EdotBrowserSpanDocument>({
      _index: BROWSER_TRACES_INDEX,
      trace_id: traceId,
      span_id: spanId,
      name: method,
      kind: 'Client',
      status: { code: isError ? 'Error' : 'Unset' },
      scope: { name: `${SCOPE_PREFIX}/${instrumentation}`, version: SCOPE_VERSION },
      resource: { attributes: this.resourceWithGeo },
      attributes: {
        'http.request.method': method,
        'url.full': url,
        'server.address': parsedUrl.hostname,
        ...(serverPort ? { 'server.port': serverPort } : {}),
        ...(requestBodySize !== undefined ? { 'http.request.body.size': requestBodySize } : {}),
        ...(statusCode !== undefined ? { 'http.response.status_code': statusCode } : {}),
        ...(isError && resolvedErrorType ? { 'error.type': resolvedErrorType } : {}),
        ...this.processorAttributes,
      },
    });
  }

  /**
   * The span of a backend service that serves a request of this client, in the trace the browser
   * started: a server span whose parent is the request's client span, which only exists when the
   * browser sent the trace context to the service. The service is the app's API, named after the
   * app (`<app>-api`), in its environment, and written to the shared OTel traces index.
   */
  backendSpan({
    method,
    route,
    statusCode,
    traceId,
    parentSpanId,
    spanId = generateShortId(),
  }: {
    method: string;
    /** The route the service matched, e.g. `/api/orders/{id}`. */
    route: string;
    statusCode: number;
    traceId: string;
    /** The span of the browser's request. */
    parentSpanId: string;
    spanId?: string;
  }): EdotBackendSpan {
    const environment = this.resourceAttributes['deployment.environment.name'];
    const serviceName = `${String(this.resourceAttributes['service.name'])}-api`;
    return new EdotSpan<EdotBackendSpanDocument>({
      _index: TRACES_INDEX,
      trace_id: traceId,
      span_id: spanId,
      parent_span_id: parentSpanId,
      name: `${method} ${route}`,
      kind: 'Server',
      status: { code: statusCode >= 500 ? 'Error' : 'Unset' },
      scope: { name: '@opentelemetry/instrumentation-http', version: '0.57.0' },
      resource: {
        attributes: {
          'service.name': serviceName,
          'telemetry.sdk.language': 'nodejs',
          'telemetry.sdk.name': 'opentelemetry',
          ...(environment !== undefined ? { 'deployment.environment.name': environment } : {}),
        },
      },
      attributes: {
        'http.request.method': method,
        'http.route': route,
        'http.response.status_code': statusCode,
      },
    });
  }
}

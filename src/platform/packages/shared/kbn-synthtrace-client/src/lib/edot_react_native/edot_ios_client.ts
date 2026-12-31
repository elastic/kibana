/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OtelScope } from '../otel_logs';
import { EVENT_APP_CRASH, SEVERITY_FATAL } from '../edot_shared/constants';
import { ERROR_KIND_HANG } from '../edot_shared/proposed_signals';
import type { EdotLog } from '../edot_shared/edot_log';
import {
  EdotReactNativeClientBase,
  type CrashOptions,
  type FreezeOptions,
  type HttpExceptionEventOptions,
  type HttpRequestOptions,
} from './edot_react_native_client';
import { MOBILE_PLATFORM } from './device_profiles';
import {
  MOBILE_SPAN_KIND,
  MOBILE_SPAN_STATUS,
  type EdotReactNativeSpan,
} from './edot_react_native_span';
import { iosCrashReport, type IosCrashReport } from './ios_crash_report';

const HTTP_SCOPE: OtelScope = { name: 'NSURLSession', version: '1.0.0' };
const CRASH_SCOPE: OtelScope = { name: 'PLCrashReporter', version: '0.0.3' };
const VIEW_CONTROLLER_SCOPE: OtelScope = { name: 'UIViewController', version: '0.0.3' };
const LIFECYCLE_SCOPE: OtelScope = { name: 'ApplicationLifecycle' };
const HANG_SCOPE: OtelScope = { name: 'AppHangs', version: '0.0.3' };
/** Instrumentation scope emitted by EDOT iOS session replay records. */
export const IOS_REPLAY_SCOPE_NAME = 'co.elastic.otel.ios.instrumentation.replay';

// `HTTPURLResponse.localizedString(forStatusCode:)`, which EDOT iOS writes on HTTP errors
const STATUS_TEXT: Readonly<Record<number, string>> = {
  400: 'bad request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not found',
  408: 'request timed out',
  429: 'too many requests',
  500: 'internal server error',
  502: 'bad gateway',
  503: 'service unavailable',
  504: 'gateway timed out',
};

/** An address in the app's binary for a symbol, the same for every hang in it. */
const appFrameAddress = (symbol: string): string => {
  const offset = [...symbol].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 0xfffff, 0);
  return `0x${(0x100000000 + offset * 4).toString(16).padStart(16, '0')}`;
};

/** Like `HTTPURLResponse.localizedString(forStatusCode:)`, with its fallback per status class. */
const statusText = (statusCode: number): string =>
  STATUS_TEXT[statusCode] ?? (statusCode < 500 ? 'client error' : 'server error');

export type IosAppState = 'active' | 'inactive' | 'background' | 'foreground' | 'terminate';

/** One installation of an EDOT React Native app on an iOS device, recorded by EDOT iOS. */
export class EdotIosClient extends EdotReactNativeClientBase {
  public readonly platform = MOBILE_PLATFORM.IOS;
  // EDOT iOS only adds the cellular details to HTTP spans, and never to logs
  protected readonly cellularOnAllSpans = false;
  protected readonly replayScopeName = IOS_REPLAY_SCOPE_NAME;

  protected formatUuid(uuid: string): string {
    return uuid.toUpperCase();
  }

  protected deviceAttributes(): Record<string, string> {
    const { deviceId } = this.options;
    return deviceId ? { 'device.id': deviceId.toUpperCase() } : {};
  }

  httpRequest({
    method,
    url,
    statusCode,
    errorType,
    requestBodySize,
    responseBodySize,
    traceId,
    spanId,
    parentSpanId,
  }: HttpRequestOptions): EdotReactNativeSpan {
    const parsedUrl = new URL(url);
    const isError =
      errorType !== undefined || statusCode === undefined || statusCode < 100 || statusCode >= 400;
    return this.span({
      traceId,
      spanId,
      parentSpanId,
      // EDOT iOS names HTTP spans after the host, without the port
      name: `${method} ${parsedUrl.hostname}`,
      kind: MOBILE_SPAN_KIND.CLIENT,
      scope: HTTP_SCOPE,
      status: isError ? MOBILE_SPAN_STATUS.ERROR : MOBILE_SPAN_STATUS.UNSET,
      attributes: {
        'http.request.method': method,
        'url.full': parsedUrl.href,
        'url.path': parsedUrl.pathname,
        'url.scheme': parsedUrl.protocol.replace(':', ''),
        'server.address': parsedUrl.hostname,
        ...(parsedUrl.port ? { 'server.port': Number(parsedUrl.port) } : {}),
        ...(requestBodySize !== undefined ? { 'http.request.body.size': requestBodySize } : {}),
        ...(statusCode !== undefined ? { 'http.response.status_code': statusCode } : {}),
        ...(statusCode !== undefined && responseBodySize !== undefined
          ? { 'http.response.body.size': responseBodySize }
          : {}),
        // Only transport errors get an error type, 4xx/5xx get an `exception` span event
        ...(errorType !== undefined ? { 'error.type': errorType } : {}),
        ...this.httpSpanAttributes(),
      },
    });
  }

  /**
   * The `exception` span event of a failed HTTP request, which EDOT iOS adds for transport errors
   * and 4xx/5xx responses.
   */
  httpExceptionEvent({
    traceId,
    spanId,
    statusCode,
    errorType,
    errorMessage = '',
  }: HttpExceptionEventOptions): EdotLog | undefined {
    const ids = { traceId, spanId };
    if (errorType !== undefined) {
      return this.exceptionEvent(
        HTTP_SCOPE,
        { 'exception.type': errorType, 'exception.message': errorMessage },
        ids
      );
    }
    if (statusCode !== undefined && statusCode >= 400) {
      return this.exceptionEvent(
        HTTP_SCOPE,
        { 'exception.type': String(statusCode), 'exception.message': statusText(statusCode) },
        ids
      );
    }
    return undefined;
  }

  /**
   * A crash as PLCrashReporter records it, which EDOT iOS reports on the next launch, so set
   * `observedAt` to the crash time.
   */
  crash({ type, message, stacktrace }: CrashOptions): EdotLog {
    // The crash reporter skips the log processors, so only the session and connection are set
    return this.log(
      CRASH_SCOPE,
      {
        'exception.type': type,
        'exception.message': message,
        'exception.stacktrace': stacktrace,
        ...this.logAttributes,
      },
      { eventName: EVENT_APP_CRASH, severityNumber: SEVERITY_FATAL }
    );
  }

  /** A hang: the main thread was blocked for longer than the hang threshold. */
  freeze(options: FreezeOptions): EdotLog {
    const { durationMs, frames = [] } = options;
    const message = `Main thread blocked for ${(durationMs / 1_000).toFixed(1)} seconds`;
    // Blocked in the app's code, the run loop calls into it; without frames, it waits for an event
    const runLoop = frames.length
      ? [
          'CoreFoundation 0x00000001a1b6c4f8 __CFRUNLOOP_IS_CALLING_OUT_TO_A_SOURCE0_PERFORM_FUNCTION__ + 28',
          'CoreFoundation 0x00000001a1b68e2c __CFRunLoopRun + 1208',
        ]
      : [
          'libsystem_kernel.dylib 0x00000001f2a3c8b4 mach_msg2_trap + 8',
          'libsystem_kernel.dylib 0x00000001f2a4f0d0 mach_msg2_internal + 76',
          'CoreFoundation 0x00000001a1b6a5b0 __CFRunLoopServiceMachPort + 160',
          'CoreFoundation 0x00000001a1b68e2c __CFRunLoopRun + 1208',
        ];
    const lines = [
      ...frames.map((symbol) => `${this.executable} ${appFrameAddress(symbol)} ${symbol} + 112`),
      ...runLoop,
      'UIKitCore 0x00000001a4c8b2a4 UIApplicationMain + 340',
    ].map((frame, index) => {
      const [binary, ...rest] = frame.split(' ');
      return `${String(index).padEnd(4)}${binary.padEnd(28)}${rest.join(' ')}`;
    });
    return this.freezeLog(
      HANG_SCOPE,
      ERROR_KIND_HANG,
      { type: 'AppHang', message, stacktrace: ['Thread 0 (main thread):', ...lines].join('\n') },
      options
    );
  }

  /** The bundle's executable, named after the app like Xcode's default product name. */
  private get executable(): string {
    return String(this.resourceAttributes['service.name'])
      .split(/[^a-z0-9]+/i)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join('');
  }

  /**
   * The PLCrashReporter report of a crash of this installation, as EDOT iOS cuts it down for
   * `exception.stacktrace`, and the signal's address for `exception.message`.
   */
  crashReport({
    signal,
    code,
    crashedAt,
    random,
  }: {
    signal: string;
    code: string;
    crashedAt: number;
    random: () => number;
  }): IosCrashReport {
    const {
      'service.version': serviceVersion,
      'app.build_id': buildNumber,
      'device.model.identifier': hardwareModel,
      'os.version': fullOsVersion,
      'os.description': osDescription,
    } = this.resourceAttributes;
    // `os.description` keeps the version as the OS reports it, e.g. `18.1` rather than `18.1.0`
    const [, osVersion = String(fullOsVersion), osBuild = ''] =
      /Version (\S+) \(Build (\S+)\)/.exec(String(osDescription)) ?? [];
    return iosCrashReport({
      signal,
      code,
      crashedAt,
      executable: this.executable,
      appId: this.appId,
      serviceVersion: String(serviceVersion),
      buildNumber: String(buildNumber),
      hardwareModel: String(hardwareModel),
      osVersion,
      osBuild,
      installationId: this.formatUuid(this.options.installationId),
      native: this.native,
      random,
    });
  }

  /** A screen appearing, from `viewWillAppear` to `viewDidAppear`, titled like its view controller. */
  viewAppearing({
    title,
    traceId,
    spanId,
  }: {
    title: string;
    traceId?: string;
    spanId?: string;
  }): EdotReactNativeSpan {
    return this.span({
      name: `${title} - view appearing`,
      kind: MOBILE_SPAN_KIND.CLIENT,
      scope: VIEW_CONTROLLER_SCOPE,
      status: MOBILE_SPAN_STATUS.OK,
      attributes: this.spanAttributes(),
      traceId,
      spanId,
    });
  }

  /** A UIApplication lifecycle notification. */
  lifecycle(state: IosAppState): EdotLog {
    return this.log(
      LIFECYCLE_SCOPE,
      { 'ios.app.state': state, ...this.logAttributes },
      { eventName: 'device.app.lifecycle' }
    );
  }
}

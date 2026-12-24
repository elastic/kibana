/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OtelLogDocument } from '../otel_logs';
import type { FeatureFlagEvaluation } from '../edot_shared/feature_flags';
import type { Serializable } from '../serializable';
import { sample, type Distribution } from '../edot_shared/health_profiles';
import {
  ATTR_SCREEN_NAME,
  START_TYPE_COLD,
  START_TYPE_WARM,
} from '../edot_shared/proposed_signals';
import { between, pick, pickWeighted, randomHex } from '../edot_shared/random';
import { createSeededRandom } from '../utils/seeded_random';
import { MOBILE_PLATFORM, type MobilePlatform } from './device_profiles';
import type { EdotReactNativeClient, FreezeOptions } from './edot_react_native_client';
import { MOBILE_SPAN_KIND, type EdotReactNativeSpanDocument } from './edot_react_native_span';
import type { MobileHealthProfile } from './health_profiles';

/**
 * A time when the endpoint is down, from `start` up to `end`: a request sent then fails at the
 * outage's rate, with its status codes, instead of the endpoint's.
 */
export interface EdotReactNativeOutage {
  start: number;
  end: number;
  failureRate: number;
  /** The endpoint's status codes when unset. */
  failureStatusCodes?: readonly number[];
}

export interface EdotReactNativeRequest {
  method: string;
  url: string;
  /** Overrides the health profile's failure rate for this endpoint. */
  failureRate?: number;
  /** Times when the endpoint is down. */
  outages?: readonly EdotReactNativeOutage[];
  /** Status codes to pick from when the request fails. Empty or unset, 5xx server errors. */
  failureStatusCodes?: readonly number[];
  /** Multiplies the health profile's HTTP latency. */
  latencyFactor?: number;
  /** Size of the request body in bytes. Sampled for POST and PUT requests when unset. */
  bodySizeBytes?: number;
  /** The message the app logs with `emitLog(message, 'error')` when the request fails. */
  errorLog?: string;
  /** The `service.name` of the backend that answers, with a SERVER span under proposed signals. */
  backend?: string;
}

export interface EdotReactNativeWidget {
  /** `app.widget.id`, e.g. from the `testID` prop. */
  id: string;
  /** `app.widget.name`, e.g. the visible text. */
  name?: string;
  /** Request fired by tapping the widget. */
  request?: EdotReactNativeRequest;
}

export interface EdotReactNativeScreen {
  name: string;
  /**
   * The navigation title of the screen's view controller, which names its span on iOS. Screens
   * without one are named after their react-native-screens class, `RNSScreen`.
   */
  iosTitle?: string;
  /** Requests fired when the screen is shown. */
  requests?: readonly EdotReactNativeRequest[];
  widgets?: readonly EdotReactNativeWidget[];
  /** Multiplies how often the main thread freezes on this screen, with proposed signals. */
  freezeFactor?: number;
  /**
   * Multiplies how often the screen drops frames, like a screen that renders a long list or a
   * map. Only EDOT Android reports dropped frames, with proposed signals.
   */
  jankFactor?: number;
}

export interface EdotReactNativeCrashTemplate {
  type: string;
  message: string;
  /** How often the crash happens compared to the other ones of the app, 1 when unset. */
  weight?: number;
}

/** Where a freeze blocked the main thread, as `FreezeOptions.frames`. */
export interface EdotReactNativeFreezeTemplate {
  frames: readonly string[];
  /** The screen whose code blocks the main thread; any screen when unset. */
  screen?: string;
}

export interface EdotReactNativeAppModel {
  /** The first screen is the one the app opens on. */
  screens: readonly EdotReactNativeScreen[];
  /** Messages of errors the app logs, on top of the ones of failed requests. */
  errorLogs?: readonly string[];
  /** Crashes specific to this app per platform, on top of common ones. */
  crashes?: Partial<Record<MobilePlatform, readonly EdotReactNativeCrashTemplate[]>>;
  /** Exceptions the app catches and reports per platform, on top of common ones. */
  handledErrors?: Partial<Record<MobilePlatform, readonly EdotReactNativeCrashTemplate[]>>;
  /** Where this app blocks its main thread per platform, on top of common ones. */
  freezes?: Partial<Record<MobilePlatform, readonly EdotReactNativeFreezeTemplate[]>>;
  /**
   * The hang threshold EDOT iOS is configured with, in milliseconds; `DEFAULT_HANG_THRESHOLD_MS`
   * when unset. A lower one reports shorter hangs; how often they happen is the health profile's
   * `hangRate`, which must be raised separately to report more of them.
   */
  hangThresholdMs?: number;
}

/** Spans the app creates itself, as the SDKs don't record launches or React Native screens. */
export interface ManualSpanOptions {
  /** An `app.launch` span for every cold launch. */
  launch?: boolean;
  /** A span named after the screen for every screen view, on both platforms. */
  screens?: boolean;
}

/** When the session takes place: from `start` on, or ending at `end`. */
type SessionAnchor = { start: number; end?: undefined } | { end: number; start?: undefined };

export type EdotReactNativeSessionOptions = SessionAnchor & {
  client: EdotReactNativeClient;
  app: EdotReactNativeAppModel;
  health: MobileHealthProfile;
  screenViews: number;
  /** Times the user opens the app during the session; screen views are spread over them. */
  visits?: number;
  /** How long the user stays on a screen once it has appeared, in milliseconds. */
  dwell?: Distribution;
  manualSpans?: ManualSpanOptions;
  /**
   * Writes the signals proposed for the SDKs: session, app start and screen events, screen load
   * spans, freezes, backend spans, and crashes reported on the next launch on both platforms.
   */
  proposedSignals?: boolean;
  /**
   * Writes an `elastic.app.start` per launch, as the SDKs will through the native layer; always on
   * with `proposedSignals`.
   */
  appStartEvents?: boolean;
  /** The previous session of the installation, written as `session.previous_id`. */
  previousSessionId?: string;
  /**
   * The flags the app evaluates at every launch, cold or warm, right after it has started, as
   * `feature_flag.evaluation` events. None when unset.
   */
  featureFlags?: readonly FeatureFlagEvaluation[];
  /**
   * Draws the dropped frames that EDOT Android reports with proposed signals, as `app.jank` events,
   * from this source of its own so that the rest of the session stays as it is. None when unset.
   */
  jankRandom?: () => number;
  random?: () => number;
};

export type EdotReactNativeDocument = OtelLogDocument | EdotReactNativeSpanDocument;
export type EdotReactNativeEvent = Serializable<EdotReactNativeDocument>;

const MINUTE_MS = 60_000;
// Both SDKs start a new session after 30 minutes without activity
export const SESSION_IDLE_TIMEOUT_MS = 30 * MINUTE_MS;
// EDOT Android also starts a new session after 4 hours
export const ANDROID_MAX_SESSION_MS = 4 * 60 * MINUTE_MS;
export const DEFAULT_DWELL: Distribution = { median: 15_000, sigma: 0.9 };
const MIN_DWELL_MS = 1_000;
// A return to the app takes much less than a cold launch
const WARM_LAUNCH_FACTOR = 0.25;
const MAX_TAPS_PER_SCREEN = 2;
// Android reports an ANR after its 5-second input timeout
const ANR_THRESHOLD_MS = 5_000;
const DEFAULT_HANG_THRESHOLD_MS = 2_000;
// How far past its threshold the main thread stays blocked, as a share of the threshold
const FREEZE_OVERRUN: Distribution = { median: 0.6, sigma: 0.8, max: 9 };
const JAVASCRIPT_EXCEPTION = 'com.facebook.react.common.JavascriptException';
// The slow-rendering instrumentation counts the frames over each threshold in every period: slow
// frames miss a 60 Hz frame (16 ms), frozen frames take 700 ms or more
const JANK_PERIOD_SECONDS = 1;
const SLOW_FRAME_THRESHOLD_SECONDS = 0.016;
const FROZEN_FRAME_THRESHOLD_SECONDS = 0.7;
// Shares of the screen views with slow and with frozen frames on a device without slowdown
const SLOW_FRAMES_RATE = 0.2;
const FROZEN_FRAMES_RATE = 0.01;
const MAX_JANK_PERIODS = 4;
const DEFAULT_FAILURE_STATUS_CODES = [500, 502, 503, 504] as const;
// How often the SDKs' batch processors export what has ended since, in milliseconds. A crash loses
// what still waits in their queues: EDOT Android exports spans every second and flushes only logs
// when it crashes, EDOT iOS exports spans and logs every 5 seconds and flushes nothing.
const EXPORT_DELAY_MS: Readonly<Record<MobilePlatform, { spans: number; logs: number }>> = {
  android: { spans: 1_000, logs: 0 },
  ios: { spans: 5_000, logs: 5_000 },
};

const COMMON_HANDLED_ERRORS: Readonly<
  Record<MobilePlatform, readonly EdotReactNativeCrashTemplate[]>
> = {
  android: [
    { type: 'java.io.IOException', message: 'Failed to read the disk cache' },
    {
      type: 'org.json.JSONException',
      message: 'Value null of type org.json.JSONObject$1 cannot be converted to JSONObject',
    },
  ],
  ios: [
    { type: 'Swift.DecodingError', message: 'The data couldn’t be read because it is missing.' },
    { type: 'NSCocoaErrorDomain', message: 'The file couldn’t be opened.' },
  ],
};

const COMMON_ERROR_LOGS: readonly string[] = [
  'Failed to restore persisted state',
  'Image failed to load',
  'Unexpected response format',
];

export const COMMON_CRASHES: Readonly<
  Record<MobilePlatform, readonly EdotReactNativeCrashTemplate[]>
> = {
  android: [
    {
      type: JAVASCRIPT_EXCEPTION,
      message: "TypeError: Cannot read property 'map' of undefined, js engine: hermes",
    },
    {
      type: 'java.lang.OutOfMemoryError',
      message: 'Failed to allocate a 33554448 byte allocation with 25165824 free bytes',
    },
    { type: 'java.lang.IllegalStateException', message: 'Fragment not attached to an activity.' },
  ],
  // EDOT iOS reports the BSD signal and its code, never a Mach exception such as EXC_BAD_ACCESS;
  // the message is completed with an address
  ios: [
    { type: 'SIGABRT', message: '#0' },
    { type: 'SIGSEGV', message: 'SEGV_MAPERR' },
    { type: 'SIGBUS', message: 'BUS_ADRERR' },
  ],
};

const COMMON_FREEZES: Readonly<Record<MobilePlatform, readonly EdotReactNativeFreezeTemplate[]>> = {
  android: [
    {
      frames: [
        'android.app.SharedPreferencesImpl$EditorImpl.commit(SharedPreferencesImpl.java:604)',
        'com.example.settings.SettingsStore.save(SettingsStore.kt:42)',
      ],
    },
    {
      frames: [
        'android.database.sqlite.SQLiteConnection.nativeExecuteForCursorWindow(Native Method)',
        'android.database.sqlite.SQLiteQuery.fill(SQLiteQuery.java:67)',
        'com.example.data.HistoryDao.loadAll(HistoryDao.kt:31)',
      ],
    },
  ],
  ios: [
    { frames: ['JSONDecoder.decode<A>(_:from:)', 'FeedStore.loadCachedFeed()'] },
    { frames: ['NSManagedObjectContext.fetch(_:)', 'HistoryStore.allEntries()'] },
  ],
};

/**
 * The freeze of a screen view, as `FreezeOptions` for the platform's SDK. It happens on the screen
 * the user sees, so an ANR is user-perceived, and the session goes on after it, so it isn't fatal.
 */
const describeFreeze = (
  { client, app, random }: SessionContext,
  screenName: string
): FreezeOptions => {
  const isAndroid = client.platform === MOBILE_PLATFORM.ANDROID;
  const thresholdMs = isAndroid
    ? ANR_THRESHOLD_MS
    : (app.hangThresholdMs ?? DEFAULT_HANG_THRESHOLD_MS);
  const { frames } = pick(
    random,
    [...(app.freezes?.[client.platform] ?? []), ...COMMON_FREEZES[client.platform]].filter(
      ({ screen }) => screen === undefined || screen === screenName
    )
  );
  return {
    durationMs: thresholdMs * (1 + sample(FREEZE_OVERRUN, random)),
    thresholdMs,
    ...(isAndroid ? { userPerceived: true } : {}),
    frames,
  };
};

interface TransportError {
  type: string;
  message: string;
}

const TRANSPORT_ERRORS: Readonly<Record<MobilePlatform, readonly TransportError[]>> = {
  android: [
    { type: 'java.net.SocketTimeoutException', message: 'timeout' },
    { type: 'java.net.UnknownHostException', message: 'Unable to resolve host' },
  ],
  // EDOT iOS writes the runtime class of the error, which URLSession creates as Foundation's
  // NSURLError; Swift only bridges it to the URLError struct when the error is cast
  ios: [
    { type: 'NSURLError', message: 'The request timed out.' },
    { type: 'NSURLError', message: 'The Internet connection appears to be offline.' },
  ],
};

/*
 * How a session is built
 *
 * Like EDOT Browser sessions, a session is planned first and then simulated.
 *
 * Planning (`planVisits`) decides the session's structure and timing:
 * - A session is a sequence of visits: the user opens the app, goes through a few screens and
 *   leaves it. Visits are less than 30 minutes apart, otherwise the SDKs would start a new session,
 *   and EDOT Android sessions last at most 4 hours.
 * - A visit starts with a launch, cold for the first visit and warm when the user comes back, and
 *   shows screen views (`ScreenViewPlan`) back to back. Each screen appears for a sampled time and
 *   the user stays on it for a sampled dwell time.
 * - A visit may end with a crash during its last screen view.
 * - Plans start at time 0. `session()` then moves them to the requested `start` or `end`.
 *
 * Simulation (`simulateVisit`) turns each visit into events:
 * - the launch: iOS lifecycle events, the React Native root view controller appearing on iOS,
 *   and the opt-in manual `app.launch` span
 * - each screen view: the iOS view span, the opt-in manual screen span, the screen's requests,
 *   taps and the requests they fire, and error logs
 * - the crash: EDOT Android writes it right away, EDOT iOS on the next launch. When the session
 *   ends with an iOS crash, the user relaunches the app within the session to report it. Spans
 *   that hadn't been exported yet are lost: the screen span and requests still running at the
 *   crash, and what ended since the last export, up to 1 second (Android spans) or 5 seconds
 *   (iOS spans and logs) before the crash.
 *
 * With `proposedSignals`, the session also writes `session.start` and `session.end`, an app start
 * per launch, a screen load span per screen view that parents the screen's requests, screen taps,
 * freezes, handled errors, and backend spans. It stamps the screen's name on what it writes, and
 * both platforms report a crash on the next launch, with the crash time.
 *
 * With `appStartEvents` alone, it writes the app starts only. They draw nothing from `random`, so
 * the rest of the session stays the same.
 *
 * Planning and simulation draw from the same `random` source, so a seed reproduces a session.
 */

interface SessionContext {
  client: EdotReactNativeClient;
  app: EdotReactNativeAppModel;
  health: MobileHealthProfile;
  manualSpans: ManualSpanOptions;
  proposedSignals: boolean;
  appStartEvents: boolean;
  featureFlags: readonly FeatureFlagEvaluation[];
  jankRandom?: () => number;
  random: () => number;
}

interface TraceContext {
  traceId: string;
  spanId: string;
}

interface ScreenViewPlan {
  screen: EdotReactNativeScreen;
  start: number;
  /** When the screen has appeared and the user can interact with it. */
  appeared: number;
  end: number;
}

interface VisitPlan {
  start: number;
  cold: boolean;
  /** When the first screen starts to appear. */
  launched: number;
  screenViews: ScreenViewPlan[];
  end: number;
  /** When the app crashes, at the end of the visit. */
  crashedAt?: number;
}

const iosViewTitle = ({ iosTitle, name }: EdotReactNativeScreen, native: boolean) =>
  iosTitle ?? (native ? name : 'RNSScreen');

/** Marks what happens while a screen is shown with its name. Backend spans are not the app's. */
const stampScreen = (events: EdotReactNativeEvent[], screenName: string): void => {
  events.forEach(({ fields }) => {
    if ('kind' in fields && fields.kind === MOBILE_SPAN_KIND.SERVER) {
      return;
    }
    fields.attributes = { ...fields.attributes, [ATTR_SCREEN_NAME]: screenName };
  });
};

const shiftVisit = (visit: VisitPlan, offset: number): VisitPlan => ({
  ...visit,
  start: visit.start + offset,
  launched: visit.launched + offset,
  end: visit.end + offset,
  screenViews: visit.screenViews.map((view) => ({
    ...view,
    start: view.start + offset,
    appeared: view.appeared + offset,
    end: view.end + offset,
  })),
  ...(visit.crashedAt !== undefined ? { crashedAt: visit.crashedAt + offset } : {}),
});

// Screen views are spread over the visits, at least one each. Cold launches open on the app's
// first screen, warm ones on any screen.
const planVisits = (
  { app, health, client, random }: SessionContext,
  { screenViews, visits, dwell }: { screenViews: number; visits: number; dwell: Distribution }
): VisitPlan[] => {
  const plans: VisitPlan[] = [];
  const visitCount = Math.max(1, Math.min(visits, screenViews));
  let time = 0;

  for (let visitIndex = 0; visitIndex < visitCount; visitIndex++) {
    // The first launch is cold, and so is the one after a crash
    const cold = visitIndex === 0 || plans[plans.length - 1].crashedAt !== undefined;
    const launchDuration =
      sample(health.coldLaunch, random) * client.slowdown * (cold ? 1 : WARM_LAUNCH_FACTOR);
    const start = time;
    const launched = Math.round(start + launchDuration);
    const viewsInVisit =
      Math.floor(screenViews / visitCount) + (visitIndex < screenViews % visitCount ? 1 : 0);

    let viewStart = launched;
    const views: ScreenViewPlan[] = [];
    for (let i = 0; i < viewsInVisit; i++) {
      const screen = cold && i === 0 ? app.screens[0] : pick(random, app.screens);
      const appeared = Math.round(
        viewStart + Math.max(sample(health.viewAppear, random) * client.slowdown, 1)
      );
      const end = appeared + Math.max(Math.round(sample(dwell, random)), MIN_DWELL_MS);
      views.push({ screen, start: viewStart, appeared, end });
      viewStart = end + 1;
    }

    const crashes = random() < health.crashRate;
    const lastView = views[views.length - 1];
    if (crashes) {
      // The app crashes while the user is on the last screen, which ends the visit
      lastView.end = Math.max(
        Math.round(between(random, lastView.appeared, lastView.end)),
        lastView.appeared + 1
      );
    }
    const end = lastView.end;
    const gap = between(random, 0.05, 0.95) * SESSION_IDLE_TIMEOUT_MS;

    const plan: VisitPlan = {
      start,
      cold,
      launched,
      screenViews: views,
      end,
      ...(crashes ? { crashedAt: end } : {}),
    };
    if (
      client.platform === MOBILE_PLATFORM.ANDROID &&
      plans.length > 0 &&
      plan.end - plans[0].start > ANDROID_MAX_SESSION_MS
    ) {
      break;
    }
    plans.push(plan);
    time = end + Math.round(gap);
  }

  return plans;
};

const newTraceContext = (random: () => number) => ({
  traceId: randomHex(random, 32),
  spanId: randomHex(random, 16),
});

/** A request and what follows from it: its span, its exception event and the app's error log. */
const sendRequest = (
  { client, health, proposedSignals, random }: SessionContext,
  request: EdotReactNativeRequest,
  requestedTime: number,
  latestEnd: number,
  parent?: TraceContext
): EdotReactNativeEvent[] => {
  // The request, and with it its 1ms minimum duration, must end by latestEnd: the end of the visit,
  // or never on a visit that crashes, whose requests may even start after the crash
  const time = Math.min(requestedTime, latestEnd - 1);
  const {
    method,
    url,
    latencyFactor = 1,
    bodySizeBytes,
    errorLog,
    backend,
    outages = [],
  } = request;
  const outage = outages.find(({ start, end }) => time >= start && time < end);
  const failureRate = outage?.failureRate ?? request.failureRate ?? health.httpFailureRate;
  const failureStatusCodes = outage?.failureStatusCodes ?? request.failureStatusCodes ?? [];
  const duration = Math.max(
    Math.min(sample(health.httpLatency, random) * latencyFactor, latestEnd - time),
    1
  );
  const isNetworkError = random() < health.networkErrorRate;
  const statusCode = isNetworkError
    ? undefined
    : random() < failureRate
      ? pick(random, failureStatusCodes.length ? failureStatusCodes : DEFAULT_FAILURE_STATUS_CODES)
      : method === 'POST'
        ? 201
        : 200;
  const transportError = isNetworkError
    ? pick(random, TRANSPORT_ERRORS[client.platform])
    : undefined;
  const hasBody = method === 'POST' || method === 'PUT';
  const requestBodySize =
    bodySizeBytes ?? (hasBody ? Math.round(between(random, 120, 2_000)) : undefined);
  const responseBodySize = Math.round(between(random, 200, 20_000));
  const drawnIds = newTraceContext(random);
  const ids = parent ? { traceId: parent.traceId, spanId: drawnIds.spanId } : drawnIds;
  const endTime = Math.floor(time + duration);

  const events: EdotReactNativeEvent[] = [
    client
      .httpRequest({
        method,
        url,
        statusCode,
        errorType: transportError?.type,
        requestBodySize,
        responseBodySize,
        ...ids,
        parentSpanId: parent?.spanId,
      })
      .timestamp(time)
      .duration(duration),
  ];
  // A request that got no response never reached the backend
  if (proposedSignals && backend && statusCode !== undefined) {
    const serverDuration = duration * between(random, 0.5, 0.9);
    const networkTime = (duration - serverDuration) / 2;
    events.push(
      client
        .backendSpan({
          service: backend,
          method,
          url,
          statusCode,
          traceId: ids.traceId,
          parentSpanId: ids.spanId,
          spanId: randomHex(random, 16),
        })
        .timestamp(Math.floor(time + networkTime))
        .duration(serverDuration)
    );
  }
  const exceptionEvent = client.httpExceptionEvent({
    ...ids,
    statusCode,
    errorType: transportError?.type,
    errorMessage: transportError?.message,
  });
  if (exceptionEvent) {
    events.push(exceptionEvent.timestamp(endTime));
  }

  const failed = statusCode === undefined || statusCode >= 400;
  if (failed && errorLog) {
    const reason = statusCode === undefined ? transportError?.message : `HTTP ${statusCode}`;
    events.push(
      client.errorLog(`${errorLog}: ${reason}`).timestamp(Math.min(endTime + 1, latestEnd))
    );
  }
  return events;
};

/** Where the app caught the exception it reports. */
const handledStacktraceOf = (
  platform: MobilePlatform,
  { type, message }: EdotReactNativeCrashTemplate
): string =>
  platform === MOBILE_PLATFORM.ANDROID
    ? [
        `${type}: ${message}`,
        '\tat com.example.app.data.Repository.load(Repository.kt:57)',
        '\tat com.example.app.ui.MainViewModel$refresh$1.invokeSuspend(MainViewModel.kt:31)',
      ].join('\n')
    : [
        `${type}: ${message}`,
        '0   App                         0x0000000100e4c2a8 Repository.load() + 212',
        '1   App                         0x0000000100e4b9f0 MainViewModel.refresh() + 96',
      ].join('\n');

const androidStacktraceOf = (
  { type, message }: EdotReactNativeCrashTemplate,
  native: boolean
): string =>
  [
    `${type}: ${message}`,
    native
      ? '\tat com.example.app.ui.MainActivity.onResume(MainActivity.kt:88)'
      : '\tat com.facebook.react.modules.core.ExceptionsManagerModule.reportException(ExceptionsManagerModule.java:65)',
    native
      ? '\tat android.app.Instrumentation.callActivityOnResume(Instrumentation.java:1456)'
      : '\tat com.facebook.jni.NativeRunnable.run(Native Method)',
    '\tat android.os.Handler.handleCallback(Handler.java:958)',
    '\tat android.os.Looper.loop(Looper.java:294)',
  ].join('\n');

interface CrashReport {
  type: string;
  message: string;
  stacktrace: string;
}

interface PendingCrash {
  crashedAt: number;
  crash: CrashReport;
  /** The screen the app crashed on. */
  screenName: string;
}

/** The crash a visit ends with, described as the platform's crash reporter does. */
const describeCrash = ({ client, app, random }: SessionContext, crashedAt: number): CrashReport => {
  const { native } = client;
  const templates = [
    ...(app.crashes?.[client.platform] ?? []),
    ...COMMON_CRASHES[client.platform],
  ].filter(({ type }) => !native || type !== JAVASCRIPT_EXCEPTION);
  const template = pickWeighted(random, templates, ({ weight = 1 }) => weight);
  if (client.platform === MOBILE_PLATFORM.ANDROID) {
    return { ...template, stacktrace: androidStacktraceOf(template, native) };
  }
  const { address, excerpt } = client.crashReport({
    signal: template.type,
    code: template.message,
    crashedAt,
    random,
  });
  // EDOT iOS writes the signal code and its address in decimal
  return {
    type: template.type,
    message: `${template.message} at ${address}`,
    stacktrace: excerpt,
  };
};

/**
 * What the SDK has exported of a visit when the app crashes. Spans that were still running, and
 * spans and logs that had ended since the last export of their batch processor, are lost. Span
 * events go through the span processor with their span, and only become logs in the exporter, so
 * they are kept or lost with it. A span can be exported while its parent is lost, like a request
 * that ended before its screen load did, so its `parent_span_id` points to a span that was never
 * sent, as with the SDKs. A backend exports its spans on its own, so those that had ended are kept
 * whether or not the request they answer was exported. Nothing happens after the crash.
 */
const exportedBeforeCrash = (
  { client, random }: SessionContext,
  events: EdotReactNativeEvent[],
  crashedAt: number
): EdotReactNativeEvent[] => {
  const delays = EXPORT_DELAY_MS[client.platform];
  // The processors last exported at some point of their interval before the crash
  const spansExportedUntil = crashedAt - random() * delays.spans;
  const logsExportedUntil = crashedAt - random() * delays.logs;
  const exportedSpanIds = new Set(
    events.flatMap(({ fields }) => {
      // Backend spans don't go through the app's processors
      if (!('kind' in fields) || fields.kind === MOBILE_SPAN_KIND.SERVER) {
        return [];
      }
      const { '@timestamp': time = 0, duration = 0, span_id: spanId } = fields;
      return time + duration / 1_000_000 < spansExportedUntil ? [spanId] : [];
    })
  );
  return events.filter(({ fields }) => {
    if ('kind' in fields) {
      if (fields.kind === MOBILE_SPAN_KIND.SERVER) {
        const { '@timestamp': time = 0, duration = 0 } = fields;
        return time + duration / 1_000_000 <= crashedAt;
      }
      return exportedSpanIds.has(fields.span_id);
    }
    const { '@timestamp': time = 0, span_id: spanId } = fields;
    if (spanId !== undefined) {
      return exportedSpanIds.has(spanId);
    }
    return delays.logs > 0 ? time < logsExportedUntil : time <= crashedAt;
  });
};

const FRAMES_PER_SECOND = 60;
const BASE_SLOW_FRAME_RATE = 0.03;
const BASE_FROZEN_FRAME_RATE = 0.002;

/**
 * Frames of a screen view: slow and frozen don't overlap, and the jankier the device the more.
 * Drawn from the view's own seed, not the session's `random`, as only some views report frames:
 * the session's other draws stay the same whether a device reports them or not.
 */
const sampleFrames = (
  { client }: SessionContext,
  { screen, start, appeared, end }: ScreenViewPlan
): { frames: number; slow: number; frozen: number } => {
  const random = createSeededRandom(`${client.sessionId}:${screen.name}:${start}:frames`);
  const dwellMs = end - appeared;
  const frames = Math.max(Math.round((dwellMs / 1000) * FRAMES_PER_SECOND * (0.5 + random())), 2);
  const jank = client.slowdown * client.jankFactor;
  const slowRate = Math.min(BASE_SLOW_FRAME_RATE * jank * (0.5 + random()), 0.5);
  const frozenRate = Math.min(BASE_FROZEN_FRAME_RATE * jank * (0.5 + random()), 0.1);
  const frozen = Math.round(frames * frozenRate);
  const slow = Math.min(Math.round(frames * slowRate), frames - frozen);
  return { frames, slow, frozen };
};

/**
 * Everything that happens on one screen view. Requests keep running when the user moves on to
 * another screen, until `latestRequestEnd`.
 */
const viewScreen = (
  ctx: SessionContext,
  view: ScreenViewPlan,
  latestRequestEnd: number,
  crashedAt?: number
): EdotReactNativeEvent[] => {
  const { client, app, health, manualSpans, proposedSignals, random } = ctx;
  const { screen, start, appeared, end } = view;
  // Freezes and handled errors happen while the app is in the foreground, which it leaves at `end`
  const lastForegroundTime = end - 1;
  const events: EdotReactNativeEvent[] = [];

  // Drawn on both platforms, so that the platform doesn't change the rest of the draws
  const viewContext = newTraceContext(random);
  if (client.platform === MOBILE_PLATFORM.IOS) {
    events.push(
      client
        .viewAppearing({ title: iosViewTitle(screen, client.native), ...viewContext })
        .timestamp(start)
        .duration(Math.max(appeared - start, 1))
    );
  }
  // Drawn even without manual spans, so that the option doesn't change the rest of the session.
  // A screen span only ends when the user leaves the screen, so a crash loses it.
  const screenSpanContext = newTraceContext(random);
  if (manualSpans.screens && crashedAt === undefined) {
    events.push(
      client
        .manualSpan({ name: screen.name, ...screenSpanContext })
        .timestamp(start)
        .duration(end - start)
    );
  }

  // Proposed signals: the screen load span parents the requests the screen makes when shown
  const screenLoadContext = proposedSignals ? newTraceContext(random) : undefined;
  if (screenLoadContext) {
    events.push(
      client
        .screenLoad({ screenName: screen.name, ...screenLoadContext })
        .timestamp(start)
        .duration(Math.max(appeared - start, 1))
    );
  }

  (screen.requests ?? []).forEach((request) => {
    // Without proposed signals, the SDKs never make an HTTP span a child of a view or JS span:
    // requests are their own traces
    const time = Math.round(between(random, start, Math.max(appeared, start + 1)));
    events.push(...sendRequest(ctx, request, time, latestRequestEnd, screenLoadContext));
  });

  const widgets = screen.widgets ?? [];
  const taps = widgets.length ? Math.floor(random() * (MAX_TAPS_PER_SCREEN + 1)) : 0;
  for (let i = 0; i < taps; i++) {
    const widget = pick(random, widgets);
    const time = Math.round(between(random, appeared, end - 1));
    events.push(client.widgetClick({ id: widget.id, name: widget.name }).timestamp(time));
    if (widget.request) {
      events.push(...sendRequest(ctx, widget.request, time + 5, latestRequestEnd));
    }
  }

  if (random() < health.errorLogRate) {
    const messages = [...(app.errorLogs ?? []), ...COMMON_ERROR_LOGS];
    const time = Math.round(between(random, appeared, end));
    events.push(client.errorLog(pick(random, messages)).timestamp(time));
  }

  if (proposedSignals) {
    // Taps on the screen itself, next to the taps on its widgets
    const screenTaps = Math.floor(random() * (MAX_TAPS_PER_SCREEN + 1));
    for (let i = 0; i < screenTaps; i++) {
      const time = Math.round(between(random, appeared, end - 1));
      events.push(client.screenClick().timestamp(time));
    }

    const freezeRate =
      (client.platform === MOBILE_PLATFORM.ANDROID ? health.anrRate : health.hangRate) ?? 0;
    if (random() < freezeRate * client.freezeFactor * (screen.freezeFactor ?? 1)) {
      const time = Math.round(between(random, appeared, lastForegroundTime));
      events.push(client.freeze(describeFreeze(ctx, screen.name)).timestamp(time));
    }

    // A view cut by a crash never reports its frames
    if (client.reportsFrames && crashedAt === undefined) {
      const { frames, slow, frozen } = sampleFrames(ctx, view);
      events.push(
        client.screenRendering({ screenName: screen.name, frames, slow, frozen }).timestamp(end - 1)
      );
    }

    if (random() < (health.handledErrorRate ?? 0)) {
      const template = pick(random, [
        ...(app.handledErrors?.[client.platform] ?? []),
        ...COMMON_HANDLED_ERRORS[client.platform],
      ]);
      const time = Math.round(between(random, appeared, lastForegroundTime));
      events.push(
        client
          .handledError({ ...template, stacktrace: handledStacktraceOf(client.platform, template) })
          .timestamp(time)
      );
    }
    events.push(...dropFrames(ctx, screen, appeared, lastForegroundTime));
    stampScreen(events, screen.name);
  }

  return events;
};

/**
 * The `app.jank` events of a screen view on EDOT Android: one per period of the slow-rendering
 * instrumentation in which frames went over a threshold. Slower devices and screens that render a
 * lot drop more frames, and frozen frames are rare.
 */
const dropFrames = (
  { client, jankRandom }: SessionContext,
  screen: EdotReactNativeScreen,
  from: number,
  to: number
): EdotReactNativeEvent[] => {
  if (!jankRandom || client.platform !== MOBILE_PLATFORM.ANDROID || to <= from) {
    return [];
  }
  const factor = client.slowdown ** 2 * (screen.jankFactor ?? 1);
  const thresholds: Array<{ threshold: number; rate: number; maxFrames: number }> = [
    { threshold: SLOW_FRAME_THRESHOLD_SECONDS, rate: SLOW_FRAMES_RATE, maxFrames: 30 },
    { threshold: FROZEN_FRAME_THRESHOLD_SECONDS, rate: FROZEN_FRAMES_RATE, maxFrames: 2 },
  ];
  return thresholds.flatMap(({ threshold, rate, maxFrames }) => {
    // Every draw is made, so that the device and the screen don't change the later ones
    const [hitDraw, periodsDraw] = [jankRandom(), jankRandom()];
    const periods = 1 + Math.floor(periodsDraw * MAX_JANK_PERIODS);
    const draws = Array.from({ length: MAX_JANK_PERIODS }, () => [jankRandom(), jankRandom()]);
    if (hitDraw >= Math.min(rate * factor, 0.9)) {
      return [];
    }
    return draws.slice(0, periods).map(([timeDraw, framesDraw]) =>
      client
        .jank({
          frameCount: 1 + Math.floor(framesDraw ** 2 * maxFrames * Math.min(factor, 4)),
          periodSeconds: JANK_PERIOD_SECONDS,
          thresholdSeconds: threshold,
        })
        .timestamp(Math.round(from + timeDraw * (to - from)))
    );
  });
};

/** EDOT iOS reports a crash on the next launch, and EDOT Android does with proposed signals. */
const reportsCrashOnRelaunch = ({ client, proposedSignals }: SessionContext): boolean =>
  client.platform === MOBILE_PLATFORM.IOS || proposedSignals;

/** Everything that happens during one visit, with the crash of the previous visit if any. */
const simulateVisit = (
  ctx: SessionContext,
  visit: VisitPlan,
  pendingCrash?: PendingCrash
): { events: EdotReactNativeEvent[]; crash?: PendingCrash } => {
  const { client, manualSpans, proposedSignals, appStartEvents, random } = ctx;
  const { start, cold, launched, screenViews, end, crashedAt } = visit;
  const events: EdotReactNativeEvent[] = [];

  if (pendingCrash) {
    // The previous launch's crash is reported once the app has started again
    const crashLog = client.crash(pendingCrash.crash);
    if (proposedSignals) {
      crashLog.timestamp(pendingCrash.crashedAt).observedAt(start + 1);
      stampScreen([crashLog], pendingCrash.screenName);
    } else {
      crashLog.timestamp(start + 1).observedAt(pendingCrash.crashedAt);
    }
    events.push(crashLog);
  }

  if (appStartEvents) {
    events.push(
      client
        .appStart({
          type: cold ? START_TYPE_COLD : START_TYPE_WARM,
          durationMs: launched - start,
        })
        .timestamp(launched)
    );
  }
  // The app evaluates its flags once it has started, before it shows its first screen
  events.push(
    ...ctx.featureFlags.map((evaluation) =>
      client.featureFlagEvaluation(evaluation).timestamp(launched)
    )
  );

  if (client.platform === MOBILE_PLATFORM.IOS) {
    if (!cold) {
      events.push(client.lifecycle('foreground').timestamp(start));
    }
    events.push(client.lifecycle('active').timestamp(launched));
    if (cold && !client.native) {
      // The React Native root view controller appears once the app has launched
      events.push(
        client
          .viewAppearing({ title: 'UIViewController', ...newTraceContext(random) })
          .timestamp(Math.max(launched - 1, start))
          .duration(1)
      );
    }
  }
  // Drawn even without manual spans, so that the option doesn't change the rest of the session
  const launchSpanContext = newTraceContext(random);
  if (cold && manualSpans.launch) {
    events.push(
      client
        .manualSpan({ name: 'app.launch', ...launchSpanContext })
        .timestamp(start)
        .duration(Math.max(launched - start, 1))
    );
  }

  // Requests end by the time the user leaves the app. When it crashes, they run on past the crash,
  // so that `exportedBeforeCrash` drops them instead of cutting them short.
  const latestRequestEnd = crashedAt === undefined ? end : Number.POSITIVE_INFINITY;
  const lastView = screenViews.length - 1;
  events.push(
    ...screenViews.flatMap((view, i) =>
      viewScreen(ctx, view, latestRequestEnd, i === lastView ? crashedAt : undefined)
    )
  );

  if (crashedAt !== undefined) {
    const crash = describeCrash(ctx, crashedAt);
    const exported = exportedBeforeCrash(ctx, events, crashedAt);
    if (reportsCrashOnRelaunch(ctx)) {
      const { screen } = screenViews[lastView];
      return { events: exported, crash: { crashedAt, crash, screenName: screen.name } };
    }
    exported.push(client.crash(crash).timestamp(crashedAt));
    return { events: exported };
  }

  if (client.platform === MOBILE_PLATFORM.IOS) {
    // The user leaves the app at the end of the visit, which the session doesn't outlast
    const inactive = client.lifecycle('inactive').timestamp(end - 1);
    if (proposedSignals) {
      // The app is still on the last screen when it becomes inactive
      stampScreen([inactive], screenViews[lastView].screen.name);
    }
    events.push(inactive, client.lifecycle('background').timestamp(end));
  }
  return { events };
};

/** Builds an EDOT React Native session as the client's platform SDK records it. */
export const session = (options: EdotReactNativeSessionOptions): EdotReactNativeEvent[] => {
  const {
    client,
    app,
    health,
    screenViews,
    visits = 1,
    dwell = DEFAULT_DWELL,
    manualSpans = {},
    proposedSignals = false,
    appStartEvents = false,
    previousSessionId,
    featureFlags = [],
    jankRandom,
    random = Math.random,
  } = options;
  if (app.screens.length === 0) {
    throw new Error('An app must have at least one screen to simulate a session');
  }
  const ctx: SessionContext = {
    client,
    app,
    health,
    manualSpans,
    proposedSignals,
    appStartEvents: appStartEvents || proposedSignals,
    featureFlags,
    jankRandom,
    random,
  };
  const plans = planVisits(ctx, { screenViews: Math.max(screenViews, 1), visits, dwell });

  // A crash at the end of the session is reported when the user relaunches the app
  const last = plans[plans.length - 1];
  if (reportsCrashOnRelaunch(ctx) && last.crashedAt !== undefined) {
    const relaunchAt = last.end + Math.round(between(random, 0.05, 0.5) * SESSION_IDLE_TIMEOUT_MS);
    // The relaunch only reports the crash, so it doesn't crash again
    const relaunchCtx = { ...ctx, health: { ...health, crashRate: 0 } };
    const [relaunch] = planVisits(relaunchCtx, { screenViews: 1, visits: 1, dwell });
    plans.push(shiftVisit(relaunch, relaunchAt));
  }

  const duration = plans[plans.length - 1].end - plans[0].start;
  const start = options.start !== undefined ? options.start : options.end - duration;

  let pendingCrash: PendingCrash | undefined;
  const shifted = plans.map((plan) => shiftVisit(plan, start));
  const events = shifted.flatMap((plan) => {
    const { events: visitEvents, crash } = simulateVisit(ctx, plan, pendingCrash);
    pendingCrash = crash;
    return visitEvents;
  });
  if (!proposedSignals) {
    return events;
  }
  return [
    client.sessionStart({ previousSessionId }).timestamp(shifted[0].start),
    ...events,
    client.sessionEnd().timestamp(shifted[shifted.length - 1].end),
  ];
};

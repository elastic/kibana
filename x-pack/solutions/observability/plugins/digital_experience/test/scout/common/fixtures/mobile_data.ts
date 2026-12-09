/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, KbnClient } from '@kbn/scout-oblt';
import { CRASH_FINGERPRINT_CASES } from '../../../../common/mobile/crash_fingerprint.test_helpers';
import {
  MOBILE_CRASH_GROUPS_INDEX_PATTERN,
  MOBILE_SESSIONS_INDEX_PATTERN,
  MOBILE_SESSIONS_TASK_ID,
  type SessionsStatusResponse,
} from '../../../../common/sessions';
import { deleteSessionsData } from './sessions_data';

const LOGS_INDEX = 'logs-generic.otel-default';
const TRACES_INDEX = 'traces-generic.otel-default';

/** Inside `TIME_RANGE`. */
export const TIMESTAMP = '2021-01-18T12:30:00.000Z';
/** Inside `TIME_RANGE`, before and after `TIMESTAMP`, for releases that show up apart. */
export const EARLIER_TIMESTAMP = '2021-01-18T12:10:00.000Z';
export const LATER_TIMESTAMP = '2021-01-18T12:45:00.000Z';

/**
 * The edges of `TIME_RANGE` (12:00 to 13:00) and of the hour before it, the previous period. Both
 * periods include their start and exclude their end.
 */
export const BOUNDARY_TIMESTAMPS = {
  previousStart: '2021-01-18T11:00:00.000Z',
  previousLast: '2021-01-18T11:59:59.999Z',
  start: '2021-01-18T12:00:00.000Z',
  end: '2021-01-18T13:00:00.000Z',
} as const;

/**
 * Mobile applications as EDOT Android and iOS send them, in miniature: the Elastic distribution
 * (`telemetry.distro.name: elastic`) on a mobile `os.name`, with the upstream `telemetry.sdk.*`.
 * A React Native app on Android, iOS and iPadOS, an Android app, an Android app on an SDK that
 * still sends `telemetry.sdk.name: android` without the distribution, an Android app with sessions
 * on the edges of the periods, an Android app without numeric releases, one whose releases all
 * showed up at once, an iOS app on two-part releases, an Android app with enough sessions in one
 * minute for the release health's error rates, an Android app whose releases beyond the top five
 * have enough sessions together for theirs, a React Native app with ANRs and hangs, and two
 * services that must never show up as mobile: a backend Java service, and EDOT Browser on an
 * iPhone, which is the Elastic distribution on `os.name: iOS` too.
 */
export const MOBILE_APPS = {
  reactNative: 'scout-shop-mobile',
  android: 'scout-trailmap-android',
  legacyAndroid: 'scout-legacy-android',
  boundaryAndroid: 'scout-boundary-android',
  nightlyAndroid: 'scout-nightly-android',
  tiedAndroid: 'scout-tied-android',
  shortVersionIos: 'scout-short-version-ios',
  busyAndroid: 'scout-busy-android',
  tailAndroid: 'scout-tail-android',
  freezesMobile: 'scout-freezes-mobile',
  backendJava: 'scout-backend-java',
  browserOnIphone: 'scout-browser-on-iphone',
} as const;

interface MobileDocument {
  serviceName: string;
  distroName?: string;
  /** The upstream `opentelemetry` unless set. */
  sdkName?: string;
  sdkLanguage: string;
  osName?: string;
  version: string;
  /** Android `versionCode` and iOS `CFBundleVersion`, apart from the release as the SDKs send it. */
  buildId?: string;
  installationId?: string;
  sessionId: string;
  crash?: boolean;
  exception?: boolean;
  /** The resource `deployment.environment.name`; none unless set. */
  environment?: string;
  /** An `elastic.app.start` event, with its type and duration unless left out. */
  appStart?: { type?: string; durationMs?: number };
  /** A freeze, an ERROR log with its exception and `elastic.error.kind`, and no event name. */
  freeze?: 'anr' | 'hang';
  /** Of an ANR, `elastic.error.user_perceived`; none unless set. */
  userPerceived?: boolean;
  /** Of a freeze, `elastic.error.duration`, `.threshold` and `.fatal`; none unless set. */
  freezeDurationMs?: number;
  freezeThresholdMs?: number;
  freezeFatal?: boolean;
  /** The resource `device.model.identifier`; none unless set. */
  deviceModel?: string;
  /** A span in the traces index; a log event otherwise. */
  isSpan?: boolean;
  /** `TIMESTAMP` unless set. */
  timestamp?: string;
}

const EDOT_MOBILE = { distroName: 'elastic', version: '1.0.0' };

/** The sessions, crashes and release of `MOBILE_APPS.busyAndroid`. */
export const BUSY_SESSIONS = 120;
export const BUSY_CRASHED_SESSIONS = 3;
export const BUSY_CRASH_RATE = BUSY_CRASHED_SESSIONS / BUSY_SESSIONS;
export const BUSY_RELEASE = '4.0.0';

/**
 * The releases of `MOBILE_APPS.tailAndroid`: five named ones with more sessions each than any of
 * those left for "Other", which are each below the release health's floors and together above
 * them.
 */
export const TAIL_NAMED_RELEASES = ['2.1.0', '2.2.0', '2.3.0', '2.4.0', '2.5.0'] as const;
export const TAIL_NAMED_RELEASE_SESSIONS = 18;
/**
 * Sizes apart, so only the rate of all their sessions together is `TAIL_CRASHED_SESSIONS` over
 * `TAIL_OTHER_SESSIONS`, not an average of each release's rate.
 */
const TAIL_OTHER_RELEASES = [
  { version: '1.1.0', sessions: 2 },
  { version: '1.2.0', sessions: 5 },
  { version: '1.3.0', sessions: 9 },
  ...['1.4.0', '1.5.0', '1.6.0', '1.7.0', '1.8.0'].map((version) => ({ version, sessions: 17 })),
];
export const TAIL_OTHER_SESSIONS = TAIL_OTHER_RELEASES.reduce(
  (total, { sessions }) => total + sessions,
  0
);
/** Sessions of the "Other" releases with a crash, one each in the three smallest. */
export const TAIL_CRASHED_SESSIONS = 3;

const TAIL_SESSIONS = [
  ...TAIL_NAMED_RELEASES.map((version) => ({ version, sessions: TAIL_NAMED_RELEASE_SESSIONS })),
  ...TAIL_OTHER_RELEASES,
].flatMap(({ version, sessions }) =>
  Array.from({ length: sessions }, (_, index) => ({
    version,
    sessionId: `tail-${version}-${index}`,
  }))
);

/** The environment of the busy app's warm starts; its other documents have none. */
export const BUSY_WARM_START_ENVIRONMENT = 'production';

/**
 * The app starts of `MOBILE_APPS.busyAndroid`, in sessions it already has: cold starts that
 * average 2 s, warm starts that average 400 ms (in `BUSY_WARM_START_ENVIRONMENT`), a cold start
 * from a background launch above the 60 s guard, and a `hot` one, which neither average counts.
 * Whole numbers, so the averages are exact whether the shared logs stream maps the duration as a
 * `long` or a float.
 */
const BUSY_APP_STARTS: Array<{ type: string; durationMs: number; environment?: string }> = [
  { type: 'cold', durationMs: 1000 },
  { type: 'cold', durationMs: 2000 },
  { type: 'cold', durationMs: 3000 },
  { type: 'warm', durationMs: 300, environment: BUSY_WARM_START_ENVIRONMENT },
  { type: 'warm', durationMs: 500, environment: BUSY_WARM_START_ENVIRONMENT },
  { type: 'cold', durationMs: 120_000 },
  { type: 'hot', durationMs: 50 },
];

/** The averages and counts the routes answer for `BUSY_APP_STARTS`. */
export const BUSY_COLD_START = { avg: 2000, count: 3 };
export const BUSY_WARM_START = { avg: 400, count: 2 };

/**
 * The cold starts of `MOBILE_APPS.boundaryAndroid`, in the sessions it already has on the edges of
 * the periods: at the time range's start, one on each of the guard's inclusive limits, which
 * count, a negative one and one without a duration, which don't; one at the previous period's
 * start, and one at the time range's end, which neither period includes.
 */
const BOUNDARY_APP_STARTS: Array<{
  edge: keyof typeof BOUNDARY_TIMESTAMPS;
  durationMs?: number;
}> = [
  { edge: 'start', durationMs: 0 },
  { edge: 'start', durationMs: 60_000 },
  { edge: 'start', durationMs: -1 },
  { edge: 'start' },
  { edge: 'previousStart', durationMs: 1500 },
  { edge: 'end', durationMs: 5000 },
];

/** The cold start averages and counts the routes answer for `BOUNDARY_APP_STARTS`. */
export const BOUNDARY_COLD_START = { avg: 30_000, count: 2 };
export const BOUNDARY_PREVIOUS_COLD_START = { avg: 1500, count: 1 };

/** The second ANR of `MOBILE_APPS.freezesMobile`, in the same bucket as `TIMESTAMP`. */
export const SECOND_ANR_TIMESTAMP = '2021-01-18T12:30:20.000Z';

/** The release and environment of the freezes of `MOBILE_APPS.freezesMobile` at `LATER_TIMESTAMP`. */
export const FREEZE_LATER_RELEASE = '1.1.0';
export const FREEZE_ENVIRONMENT = 'staging';
/** The ANR at `LATER_TIMESTAMP`, the latest freeze of its group, which killed the app. */
export const LATEST_ANR = { sessionId: 'freeze-a-3', durationMs: 7500, thresholdMs: 5000 };

/**
 * The freezes of `MOBILE_APPS.freezesMobile`: an ANR on Android and a hang on iOS at `TIMESTAMP`,
 * a second ANR 20 seconds later in the same bucket, in the background, and `LATEST_ANR`, which the
 * user saw, at `LATER_TIMESTAMP` on `FREEZE_LATER_RELEASE` in `FREEZE_ENVIRONMENT`. The first ANR
 * doesn't say whether the user saw it; the hang lasted 1.5 s past a 250 ms threshold. A handled
 * exception of the same app is no freeze.
 */
const FREEZES: Array<{
  freeze: 'anr' | 'hang';
  sessionId: string;
  timestamp?: string;
  version?: string;
  environment?: string;
  userPerceived?: boolean;
  freezeDurationMs?: number;
  freezeThresholdMs?: number;
  freezeFatal?: boolean;
}> = [
  { freeze: 'anr', sessionId: 'freeze-a-1' },
  {
    freeze: 'anr',
    sessionId: 'freeze-a-2',
    timestamp: SECOND_ANR_TIMESTAMP,
    userPerceived: false,
  },
  { freeze: 'hang', sessionId: 'FREEZE-I-1', freezeDurationMs: 1500, freezeThresholdMs: 250 },
  {
    freeze: 'anr',
    sessionId: LATEST_ANR.sessionId,
    timestamp: LATER_TIMESTAMP,
    version: FREEZE_LATER_RELEASE,
    environment: FREEZE_ENVIRONMENT,
    userPerceived: true,
    freezeDurationMs: LATEST_ANR.durationMs,
    freezeThresholdMs: LATEST_ANR.thresholdMs,
    freezeFatal: true,
  },
];

/** The device model of the ANRs of `MOBILE_APPS.freezesMobile`. */
export const FREEZE_DEVICE_MODEL = 'SM-A145F';

/** The freezes the routes answer for `FREEZES`, in all and in the bucket of each timestamp. */
export const FREEZE_TOTALS = { anr: 3, hang: 1 };
export const FREEZES_AT_TIMESTAMP = { anr: 2, hang: 1 };
export const FREEZES_AT_LATER_TIMESTAMP = { anr: 1, hang: 0 };

const MOBILE_DOCUMENTS: MobileDocument[] = [
  // React Native, Android: `versionName` as the release, `versionCode` as the build.
  ...['rn-a-1', 'rn-a-2'].map((sessionId, index) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.reactNative,
    sdkLanguage: 'java',
    osName: 'Android',
    buildId: '10',
    installationId: 'installation-rn-android',
    sessionId,
    exception: index === 0,
  })),
  // A span of a session that has a log event too: still one session.
  {
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.reactNative,
    sdkLanguage: 'java',
    osName: 'Android',
    buildId: '10',
    installationId: 'installation-rn-android',
    sessionId: 'rn-a-2',
    isSpan: true,
  },
  // React Native on an iPhone and an iPad: the same release, the iOS platform both. The iPad
  // session only has a span.
  {
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.reactNative,
    sdkLanguage: 'swift',
    osName: 'iOS',
    buildId: '5',
    installationId: 'installation-rn-iphone',
    sessionId: 'RN-I-1',
  },
  {
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.reactNative,
    sdkLanguage: 'swift',
    osName: 'iPadOS',
    buildId: '5',
    installationId: 'installation-rn-ipad',
    sessionId: 'RN-I-2',
    isSpan: true,
  },
  // Most sessions still on 2.9.0, the newest release 2.10.0, which only a version sort puts last.
  // Later in the same session, versions that aren't releases: the `version` type would sort each
  // after 2.10.0, and each showed up after it. 2.10.0 shows up again then, in the same bucket as
  // 2.010.0, both left for "Other".
  ...[
    { version: '2.9.0', sessionId: 'android-1' },
    { version: '2.9.0', sessionId: 'android-2' },
    { version: '2.10.0', sessionId: 'android-3' },
    { version: '2.10.0', sessionId: 'android-3', timestamp: LATER_TIMESTAMP },
    ...['debug', '', 'v3.0.0', '3.0.0-beta', '3.0.0+45', '2.010.0'].map((version) => ({
      version,
      sessionId: 'android-3',
      timestamp: LATER_TIMESTAMP,
    })),
  ].map(({ sessionId, ...doc }) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.android,
    sdkLanguage: 'java',
    osName: 'Android',
    installationId: `installation-${sessionId}`,
    sessionId,
    ...doc,
  })),
  {
    serviceName: MOBILE_APPS.legacyAndroid,
    sdkName: 'android',
    sdkLanguage: 'java',
    version: '0.9.0',
    installationId: 'installation-legacy-android',
    sessionId: 'legacy-1',
  },
  // One session per edge: the previous period's start and last millisecond, the time range's start
  // and its end, which neither period includes.
  ...Object.entries(BOUNDARY_TIMESTAMPS).map(([edge, timestamp]) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.boundaryAndroid,
    sdkLanguage: 'java',
    osName: 'Android',
    installationId: 'installation-boundary',
    sessionId: `boundary-${edge}`,
    timestamp,
  })),
  ...BOUNDARY_APP_STARTS.map(({ edge, durationMs }) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.boundaryAndroid,
    sdkLanguage: 'java',
    osName: 'Android',
    installationId: 'installation-boundary',
    sessionId: `boundary-${edge}`,
    timestamp: BOUNDARY_TIMESTAMPS[edge],
    appStart: { type: 'cold', durationMs },
  })),
  // Only releases that aren't numeric: `build-b` first, then `build-a`, which text order puts first.
  ...[
    { version: 'build-b', timestamp: EARLIER_TIMESTAMP },
    { version: 'build-a', timestamp: TIMESTAMP },
  ].map(({ version, timestamp }) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.nightlyAndroid,
    sdkLanguage: 'java',
    osName: 'Android',
    version,
    installationId: 'installation-nightly',
    sessionId: 'nightly-1',
    timestamp,
  })),
  // iOS short versions have two parts: 1.10 first, then 1.9, which text order puts last too.
  // Releases that aren't numeric, all first seen at the same time: the highest as text, whatever
  // order they're indexed in.
  ...['build-x', 'build-z', 'build-y'].map((version) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.tiedAndroid,
    sdkLanguage: 'java',
    osName: 'Android',
    version,
    installationId: 'installation-tied',
    sessionId: 'tied-1',
  })),
  ...[
    { version: '1.10', timestamp: EARLIER_TIMESTAMP },
    { version: '1.9', timestamp: LATER_TIMESTAMP },
  ].map(({ version, timestamp }) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.shortVersionIos,
    sdkLanguage: 'swift',
    osName: 'iOS',
    version,
    installationId: 'installation-short-version',
    sessionId: 'SHORT-1',
    timestamp,
  })),
  // Above the release health's floors: 120 sessions in the range, all in the same minute so a
  // time bucket has them too, an exception in every tenth.
  ...Array.from({ length: BUSY_SESSIONS }, (_, index) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.busyAndroid,
    sdkLanguage: 'java',
    osName: 'Android',
    version: BUSY_RELEASE,
    installationId: `installation-busy-${index}`,
    sessionId: `busy-${index}`,
    exception: index % 10 === 0,
  })),
  ...BUSY_APP_STARTS.map(({ environment, ...appStart }, index) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.busyAndroid,
    sdkLanguage: 'java',
    osName: 'Android',
    version: BUSY_RELEASE,
    installationId: `installation-busy-${index + 1}`,
    sessionId: `busy-${index + 1}`,
    environment,
    appStart,
  })),
  ...FREEZES.map(({ freeze, version, ...doc }) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.freezesMobile,
    sdkLanguage: freeze === 'anr' ? 'java' : 'swift',
    osName: freeze === 'anr' ? 'Android' : 'iOS',
    version: version ?? EDOT_MOBILE.version,
    installationId: `installation-${doc.sessionId}`,
    freeze,
    ...(freeze === 'anr' ? { deviceModel: FREEZE_DEVICE_MODEL } : {}),
    ...doc,
  })),
  {
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.freezesMobile,
    sdkLanguage: 'java',
    osName: 'Android',
    installationId: 'installation-freeze-a-1',
    sessionId: 'freeze-a-1',
    exception: true,
  },
  // The hang's session again, in lowercase, still one session, and an iOS session without a hang.
  ...[
    { sessionId: 'freeze-i-1', installationId: 'installation-FREEZE-I-1' },
    { sessionId: 'FREEZE-I-2', installationId: 'installation-FREEZE-I-2' },
  ].map((doc) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.freezesMobile,
    sdkLanguage: 'swift',
    osName: 'iOS',
    ...doc,
  })),
  // A second event of a session without an exception: the error rate still counts it once.
  {
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.busyAndroid,
    sdkLanguage: 'java',
    osName: 'Android',
    version: BUSY_RELEASE,
    installationId: 'installation-busy-1',
    sessionId: 'busy-1',
  },
  // On-time crashes in three existing sessions, so the busy release and its bucket have a nonzero crash rate.
  ...Array.from({ length: BUSY_CRASHED_SESSIONS }, (_, index) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.busyAndroid,
    sdkLanguage: 'java',
    osName: 'Android',
    version: BUSY_RELEASE,
    installationId: `installation-busy-${index}`,
    sessionId: `busy-${index}`,
    crash: true,
  })),
  // More releases than the release health names, all in the same minute, and on-time crashes in
  // three sessions of the "Other" releases.
  ...TAIL_SESSIONS.map(({ version, sessionId }) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.tailAndroid,
    sdkLanguage: 'java',
    osName: 'Android',
    version,
    installationId: `installation-${sessionId}`,
    sessionId,
  })),
  ...TAIL_OTHER_RELEASES.slice(0, TAIL_CRASHED_SESSIONS).map(({ version }) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.tailAndroid,
    sdkLanguage: 'java',
    osName: 'Android',
    version,
    installationId: `installation-tail-${version}-0`,
    sessionId: `tail-${version}-0`,
    crash: true,
  })),
  {
    serviceName: MOBILE_APPS.backendJava,
    sdkLanguage: 'java',
    osName: 'Linux',
    version: '9.9.9',
    sessionId: 'backend-1',
  },
  {
    serviceName: MOBILE_APPS.browserOnIphone,
    distroName: 'elastic',
    sdkLanguage: 'webjs',
    osName: 'iOS',
    version: '3.0.0',
    sessionId: 'browser-1',
  },
];

const toSpanFields = (index: number) => {
  const id = index.toString(16);
  return {
    trace_id: id.padStart(32, '0'),
    span_id: id.padStart(16, '0'),
    kind: 'Internal',
    name: 'ActivityResumed',
    duration: 1000000,
  };
};

/** Events the EDOT mobile SDKs send: an app start, a crash, an exception, or an app lifecycle change. */
const eventNameOf = ({ appStart, crash, exception }: MobileDocument): string => {
  if (appStart) {
    return 'elastic.app.start';
  }
  if (crash) {
    return 'app.crash';
  }
  return exception ? 'exception' : 'device.app.lifecycle';
};

const FREEZE_EXCEPTION_TYPES = { anr: 'ApplicationNotResponding', hang: 'AppHang' } as const;

const logFieldsOf = (doc: MobileDocument) =>
  doc.freeze ? { severity_text: 'ERROR', severity_number: 17 } : { event_name: eventNameOf(doc) };

const documents = MOBILE_DOCUMENTS.map((doc, index) => ({
  id: `dx-mobile-${index}`,
  index: doc.isSpan ? TRACES_INDEX : LOGS_INDEX,
  document: {
    '@timestamp': doc.timestamp ?? TIMESTAMP,
    ...(doc.isSpan ? toSpanFields(index) : logFieldsOf(doc)),
    resource: {
      attributes: {
        'service.name': doc.serviceName,
        'service.version': doc.version,
        ...(doc.buildId ? { 'app.build_id': doc.buildId } : {}),
        ...(doc.distroName ? { 'telemetry.distro.name': doc.distroName } : {}),
        'telemetry.sdk.name': doc.sdkName ?? 'opentelemetry',
        'telemetry.sdk.language': doc.sdkLanguage,
        ...(doc.osName ? { 'os.name': doc.osName } : {}),
        ...(doc.installationId ? { 'app.installation.id': doc.installationId } : {}),
        ...(doc.environment ? { 'deployment.environment.name': doc.environment } : {}),
        ...(doc.deviceModel ? { 'device.model.identifier': doc.deviceModel } : {}),
      },
    },
    attributes: {
      'session.id': doc.sessionId,
      ...(doc.exception ? { 'exception.type': 'java.lang.IllegalStateException' } : {}),
      ...(doc.freeze
        ? {
            'exception.type': FREEZE_EXCEPTION_TYPES[doc.freeze],
            'elastic.error.kind': doc.freeze,
            ...(doc.userPerceived !== undefined
              ? { 'elastic.error.user_perceived': doc.userPerceived }
              : {}),
            ...(doc.freezeDurationMs !== undefined
              ? { 'elastic.error.duration': doc.freezeDurationMs }
              : {}),
            ...(doc.freezeThresholdMs !== undefined
              ? { 'elastic.error.threshold': doc.freezeThresholdMs }
              : {}),
            ...(doc.freezeFatal !== undefined ? { 'elastic.error.fatal': doc.freezeFatal } : {}),
          }
        : {}),
      ...(doc.appStart
        ? {
            ...(doc.appStart.type ? { 'start.type': doc.appStart.type } : {}),
            ...(doc.appStart.durationMs !== undefined
              ? { 'elastic.app.start.duration': doc.appStart.durationMs }
              : {}),
          }
        : {}),
    },
  },
}));

/** What the applications route should answer for each mobile application, all its platforms. */
export const EXPECTED_MOBILE_ROWS = [
  {
    serviceName: MOBILE_APPS.busyAndroid,
    platforms: ['android'],
    latestRelease: BUSY_RELEASE,
    sessions: { count: BUSY_SESSIONS },
    users: { count: BUSY_SESSIONS },
    crashFreeSessions: { value: 1 - BUSY_CRASH_RATE, previous: null, delta: null },
    errorRate: 0.1,
  },
  {
    // One application on Android, iOS and iPadOS, which counts as iOS.
    serviceName: MOBILE_APPS.reactNative,
    platforms: ['android', 'ios'],
    latestRelease: '1.0.0',
    sessions: { count: 4 },
    users: { count: 3 },
    crashFreeSessions: { value: 1, previous: null, delta: null },
    errorRate: 0.25,
  },
  {
    // The newest release, not the one with the most sessions, nor a later non-release.
    serviceName: MOBILE_APPS.android,
    platforms: ['android'],
    latestRelease: '2.10.0',
    sessions: { count: 3 },
    users: { count: 3 },
    crashFreeSessions: { value: 1, previous: null, delta: null },
    errorRate: 0,
  },
  {
    // Android from its SDK name alone: no distribution, no `os.name`.
    serviceName: MOBILE_APPS.legacyAndroid,
    platforms: ['android'],
    latestRelease: '0.9.0',
    sessions: { count: 1 },
    users: { count: 1 },
    crashFreeSessions: { value: 1, previous: null, delta: null },
    errorRate: 0,
  },
  {
    // Only the session on the time range's start: its end is excluded.
    serviceName: MOBILE_APPS.boundaryAndroid,
    platforms: ['android'],
    latestRelease: '1.0.0',
    sessions: { count: 1 },
    users: { count: 1 },
    crashFreeSessions: { value: 1, previous: 1, delta: 0 },
    errorRate: 0,
  },
  {
    // No numeric release: the one that first showed up last.
    serviceName: MOBILE_APPS.nightlyAndroid,
    platforms: ['android'],
    latestRelease: 'build-a',
    sessions: { count: 1 },
    users: { count: 1 },
    crashFreeSessions: { value: 1, previous: null, delta: null },
    errorRate: 0,
  },
  {
    // Releases first seen at the same time: always the highest as text, never one by chance.
    serviceName: MOBILE_APPS.tiedAndroid,
    platforms: ['android'],
    latestRelease: 'build-z',
    sessions: { count: 1 },
    users: { count: 1 },
    crashFreeSessions: { value: 1, previous: null, delta: null },
    errorRate: 0,
  },
  {
    // Two-part releases compared as versions, not by text nor by when they showed up.
    serviceName: MOBILE_APPS.shortVersionIos,
    platforms: ['ios'],
    latestRelease: '1.10',
    sessions: { count: 1 },
    users: { count: 1 },
    crashFreeSessions: { value: 1, previous: null, delta: null },
    errorRate: 0,
  },
] as const;

/** Deletes the mobile documents by their ids, leaving the rest of the data streams. */
export const deleteMobileData = async (esClient: EsClient): Promise<void> => {
  await esClient.deleteByQuery({
    index: [LOGS_INDEX, TRACES_INDEX],
    query: { ids: { values: documents.map(({ id }) => id) } },
    refresh: true,
    ignore_unavailable: true,
  });
};

/** Indexes the mobile documents, replacing what an interrupted run left behind. */
export const ingestMobileData = async (esClient: EsClient): Promise<void> => {
  // Data streams only accept `create`, which would keep a leftover document's old body.
  await deleteMobileData(esClient);
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: documents.flatMap(({ id, index, document }) => [
      { create: { _index: index, _id: id } },
      document,
    ]),
  });
  const failure = items.find((item) => item.create?.error);
  if (errors && failure) {
    throw new Error(`Could not ingest the mobile data: ${JSON.stringify(failure)}`);
  }
};

/** The application and environment of `indexMobileSummariesFixture`, which no other suite uses. */
export const SUMMARIES_APP = 'dx-mobile-summaries-app';
export const SUMMARIES_ENVIRONMENT = 'dx-mobile-summaries-env';
/** The session with the iOS crash report, whose crash record carries its id in uppercase. */
export const SUMMARIES_IOS_CRASH_SESSION = 'dx-summaries-ios-crash';

/**
 * What the routes answer for `SUMMARIES_APP` over the last 24 hours: five sessions, four users (an
 * Android user has two), three crashed sessions on two users, three cold starts averaging 2 s and
 * one warm start of 400 ms.
 */
export const SUMMARIES_EXPECTED = {
  sessions: 5,
  users: 4,
  crashedSessions: 3,
  crashRate: 3 / 5,
  crashFreeSessions: 2 / 5,
  crashFreeUsers: 2 / 4,
  coldStart: { value: 2000, count: 3 },
  warmStart: { value: 400, count: 1 },
  releases: [
    { key: '2.0.0', count: 3 },
    { key: '1.0.0', count: 2 },
  ],
  osNames: [
    { key: 'Android', count: 3 },
    { key: 'iOS', count: 2 },
  ],
  platforms: ['android', 'ios'],
  environments: [SUMMARIES_ENVIRONMENT],
};

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const SUMMARIZE_TIMEOUT_MS = 120_000;
const SUMMARIZE_POLL_MS = 2_000;

const summariesResource = (platform: 'ios' | 'android', release: string, installation: string) => ({
  attributes: {
    'service.name': SUMMARIES_APP,
    'service.version': release,
    'app.installation.id': installation,
    'telemetry.sdk.name': platform === 'ios' ? 'iOS' : 'android',
    'telemetry.sdk.language': platform === 'ios' ? 'swift' : 'java',
    'deployment.environment.name': SUMMARIES_ENVIRONMENT,
    'os.name': platform === 'ios' ? 'iOS' : 'Android',
    'os.version': platform === 'ios' ? '18.1' : '15',
  },
});

const ANDROID_CRASH_A = {
  'exception.type': 'java.lang.IllegalStateException',
  'exception.message': 'boom',
  'exception.stacktrace':
    'java.lang.IllegalStateException: boom\n\tat com.example.Feed.load(Feed.java:42)',
};
const ANDROID_CRASH_B = {
  'exception.type': 'java.lang.NullPointerException',
  'exception.message': 'missing cart',
  'exception.stacktrace':
    'java.lang.NullPointerException: missing cart\n\tat com.example.Cart.open(Cart.java:7)',
};

/**
 * The raw events of `SUMMARIES_APP`, `startMs` on: an iOS session of 3 events with a native crash
 * whose report is sent later in uppercase, an iOS session with a hang and a cold and a warm start,
 * an Android session with a crash, an ANR and a cold start, another session of the same Android
 * user with a crash of a second group and a cold start, and a crash-free Android session.
 */
const summariesEvents = (startMs: number) => {
  const at = (offsetMs: number) => new Date(startMs + offsetMs).toISOString();
  const log = (
    resource: ReturnType<typeof summariesResource>,
    sessionId: string,
    offsetMs: number,
    eventName: string,
    attributes: Record<string, unknown> = {},
    sentOffsetMs?: number
  ) => ({
    '@timestamp': at(sentOffsetMs ?? offsetMs),
    ...(sentOffsetMs === undefined ? {} : { observed_timestamp: at(offsetMs) }),
    event_name: eventName,
    resource,
    attributes: { 'session.id': sessionId, ...attributes },
  });
  const iosCrash = summariesResource('ios', '1.0.0', 'dx-summaries-install-ios-1');
  const iosHang = summariesResource('ios', '1.0.0', 'dx-summaries-install-ios-2');
  const android1 = summariesResource('android', '2.0.0', 'dx-summaries-install-android-1');
  const android3 = summariesResource('android', '2.0.0', 'dx-summaries-install-android-3');
  const sessions = {
    iosHang: 'dx-summaries-ios-hang',
    android1: 'dx-summaries-android-1',
    android2: 'dx-summaries-android-2',
    android3: 'dx-summaries-android-3',
  };

  return [
    log(iosCrash, SUMMARIES_IOS_CRASH_SESSION, 0, 'app.widget.click'),
    log(iosCrash, SUMMARIES_IOS_CRASH_SESSION, 5 * SECOND_MS, 'app.widget.click'),
    log(
      iosCrash,
      SUMMARIES_IOS_CRASH_SESSION.toUpperCase(),
      10 * SECOND_MS,
      'app.crash',
      {
        'exception.type': CRASH_FINGERPRINT_CASES.iosLaunchA.type,
        'exception.stacktrace': CRASH_FINGERPRINT_CASES.iosLaunchA.stacktrace,
      },
      10 * MINUTE_MS
    ),
    log(iosHang, sessions.iosHang, 0, 'app.widget.click'),
    log(iosHang, sessions.iosHang, SECOND_MS, 'elastic.app.start', {
      'start.type': 'cold',
      'elastic.app.start.duration': 2000,
    }),
    log(iosHang, sessions.iosHang, 2 * SECOND_MS, 'elastic.app.start', {
      'start.type': 'warm',
      'elastic.app.start.duration': 400,
    }),
    log(iosHang, sessions.iosHang, 30 * SECOND_MS, 'elastic.error', {
      'elastic.error.kind': 'hang',
      'elastic.error.duration': 3000,
      'exception.type': 'Hang',
      'exception.stacktrace': 'Hang\n0 App 0x1 Feed.load + 12',
    }),
    log(android1, sessions.android1, 0, 'app.widget.click'),
    log(android1, sessions.android1, SECOND_MS, 'elastic.app.start', {
      'start.type': 'cold',
      'elastic.app.start.duration': 1000,
    }),
    log(android1, sessions.android1, 20 * SECOND_MS, 'app.crash', ANDROID_CRASH_A),
    log(android1, sessions.android1, 30 * SECOND_MS, 'elastic.error', {
      'elastic.error.kind': 'anr',
      'elastic.error.user_perceived': true,
    }),
    log(android1, sessions.android2, 0, 'app.widget.click'),
    log(android1, sessions.android2, SECOND_MS, 'elastic.app.start', {
      'start.type': 'cold',
      'elastic.app.start.duration': 3000,
    }),
    log(android1, sessions.android2, 20 * SECOND_MS, 'app.crash', ANDROID_CRASH_B),
    log(android3, sessions.android3, 0, 'app.widget.click'),
    log(android3, sessions.android3, 10 * SECOND_MS, 'app.widget.click'),
  ];
};

const deleteSummariesEvents = (esClient: EsClient) =>
  esClient.deleteByQuery({
    index: LOGS_INDEX,
    query: { term: { 'resource.attributes.service.name': SUMMARIES_APP } },
    refresh: true,
    ignore_unavailable: true,
  });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Writes the raw events of `SUMMARIES_APP` a few hours back, sets the sessions up and runs the
 * mobile summaries task until they are all summarized, resolving to when the first session starts.
 */
export const indexMobileSummariesFixture = async (
  esClient: EsClient,
  kbnClient: KbnClient
): Promise<number> => {
  const startMs = Date.now() - 3 * HOUR_MS;
  await deleteSummariesEvents(esClient);
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: summariesEvents(startMs).flatMap((document) => [
      { create: { _index: LOGS_INDEX } },
      document,
    ]),
  });
  if (errors) {
    throw new Error(`Could not ingest the mobile summaries events: ${JSON.stringify(items)}`);
  }
  const internalRequest = { headers: { 'x-elastic-internal-origin': 'kibana' } };
  await kbnClient.request({
    ...internalRequest,
    method: 'POST',
    path: '/internal/digital_experience/sessions/enable',
  });

  // The newest record is the crash report sent ten minutes in.
  const newestEventMs = startMs + 10 * MINUTE_MS;
  const deadline = Date.now() + SUMMARIZE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await kbnClient.request({
      ...internalRequest,
      method: 'POST',
      path: `/internal/ftr/task_manager/${encodeURIComponent(MOBILE_SESSIONS_TASK_ID)}/run_soon`,
    });
    const { data } = await kbnClient.request<SessionsStatusResponse>({
      ...internalRequest,
      method: 'GET',
      path: '/internal/digital_experience/sessions/status',
    });
    const { summarizedUntil } = data.mobile;
    if (summarizedUntil !== null && Date.parse(summarizedUntil) > newestEventMs) {
      await esClient.indices.refresh({
        index: [MOBILE_SESSIONS_INDEX_PATTERN, MOBILE_CRASH_GROUPS_INDEX_PATTERN],
      });
      return startMs;
    }
    await sleep(SUMMARIZE_POLL_MS);
  }
  throw new Error('The mobile summaries were not built in time');
};

/** Removes the events of `SUMMARIES_APP` and the sessions setup with its summaries. */
export const deleteMobileSummariesFixture = async (
  esClient: EsClient,
  kbnClient: KbnClient
): Promise<void> => {
  await deleteSessionsData(esClient, kbnClient);
  await deleteSummariesEvents(esClient);
};

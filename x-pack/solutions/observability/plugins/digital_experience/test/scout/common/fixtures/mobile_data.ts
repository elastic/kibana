/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, KbnClient } from '@kbn/scout-oblt';
import {
  CRASH_FINGERPRINT_CASES,
  type CrashFields,
} from '../../../../common/mobile/crash_fingerprint.test_helpers';
import {
  MOBILE_CRASH_GROUPS_INDEX_PATTERN,
  MOBILE_CRASH_GROUPS_INDEX_TEMPLATE_NAME,
  MOBILE_SESSIONS_INDEX_PATTERN,
  MOBILE_SESSIONS_READ_PATTERN,
  MOBILE_SESSIONS_INDEX_TEMPLATE_NAME,
  MOBILE_SESSIONS_TASK_ID,
  SESSIONS_INDEX_PATTERN,
  SESSIONS_INDEX_TEMPLATE_NAME,
  SESSIONS_RETENTION_TASK_ID,
  SESSIONS_TASK_ID,
  type SessionsStatusResponse,
} from '../../../../common/sessions';
import { MOBILE_VIEWS_MIN_LOADS } from '../../../../common/mobile/views';
import { deleteSessionsIndices, deleteSessionsTemplate, removeSessionsTask } from './sessions_data';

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
 * A React Native app on Android, iOS and iPadOS, an Android app, an Android app with sessions
 * on the edges of the periods, an Android app without numeric releases, one whose releases all
 * showed up at once, an iOS app on two-part releases, an Android app with enough sessions in one
 * minute for the release health's error rates, an Android app whose releases beyond the top five
 * have enough sessions together for theirs, a React Native app with ANRs and hangs, and three
 * services that must never show up as mobile: a backend Java service, an Android app on an SDK that
 * still sends `telemetry.sdk.name: android` without the distribution, which nothing selects by its
 * SDK name any more, and EDOT Browser on an iPhone, which is the Elastic distribution on
 * `os.name: iOS` too.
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
  /** The resource `os.version`; none unless set. */
  osVersion?: string;
  /** The event's `network.connection.type`; none unless set. */
  networkType?: string;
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

const MOBILE_DOCUMENTS: MobileDocument[] = [
  // React Native, Android: `versionName` as the release, `versionCode` as the build. Two Android
  // versions, one session on Wi-Fi and one on a cellular connection.
  ...[
    { sessionId: 'rn-a-1', osVersion: '14', networkType: 'wifi' },
    { sessionId: 'rn-a-2', osVersion: '15.0.1', networkType: 'cell' },
  ].map((doc, index) => ({
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.reactNative,
    sdkLanguage: 'java',
    osName: 'Android',
    buildId: '10',
    installationId: 'installation-rn-android',
    ...doc,
    exception: index === 0,
  })),
  // A span of a session that has a log event too: still one session.
  {
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.reactNative,
    sdkLanguage: 'java',
    osName: 'Android',
    osVersion: '15.0.1',
    networkType: 'cell',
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
    osVersion: '18.1',
    networkType: 'wifi',
    buildId: '5',
    installationId: 'installation-rn-iphone',
    sessionId: 'RN-I-1',
  },
  {
    ...EDOT_MOBILE,
    serviceName: MOBILE_APPS.reactNative,
    sdkLanguage: 'swift',
    osName: 'iPadOS',
    osVersion: '17.5',
    networkType: 'wifi',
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
        ...(doc.osVersion ? { 'os.version': doc.osVersion } : {}),
        ...(doc.installationId ? { 'app.installation.id': doc.installationId } : {}),
        ...(doc.environment ? { 'deployment.environment.name': doc.environment } : {}),
        ...(doc.deviceModel ? { 'device.model.identifier': doc.deviceModel } : {}),
      },
    },
    attributes: {
      'session.id': doc.sessionId,
      ...(doc.networkType ? { 'network.connection.type': doc.networkType } : {}),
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

/** The Scout configs that write the requests below, each its own apps and data stream. */
export type NetworkFixtureConfig = 'api' | 'ui';

/**
 * The app of each config's HTTP client spans, which no other suite uses: the configs can share a
 * cluster, where the same app would read the other's requests too.
 */
export const MOBILE_NETWORK_APPS = {
  api: 'scout-network-mobile-api',
  ui: 'scout-network-mobile-ui',
} as const satisfies Record<NetworkFixtureConfig, string>;

/** The host every request of `MOBILE_NETWORK_APPS` goes to. */
export const MOBILE_NETWORK_HOST = 'api.example.com';

/**
 * The first hex digit of each config's trace ids: the backend spans of a request are its trace's
 * spans of other services, so two configs sharing a trace id would count each other's requests.
 */
const NETWORK_TRACE_DIGITS = {
  api: '1',
  ui: '2',
} as const satisfies Record<NetworkFixtureConfig, string>;

const configTraceId = (config: NetworkFixtureConfig, traceId: string): string =>
  `${NETWORK_TRACE_DIGITS[config]}${traceId.slice(1)}`;

/** The trace of the slowest request of the orders endpoint, before its config's digit. */
const SLOWEST_TRACE_ID = 'a'.repeat(32);

/** The trace of the slowest request of the orders endpoint, in `config`'s requests. */
export const mobileNetworkSlowestTraceId = (config: NetworkFixtureConfig): string =>
  configTraceId(config, SLOWEST_TRACE_ID);

/**
 * When the requests of `MOBILE_NETWORK_APPS` happen after the start of `ingestMobileNetworkData`, and
 * the slowest one of the orders endpoint a few minutes after them.
 */
const MOBILE_NETWORK_OFFSET_MS = 5 * 60_000;
const MOBILE_NETWORK_SLOWEST_OFFSET_MS = 3 * 60_000;

/** When the slowest request of the orders endpoint started, for a fixture that started at `startMs`. */
export const mobileNetworkSlowestStart = (startMs: number): string =>
  new Date(startMs + MOBILE_NETWORK_OFFSET_MS + MOBILE_NETWORK_SLOWEST_OFFSET_MS).toISOString();

/**
 * What the Network route answers for `MOBILE_NETWORK_APPS` around the requests
 * `ingestMobileNetworkData` writes. The search endpoint has the most requests and the orders one
 * has the failures; the reports one has the fewest requests but the slowest, so it ranks first by
 * p95 and the search endpoint first by time spent.
 */
export const MOBILE_NETWORK_EXPECTED = {
  search: {
    endpoint: '/api/search',
    count: 100,
    iosCount: 50,
    durationMs: 100,
    timeSpentMs: 10_000,
  },
  reports: { endpoint: '/api/reports', count: 4, durationMs: 2000, timeSpentMs: 8000 },
  orders: {
    endpoint: '/api/orders/{id}/items',
    count: 11,
    /** One request has the status 0 and no error: a request, but not in the failure rate. */
    withOutcome: 10,
    clientErrors: 1,
    serverErrors: 1,
    networkFailures: 1,
    failureRate: 0.3,
    slowestDurationMs: 300,
    /** The requests on iOS: a UUID, a token and the 404. */
    iosCount: 3,
    iosClientErrors: 1,
    iosFailureRate: 1 / 3,
  },
  /**
   * The requests by connection type and carrier, by count. Wifi has no carrier, though the search
   * requests on it report the SIM's, and has the orders' 404 and the request without an outcome;
   * the orders' 503 and transport error are on the first carrier; the reports report no connection
   * at all.
   */
  connections: [
    { connectionType: 'wifi', carrier: null, count: 69, p95Ms: 100, failureRate: 1 / 68 },
    { connectionType: 'cell', carrier: 'Orange', count: 22, p95Ms: 100, failureRate: 2 / 22 },
    { connectionType: 'cell', carrier: 'Vodafone', count: 20, p95Ms: 100, failureRate: 0 },
    { connectionType: null, carrier: null, count: 4, p95Ms: 2000, failureRate: 0 },
  ],
} as const;

/** The ids of every kind the normalization replaces, in the paths of the orders endpoint. */
const ORDER_IDS = [
  '12345',
  '3f2a9c1e-8b7d-4e2f-9a6b-1c2d3e4f5a6b',
  '9f86d081884c7d659a2feaa0c55ad015',
  'AbC123xYz456QwE789rTy012',
  '678',
  '9',
  '1011',
  '1213',
  '1415',
  '1617',
];

interface NetworkRequest {
  os: 'Android' | 'iOS';
  path: string;
  /** Android sends only `url.full`, with a query; iOS sends `url.path` and the server. */
  query?: string;
  status?: number;
  /** A span the SDK marked as failed. */
  isError?: boolean;
  durationMs: number;
  /** After the other requests, which all start together. */
  offsetMs?: number;
  traceId?: string;
  /** What the SDK reports of the network, `network.connection.type` as OpenTelemetry names it. */
  connectionType?: 'wifi' | 'cell';
  carrier?: string;
}

/**
 * The search requests on wifi, with the SIM's carrier that the route leaves out there, and on each
 * of the two carriers after them.
 */
const SEARCH_WIFI_COUNT = 60;
const SEARCH_CARRIER_COUNT = 20;

const searchConnection = (index: number): Pick<NetworkRequest, 'connectionType' | 'carrier'> => {
  if (index < SEARCH_WIFI_COUNT) {
    return { connectionType: 'wifi', carrier: 'Orange' };
  }
  return {
    connectionType: 'cell',
    carrier: index < SEARCH_WIFI_COUNT + SEARCH_CARRIER_COUNT ? 'Orange' : 'Vodafone',
  };
};

const NETWORK_REQUESTS: NetworkRequest[] = [
  ...Array.from({ length: MOBILE_NETWORK_EXPECTED.search.count }, (_, index): NetworkRequest => ({
    os: index % 2 === 0 ? 'Android' : 'iOS',
    path: '/api/search',
    query: `?q=boots-${index}`,
    status: 200,
    durationMs: MOBILE_NETWORK_EXPECTED.search.durationMs,
    ...searchConnection(index),
  })),
  ...Array.from({ length: MOBILE_NETWORK_EXPECTED.reports.count }, (): NetworkRequest => ({
    os: 'Android',
    path: '/api/reports',
    status: 200,
    durationMs: MOBILE_NETWORK_EXPECTED.reports.durationMs,
  })),
  ...ORDER_IDS.map((id, index): NetworkRequest => {
    const base: NetworkRequest = {
      // A UUID, a token and the 404 are on iOS; the other requests on Android.
      os: [1, 3, 7].includes(index) ? 'iOS' : 'Android',
      path: `/api/orders/${id}/items`,
      durationMs: 50,
      // The 503 and the transport error are on cell, the rest on wifi.
      ...(index >= 8
        ? { connectionType: 'cell' as const, carrier: 'Orange' }
        : { connectionType: 'wifi' as const }),
    };
    // The 404, the 503, and a transport error that never got a status.
    if (index === 7) {
      return { ...base, status: 404 };
    }
    if (index === 8) {
      return { ...base, status: 503 };
    }
    if (index === 9) {
      return { ...base, isError: true };
    }
    return {
      ...base,
      status: 200,
      ...(index === 2
        ? {
            durationMs: MOBILE_NETWORK_EXPECTED.orders.slowestDurationMs,
            offsetMs: MOBILE_NETWORK_SLOWEST_OFFSET_MS,
            traceId: SLOWEST_TRACE_ID,
          }
        : {}),
    };
  }),
  // A request that got no response, with the status 0, which the SDK didn't mark as failed.
  {
    os: 'Android',
    path: '/api/orders/1819/items',
    status: 0,
    durationMs: 50,
    connectionType: 'wifi',
  },
];

/** HTTP client spans, as the EDOT SDKs export them: `url.full` on Android, `url.path` on iOS. */
const networkSpans = (startMs: number, config: NetworkFixtureConfig) =>
  NETWORK_REQUESTS.map((request, index) => {
    const isIos = request.os === 'iOS';
    const spanNumber = 0x10000 + index;
    return {
      '@timestamp': new Date(
        startMs + MOBILE_NETWORK_OFFSET_MS + (request.offsetMs ?? 0)
      ).toISOString(),
      trace_id: configTraceId(config, request.traceId ?? spanNumber.toString(16).padStart(32, 'b')),
      span_id: spanNumber.toString(16).padStart(16, '0'),
      kind: 'Client',
      name: 'GET',
      duration: request.durationMs * 1_000_000,
      ...(request.isError ? { status: { code: 'Error' } } : {}),
      resource: {
        attributes: {
          'service.name': MOBILE_NETWORK_APPS[config],
          'service.version': EDOT_MOBILE.version,
          'telemetry.distro.name': EDOT_MOBILE.distroName,
          'telemetry.sdk.name': 'opentelemetry',
          'telemetry.sdk.language': isIos ? 'swift' : 'java',
          'os.name': request.os,
          'app.installation.id': `installation-network-${request.os}`,
        },
      },
      attributes: {
        'session.id': `network-${request.os}`,
        'http.request.method': 'GET',
        ...(isIos
          ? { 'url.path': request.path, 'server.address': MOBILE_NETWORK_HOST }
          : { 'url.full': `https://${MOBILE_NETWORK_HOST}${request.path}${request.query ?? ''}` }),
        ...(request.connectionType ? { 'network.connection.type': request.connectionType } : {}),
        ...(request.carrier ? { 'network.carrier.name': request.carrier } : {}),
        ...(request.status === undefined ? {} : { 'http.response.status_code': request.status }),
        ...(request.isError ? { 'error.type': 'java.net.SocketTimeoutException' } : {}),
      },
    };
  });

/** The app of each config's requests that send only `url.full`, which no other suite uses. */
export const MOBILE_NETWORK_URLS_APPS = {
  api: 'scout-network-urls-mobile-api',
  ui: 'scout-network-urls-mobile-ui',
} as const satisfies Record<NetworkFixtureConfig, string>;

/** The `url.full` of requests without `url.path` or `server.address`, and their host and endpoint. */
export const MOBILE_NETWORK_URL_CASES = [
  {
    url: 'https://api.example.com/v1/orders/12345?page=2#items',
    host: 'api.example.com',
    endpoint: '/v1/orders/{id}',
  },
  {
    url: 'https://user:secret@api.example.com:8443/v1/users/3f2a9c1e-8b7d-4e2f-9a6b-1c2d3e4f5a6b',
    host: 'api.example.com',
    endpoint: '/v1/users/{id}',
  },
  {
    url: 'https://[2001:db8::1]:8443/v1/blobs/9f86d081884c7d659a2feaa0c55ad015',
    host: '[2001:db8::1]',
    endpoint: '/v1/blobs/{id}',
  },
  {
    url: 'https://api.example.com/v1/sessions/AbC123xYz456QwE789rTy012/refresh',
    host: 'api.example.com',
    endpoint: '/v1/sessions/{id}/refresh',
  },
  {
    url: 'https://api.example.com/v1/items/abc123',
    host: 'api.example.com',
    endpoint: '/v1/items/abc123',
  },
  { url: 'https://api.example.com', host: 'api.example.com', endpoint: '/' },
  // `URI_PARTS` can't parse it: no host and no endpoint, rather than the root's row.
  { url: 'not a valid uri', host: null, endpoint: null },
] as const;

/** An EDOT Android client span per `MOBILE_NETWORK_URL_CASES` entry, with only its `url.full`. */
const urlSpans = (startMs: number, config: NetworkFixtureConfig) =>
  MOBILE_NETWORK_URL_CASES.map(({ url }, index) => {
    const id = (0xf000 + index).toString(16).padStart(16, '0');
    return {
      '@timestamp': new Date(startMs + MOBILE_NETWORK_OFFSET_MS + index * 1000).toISOString(),
      trace_id: configTraceId(config, `${id}${id}`),
      span_id: id,
      kind: 'Client',
      name: 'GET',
      duration: 10_000_000,
      resource: {
        attributes: {
          'service.name': MOBILE_NETWORK_URLS_APPS[config],
          'service.version': EDOT_MOBILE.version,
          'telemetry.distro.name': EDOT_MOBILE.distroName,
          'telemetry.sdk.name': 'opentelemetry',
          'telemetry.sdk.language': 'java',
          'os.name': 'Android',
        },
      },
      attributes: {
        'http.request.method': 'GET',
        'url.full': url,
        'http.response.status_code': 200,
      },
    };
  });

/** How long before now `ingestMobileNetworkData` starts the requests. */
const MOBILE_NETWORK_AGE_MS = 60 * 60_000;

/**
 * Spans of `MOBILE_NETWORK_APPS` the route must not count, so the expected totals stay as they are: a
 * second export of the first search request, the same request without a span id, and a client span
 * without an HTTP method.
 */
const ignoredNetworkSpans = (startMs: number, config: NetworkFixtureConfig) => {
  const [first] = networkSpans(startMs, config);
  return [
    { id: `dx-mobile-network-${config}-retry-${first.span_id}`, document: first },
    { id: `dx-mobile-network-${config}-no-span-id`, document: { ...first, span_id: undefined } },
    {
      id: `dx-mobile-network-${config}-no-method`,
      document: {
        ...first,
        span_id: 'f'.repeat(16),
        attributes: { ...first.attributes, 'http.request.method': undefined },
      },
    },
  ];
};

/**
 * The namespace of each Scout config's own requests data stream, so one config's teardown never
 * deletes the requests of another running on the same cluster.
 */
const NETWORK_DATA_NAMESPACES = {
  api: 'scoutnetworkapi',
  ui: 'scoutnetworkui',
} as const satisfies Record<NetworkFixtureConfig, string>;

const networkDataStream = (config: NetworkFixtureConfig): string =>
  `traces-generic.otel-${NETWORK_DATA_NAMESPACES[config]}`;

/** The requests of `config`'s apps, each document with an id of its own. */
const configDocuments = (startMs: number, config: NetworkFixtureConfig) => [
  ...[...networkSpans(startMs, config), ...urlSpans(startMs, config)].map((document) => ({
    id: `dx-mobile-network-${config}-${document.span_id}`,
    document,
  })),
  ...ignoredNetworkSpans(startMs, config),
];

/**
 * The documents `ingestMobileNetworkData` writes: every config's requests, each config's apps
 * reading only their own, so a run always reads its requests beside another config's, as on a
 * shared cluster.
 */
const networkDocuments = (startMs: number) =>
  (Object.keys(NETWORK_TRACE_DIGITS) as NetworkFixtureConfig[]).flatMap((config) =>
    configDocuments(startMs, config)
  );

/** Deletes the config's requests data stream, so an interrupted run leaves nothing behind. */
export const deleteMobileNetworkData = async (
  esClient: EsClient,
  config: NetworkFixtureConfig
): Promise<void> => {
  await esClient.indices.deleteDataStream({ name: networkDataStream(config) }, { ignore: [404] });
};

/**
 * Writes the requests of `MOBILE_NETWORK_APPS` and `MOBILE_NETWORK_URLS_APPS` an hour back, every
 * config's, in `config`'s own data stream, which the Network route reads from the spans, resolving to the
 * start they are offset from.
 */
export const ingestMobileNetworkData = async (
  esClient: EsClient,
  config: NetworkFixtureConfig
): Promise<number> => {
  const startMs = Date.now() - MOBILE_NETWORK_AGE_MS;
  // Data streams only accept `create`, which would keep a leftover document's old body.
  await deleteMobileNetworkData(esClient, config);
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: networkDocuments(startMs).flatMap(({ id, document }) => [
      { create: { _index: networkDataStream(config), _id: id } },
      document,
    ]),
  });
  if (errors) {
    throw new Error(`Could not ingest the mobile requests: ${JSON.stringify(items)}`);
  }
  return startMs;
};

/** The application and environment of `indexMobileSummariesFixture`, which no other suite uses. */
export const SUMMARIES_APP = 'dx-mobile-summaries-app';
export const SUMMARIES_ENVIRONMENT = 'dx-mobile-summaries-env';
/** The session with the iOS crash report, whose crash record carries its id in uppercase. */
export const SUMMARIES_IOS_CRASH_SESSION = 'dx-summaries-ios-crash';
/** The Android session with the NullPointerException, and a request before it. */
export const SUMMARIES_NPE_SESSION = 'dx-summaries-android-2';
/** The raw events of `SUMMARIES_NPE_SESSION`: a tap, a cold start, a request and the crash. */
export const SUMMARIES_NPE_SESSION_EVENTS = 4;

/** An Android app of `indexMobileSummariesFixture` with sessions above the release health floors. */
export const SUMMARIES_BUSY_APP = 'dx-mobile-summaries-busy-app';
export const SUMMARIES_BUSY_RELEASE = '3.0.0';
const SUMMARIES_BUSY_SESSIONS = 120;

/** An Android app of `indexMobileSummariesFixture` with a session per `CRASH_FINGERPRINT_CASES`. */
export const SUMMARIES_FINGERPRINTS_APP = 'dx-mobile-summaries-fingerprints-app';

/** The session of `SUMMARIES_FINGERPRINTS_APP` with the crash of the case `name`. */
export const summariesFingerprintSession = (name: string): string =>
  `dx-summaries-case-${name.toLowerCase()}`;

/**
 * An app of `indexMobileSummariesFixture` whose sessions tell each filter's conditions apart: two
 * iOS majors, a cellular session on Android 14 and one on Android 15, whose last network is a
 * span's, and a Wi-Fi one on Android 15. The Android 14 session crashes twice in one group, and the
 * cellular Android 15 one once in another.
 */
export const SUMMARIES_FILTERS_APP = 'dx-mobile-summaries-filters-app';
export const SUMMARIES_FILTERS_RELEASE = '3.1.0';
/** The device of the crashing sessions of `SUMMARIES_FILTERS_APP`, a name apart from its id. */
export const SUMMARIES_FILTERS_DEVICE = { identifier: 'husky', name: 'Pixel 8 Pro' } as const;

/** Where the summaries of `indexMobileSummariesFixture` are, kept in the URL as the app keeps it. */
export const SUMMARIES_TIME_RANGE = { rangeFrom: 'now-24h', rangeTo: 'now' };

/**
 * What the routes answer for `SUMMARIES_APP` over the last 24 hours: five sessions, four users (an
 * Android user has two), three crashed sessions on two users, three cold starts averaging 2 s and
 * one warm start of 400 ms.
 */
/** The device model of the Android sessions of `SUMMARIES_APP`. */
export const SUMMARIES_ANDROID_DEVICE_MODEL = 'Pixel 8';

/** The country of the session of `SUMMARIES_APP`'s first Android crash, the only one with one. */
export const SUMMARIES_COUNTRY = 'ES';

export const SUMMARIES_EXPECTED = {
  sessions: 5,
  users: 4,
  crashedSessions: 3,
  crashRate: 3 / 5,
  crashFreeSessions: 2 / 5,
  crashFreeUsers: 2 / 4,
  coldStart: { value: 2000, count: 3 },
  warmStart: { value: 400, count: 1 },
  /** The one request of `SUMMARIES_NPE_SESSION`: a 200 that took 80 ms. */
  failedHttpRequests: 0,
  requestLatency: 80,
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
  /** The filter options of the sessions, the most first; one Android session has a country. */
  filterOptions: {
    release: [
      { key: '2.0.0', count: 3 },
      { key: '1.0.0', count: 2 },
    ],
    os: [
      { key: 'Android', count: 3 },
      { key: 'iOS', count: 2 },
    ],
    osVersion: [
      { key: 'Android 15', count: 3 },
      { key: 'iOS 18', count: 2 },
    ],
    device: [{ key: SUMMARIES_ANDROID_DEVICE_MODEL, count: 3 }],
    network: [
      { key: 'wifi', count: 2 },
      { key: 'cell', count: 1 },
    ],
    country: [{ key: SUMMARIES_COUNTRY, count: 1 }],
    // Only the views app sends screens
    screen: [],
  },
  /** Two Android users, one with an ANR; two iOS users and sessions, one hang of 3 s at 250 ms. */
  freezeRates: {
    androidUsers: 2,
    anrUsers: 1,
    iosUsers: 2,
    iosSessions: 2,
    hangDurations: [
      { bin: 'under_1s', hangs: 0 },
      { bin: '1s_to_2s', hangs: 0 },
      { bin: '2s_to_5s', hangs: 1 },
      { bin: '5s_and_over', hangs: 0 },
    ],
    hangThresholds: [250],
  },
};

const SUMMARIES_IOS_OS_VERSION = '18.1';
/**
 * The OS version in the iOS crash report of `SUMMARIES_APP`, a major apart from its session's: the
 * crash groups filter by the OS that crashed, the sessions by their resource's.
 */
export const SUMMARIES_IOS_CRASH_OS_VERSION = '17.6';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
/** When the crashes of `SUMMARIES_APP` happened, after the start of its first session. */
export const SUMMARIES_CRASH_OFFSETS_MS = { ios: 10 * SECOND_MS, android: 20 * SECOND_MS } as const;

const SUMMARIZE_TIMEOUT_MS = 120_000;
const SUMMARIZE_POLL_MS = 2_000;

const summariesResource = (
  platform: 'ios' | 'android',
  release: string,
  installation: string,
  service: string = SUMMARIES_APP,
  overrides: Record<string, string> = {}
) => ({
  attributes: {
    'service.name': service,
    'service.version': release,
    'app.installation.id': installation,
    'telemetry.sdk.name': 'opentelemetry',
    'telemetry.sdk.language': platform === 'ios' ? 'swift' : 'java',
    'telemetry.distro.name': EDOT_MOBILE.distroName,
    'deployment.environment.name': SUMMARIES_ENVIRONMENT,
    'os.name': platform === 'ios' ? 'iOS' : 'Android',
    'os.version': platform === 'ios' ? SUMMARIES_IOS_OS_VERSION : '15',
    ...(platform === 'android'
      ? { 'device.model.identifier': SUMMARIES_ANDROID_DEVICE_MODEL }
      : {}),
    ...overrides,
  },
});

const filtersResource = (
  platform: 'ios' | 'android',
  installation: string,
  overrides: Record<string, string> = {}
) =>
  summariesResource(
    platform,
    SUMMARIES_FILTERS_RELEASE,
    `dx-summaries-filters-install-${installation}`,
    SUMMARIES_FILTERS_APP,
    overrides
  );

const SUMMARIES_FILTERS_DEVICE_FIELDS = {
  'device.model.identifier': ` ${SUMMARIES_FILTERS_DEVICE.identifier} `,
  'device.model.name': SUMMARIES_FILTERS_DEVICE.name,
};

const SUMMARIES_FILTERS_RESOURCES = {
  ios17: filtersResource('ios', 'ios-17', { 'os.version': '17.5' }),
  ios18: filtersResource('ios', 'ios-18', { 'os.version': '18.2' }),
  android14: filtersResource('android', 'android-14', {
    'os.version': '14',
    ...SUMMARIES_FILTERS_DEVICE_FIELDS,
  }),
  android15: filtersResource('android', 'android-15', SUMMARIES_FILTERS_DEVICE_FIELDS),
  android15Wifi: filtersResource('android', 'android-15-wifi'),
};

const SUMMARIES_FILTERS_SESSIONS = {
  ios17: 'dx-summaries-filters-ios-17',
  ios18: 'dx-summaries-filters-ios-18',
  android14: 'dx-summaries-filters-android-14',
  android15: 'dx-summaries-filters-android-15',
  android15Wifi: 'dx-summaries-filters-android-15-wifi',
};

const SUMMARIES_IOS_RELEASE = '1.0.0';

/** The iOS crash report, with the release of the session that crashed and an OS of its own. */
const SUMMARIES_IOS_REPORT = CRASH_FINGERPRINT_CASES.iosLaunchA.stacktrace
  .replace(/^Version:.*$/m, `Version:         ${SUMMARIES_IOS_RELEASE} (100)`)
  .replace(
    /^OS Version:.*$/m,
    `OS Version:      iPhone OS ${SUMMARIES_IOS_CRASH_OS_VERSION} (21G80)`
  );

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

/** When the request before the crash of `SUMMARIES_NPE_SESSION` happened, after its start. */
const SUMMARIES_NPE_REQUEST_OFFSET_MS = 15 * SECOND_MS;
/** When the busy app's sessions and the fingerprint cases start, before the iOS report is sent. */
const SUMMARIES_BUSY_OFFSET_MS = MINUTE_MS;
const SUMMARIES_FINGERPRINTS_OFFSET_MS = 3 * MINUTE_MS;
const SUMMARIES_FILTERS_OFFSET_MS = 5 * MINUTE_MS;

/**
 * The raw log records, `startMs` on. Of `SUMMARIES_APP`: an iOS session of 3 events with a native
 * crash whose report is sent later in uppercase, an iOS session with a hang and a cold and a warm
 * start, an Android session with a crash, an ANR and a cold start, another session of the same
 * Android user with a crash of a second group and a cold start, and a crash-free Android session.
 * The iOS crash and first Android crash sessions are on Wi-Fi, the second Android crash's on cell,
 * and the first Android crash's in `SUMMARIES_COUNTRY`.
 * Of `SUMMARIES_BUSY_APP`: sessions in one minute with an exception in every tenth, and two cold
 * and two warm starts. Of `SUMMARIES_FINGERPRINTS_APP`: a crash or freeze per fingerprint case.
 * Of `SUMMARIES_FILTERS_APP`: a tap per session, on its network, and the crashes.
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
  const iosCrash = summariesResource('ios', SUMMARIES_IOS_RELEASE, 'dx-summaries-install-ios-1');
  const iosHang = summariesResource('ios', SUMMARIES_IOS_RELEASE, 'dx-summaries-install-ios-2');
  const android1 = summariesResource('android', '2.0.0', 'dx-summaries-install-android-1');
  const android3 = summariesResource('android', '2.0.0', 'dx-summaries-install-android-3');
  const sessions = {
    iosHang: 'dx-summaries-ios-hang',
    android1: 'dx-summaries-android-1',
    android2: SUMMARIES_NPE_SESSION,
    android3: 'dx-summaries-android-3',
  };

  return [
    log(iosCrash, SUMMARIES_IOS_CRASH_SESSION, 0, 'app.widget.click', {
      'network.connection.type': 'wifi',
    }),
    log(iosCrash, SUMMARIES_IOS_CRASH_SESSION, 5 * SECOND_MS, 'app.widget.click'),
    log(
      iosCrash,
      SUMMARIES_IOS_CRASH_SESSION.toUpperCase(),
      10 * SECOND_MS,
      'app.crash',
      {
        'exception.type': CRASH_FINGERPRINT_CASES.iosLaunchA.type,
        'exception.stacktrace': SUMMARIES_IOS_REPORT,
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
      'elastic.error.threshold': 250,
      'exception.type': 'Hang',
      'exception.stacktrace': 'Hang\n0 App 0x1 Feed.load + 12',
    }),
    log(android1, sessions.android1, 0, 'app.widget.click', {
      'network.connection.type': 'wifi',
      'client.geo.country_iso_code': SUMMARIES_COUNTRY,
    }),
    log(android1, sessions.android1, SECOND_MS, 'elastic.app.start', {
      'start.type': 'cold',
      'elastic.app.start.duration': 1000,
    }),
    log(android1, sessions.android1, 20 * SECOND_MS, 'app.crash', ANDROID_CRASH_A),
    log(android1, sessions.android1, 30 * SECOND_MS, 'elastic.error', {
      'elastic.error.kind': 'anr',
      'elastic.error.user_perceived': true,
      'elastic.error.duration': 7500,
      'elastic.error.fatal': true,
      'exception.type': 'ApplicationNotResponding',
    }),
    log(android1, sessions.android2, 0, 'app.widget.click', { 'network.connection.type': 'cell' }),
    log(android1, sessions.android2, SECOND_MS, 'elastic.app.start', {
      'start.type': 'cold',
      'elastic.app.start.duration': 3000,
    }),
    log(android1, sessions.android2, 20 * SECOND_MS, 'app.crash', ANDROID_CRASH_B),
    log(android3, sessions.android3, 0, 'app.widget.click'),
    log(android3, sessions.android3, 10 * SECOND_MS, 'app.widget.click'),
    ...Array.from({ length: SUMMARIES_BUSY_SESSIONS }, (_, index) => {
      const resource = summariesResource(
        'android',
        SUMMARIES_BUSY_RELEASE,
        `dx-summaries-install-busy-${index}`,
        SUMMARIES_BUSY_APP
      );
      const sessionId = `dx-summaries-busy-${index}`;
      const offsetMs = SUMMARIES_BUSY_OFFSET_MS + index * 200;
      const start = [
        { 'start.type': 'cold', 'elastic.app.start.duration': 1000 },
        { 'start.type': 'cold', 'elastic.app.start.duration': 3000 },
        { 'start.type': 'warm', 'elastic.app.start.duration': 300 },
        { 'start.type': 'warm', 'elastic.app.start.duration': 500 },
      ][index];
      return [
        log(resource, sessionId, offsetMs, 'app.widget.click'),
        ...(start ? [log(resource, sessionId, offsetMs + 50, 'elastic.app.start', start)] : []),
        ...(index % 10 === 0
          ? [
              log(resource, sessionId, offsetMs + 100, 'exception', {
                'exception.type': 'java.lang.IllegalStateException',
              }),
            ]
          : []),
      ];
    }).flat(),
    ...Object.entries(CRASH_FINGERPRINT_CASES).map(
      ([name, crash]: [string, CrashFields], index) => {
        const { type, message, stacktrace, source, errorKind, storedFingerprint } = crash;
        return log(
          summariesResource(
            'android',
            '1.0.0',
            `dx-summaries-install-case-${index}`,
            SUMMARIES_FINGERPRINTS_APP
          ),
          summariesFingerprintSession(name),
          SUMMARIES_FINGERPRINTS_OFFSET_MS + index * SECOND_MS,
          errorKind ? 'elastic.error' : 'app.crash',
          {
            ...(type ? { 'exception.type': type } : {}),
            ...(message ? { 'exception.message': message } : {}),
            ...(stacktrace ? { 'exception.stacktrace': stacktrace } : {}),
            ...(source ? { 'elastic.exception.source': source } : {}),
            ...(errorKind ? { 'elastic.error.kind': errorKind } : {}),
            ...(storedFingerprint ? { 'elastic.error.grouping_key': storedFingerprint } : {}),
          }
        );
      }
    ),
    ...(
      [
        ['ios17', 'wifi'],
        ['ios18', 'cell'],
        ['android14', 'cell'],
        ['android15', 'wifi'],
        ['android15Wifi', 'wifi'],
      ] as const
    ).map(([name, network]) =>
      log(
        SUMMARIES_FILTERS_RESOURCES[name],
        SUMMARIES_FILTERS_SESSIONS[name],
        SUMMARIES_FILTERS_OFFSET_MS,
        'app.widget.click',
        { 'network.connection.type': network }
      )
    ),
    ...[10, 20].map((seconds) =>
      log(
        SUMMARIES_FILTERS_RESOURCES.android14,
        SUMMARIES_FILTERS_SESSIONS.android14,
        SUMMARIES_FILTERS_OFFSET_MS + seconds * SECOND_MS,
        'app.crash',
        ANDROID_CRASH_A
      )
    ),
    log(
      SUMMARIES_FILTERS_RESOURCES.android15,
      SUMMARIES_FILTERS_SESSIONS.android15,
      SUMMARIES_FILTERS_OFFSET_MS + 20 * SECOND_MS,
      'app.crash',
      ANDROID_CRASH_B
    ),
  ];
};

/**
 * The request span of `SUMMARIES_NPE_SESSION`, before its crash, and one of
 * `SUMMARIES_FILTERS_APP`'s Android 15 session on cell, after its tap on Wi-Fi.
 */
const summariesSpans = (startMs: number) => [
  {
    '@timestamp': new Date(startMs + SUMMARIES_FILTERS_OFFSET_MS + 10 * SECOND_MS).toISOString(),
    name: 'GET',
    kind: 'Client',
    trace_id: 'e'.repeat(32),
    span_id: 'e'.repeat(16),
    duration: 80_000_000,
    resource: SUMMARIES_FILTERS_RESOURCES.android15,
    attributes: {
      'session.id': SUMMARIES_FILTERS_SESSIONS.android15,
      'elastic.error.kind': 'anr',
      'network.connection.type': 'cell',
      'http.request.method': 'GET',
      'url.full': 'https://api.example.com/feed',
      'http.response.status_code': 200,
    },
  },
  {
    '@timestamp': new Date(startMs + SUMMARIES_NPE_REQUEST_OFFSET_MS).toISOString(),
    name: 'GET',
    kind: 'Client',
    trace_id: 'd'.repeat(32),
    span_id: 'd'.repeat(16),
    duration: 80_000_000,
    resource: summariesResource('android', '2.0.0', 'dx-summaries-install-android-1'),
    attributes: {
      'session.id': SUMMARIES_NPE_SESSION,
      'http.request.method': 'GET',
      'url.full': 'https://api.example.com/cart',
      'http.response.status_code': 200,
    },
  },
];

export const SUMMARIES_VIEWS_APP = 'dx-mobile-summaries-views-app';
export const SUMMARIES_VIEWS_SCREEN = 'Checkout';
/** The loads of the busy screen, above the minimum a screen needs to be ranked as slow. */
export const SUMMARIES_VIEWS_CHECKOUT_LOADS = MOBILE_VIEWS_MIN_LOADS + 5;
/** The loads of the other screen, below that minimum. */
export const SUMMARIES_VIEWS_CART_LOADS = MOBILE_VIEWS_MIN_LOADS - 1;
const SUMMARIES_VIEWS_SESSIONS = {
  checkout: 'dx-summaries-views-checkout',
  cart: 'dx-summaries-views-cart',
};

const viewsResource = (installation: string) =>
  summariesResource('android', '2.0.0', installation, SUMMARIES_VIEWS_APP);

/**
 * An app with screens: one session shows Checkout, loads it often and slowly, throws on it,
 * crashes on it and sends frame data; another shows only Cart.
 */
const viewsEvents = (startMs: number) => {
  const at = (offsetMs: number) => new Date(startMs + offsetMs).toISOString();
  const resource = viewsResource('dx-summaries-views-install-checkout');
  const log = (offsetMs: number, eventName: string, attributes: Record<string, unknown>) => ({
    '@timestamp': at(offsetMs),
    event_name: eventName,
    resource,
    attributes: {
      'session.id': SUMMARIES_VIEWS_SESSIONS.checkout,
      'app.screen.name': SUMMARIES_VIEWS_SCREEN,
      ...attributes,
    },
  });
  return [
    log(2 * MINUTE_MS, 'exception', { 'exception.type': 'java.io.IOException' }),
    log(2 * MINUTE_MS + SECOND_MS, 'exception', { 'exception.type': 'java.io.IOException' }),
    log(3 * MINUTE_MS, 'app.crash', { 'exception.type': 'java.lang.IllegalStateException' }),
    // At one time, so the three visits fall in one bucket of the rendering charts
    ...[0, 1, 2].map((i) =>
      log(4 * MINUTE_MS, 'elastic.app.screen.rendering', {
        'elastic.app.screen.frame.count': 600,
        'elastic.app.screen.frame.slow.count': 30,
        'elastic.app.screen.frame.frozen.count': i === 0 ? 2 : 0,
      })
    ),
  ];
};

const viewsSpans = (startMs: number) => {
  const load = (
    sessionId: string,
    installation: string,
    screenName: string,
    index: number,
    durationMs: number
  ) => ({
    '@timestamp': new Date(startMs + MINUTE_MS + index * SECOND_MS).toISOString(),
    name: 'elastic.app.screen.load',
    kind: 'Internal',
    trace_id: `${index}`.padStart(32, screenName === 'Cart' ? 'c' : 'a'),
    span_id: `${index}`.padStart(16, screenName === 'Cart' ? 'c' : 'a'),
    duration: durationMs * 1_000_000,
    resource: viewsResource(installation),
    attributes: { 'session.id': sessionId, 'app.screen.name': screenName },
  });
  return [
    ...Array.from({ length: SUMMARIES_VIEWS_CHECKOUT_LOADS }, (_, i) =>
      load(
        SUMMARIES_VIEWS_SESSIONS.checkout,
        'dx-summaries-views-install-checkout',
        SUMMARIES_VIEWS_SCREEN,
        i,
        1500
      )
    ),
    ...Array.from({ length: SUMMARIES_VIEWS_CART_LOADS }, (_, i) =>
      load(SUMMARIES_VIEWS_SESSIONS.cart, 'dx-summaries-views-install-cart', 'Cart', i, 300)
    ),
  ];
};

/** Every application of `indexMobileSummariesFixture`. */
export const SUMMARIES_SERVICES = [
  SUMMARIES_APP,
  SUMMARIES_BUSY_APP,
  SUMMARIES_FINGERPRINTS_APP,
  SUMMARIES_FILTERS_APP,
  SUMMARIES_VIEWS_APP,
];

/** Removes the raw events `indexMobileSummariesFixture` writes. */
export const deleteMobileSummariesEvents = async (esClient: EsClient): Promise<void> => {
  await esClient.deleteByQuery({
    index: [LOGS_INDEX, TRACES_INDEX],
    query: { terms: { 'resource.attributes.service.name': SUMMARIES_SERVICES } },
    refresh: true,
    ignore_unavailable: true,
  });
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const internalRequest = { headers: { 'x-elastic-internal-origin': 'kibana' } };

/** Which platforms' sessions setup `indexMobileSummariesFixture` creates, for its cleanup. */
export interface MobileSummariesSetup {
  createdBrowser: boolean;
  createdMobile: boolean;
}

/** Reads which platforms are not set up yet, before `indexMobileSummariesFixture` sets them up. */
export const getMobileSummariesSetup = async (
  kbnClient: KbnClient
): Promise<MobileSummariesSetup> => {
  const { data } = await kbnClient.request<SessionsStatusResponse>({
    ...internalRequest,
    method: 'GET',
    path: '/internal/digital_experience/sessions/status',
  });
  return { createdBrowser: !data.installed, createdMobile: !data.mobile.installed };
};

/** Whether every application of `indexMobileSummariesFixture` has a session summary yet. */
const hasFixtureSummaries = async (esClient: EsClient): Promise<boolean> => {
  const response = await esClient.search({
    index: MOBILE_SESSIONS_READ_PATTERN,
    size: 0,
    query: { terms: { 'service.name': SUMMARIES_SERVICES } },
    aggs: { services: { terms: { field: 'service.name', size: SUMMARIES_SERVICES.length } } },
    ignore_unavailable: true,
    allow_no_indices: true,
  });
  const services = response.aggregations?.services as { buckets: unknown[] } | undefined;
  return services?.buckets.length === SUMMARIES_SERVICES.length;
};

/**
 * Writes the raw events a few hours back, sets the sessions up and runs the mobile summaries task
 * until it has summarized them, resolving to when the first session starts. The mobile sessions
 * must not be set up before it: their task would have run past the events.
 */
export const indexMobileSummariesFixture = async (
  esClient: EsClient,
  kbnClient: KbnClient
): Promise<number> => {
  const startMs = Date.now() - 3 * HOUR_MS;
  await deleteMobileSummariesEvents(esClient);
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: [
      ...[...summariesEvents(startMs), ...viewsEvents(startMs)].flatMap((document) => [
        { create: { _index: LOGS_INDEX } },
        document,
      ]),
      ...[...summariesSpans(startMs), ...viewsSpans(startMs)].flatMap((document) => [
        { create: { _index: TRACES_INDEX } },
        document,
      ]),
    ],
  });
  if (errors) {
    throw new Error(`Could not ingest the mobile summaries events: ${JSON.stringify(items)}`);
  }
  // A task set up before has run past the events, and resetting it would rebuild every other
  // application's summaries, so the fixture needs servers where no one set mobile sessions up yet.
  const { createdMobile } = await getMobileSummariesSetup(kbnClient);
  if (!createdMobile) {
    throw new Error(
      'Mobile sessions were already set up, so their task has run past the fixture events: run these tests on servers without them'
    );
  }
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
      if (await hasFixtureSummaries(esClient)) {
        return startMs;
      }
    }
    await sleep(SUMMARIZE_POLL_MS);
  }
  throw new Error('The mobile summaries were not built in time');
};

/**
 * Removes the raw events and summaries of `indexMobileSummariesFixture`, and the parts of the
 * sessions setup it created; without `setup`, as when reading it failed, only the data.
 */
export const deleteMobileSummariesFixture = async (
  esClient: EsClient,
  kbnClient: KbnClient,
  setup?: MobileSummariesSetup
): Promise<void> => {
  const { createdBrowser = false, createdMobile = false } = setup ?? {};
  await removeSessionsTask(kbnClient, [
    ...(createdBrowser ? [SESSIONS_TASK_ID] : []),
    ...(createdMobile ? [MOBILE_SESSIONS_TASK_ID] : []),
    ...(createdBrowser && createdMobile ? [SESSIONS_RETENTION_TASK_ID] : []),
  ]);
  await esClient.deleteByQuery({
    index: [MOBILE_SESSIONS_INDEX_PATTERN, MOBILE_CRASH_GROUPS_INDEX_PATTERN],
    query: { terms: { 'service.name': SUMMARIES_SERVICES } },
    refresh: true,
    ignore_unavailable: true,
    allow_no_indices: true,
  });
  await deleteMobileSummariesEvents(esClient);
  await deleteSessionsIndices(esClient, [
    ...(createdBrowser ? [SESSIONS_INDEX_PATTERN] : []),
    ...(createdMobile ? [MOBILE_SESSIONS_INDEX_PATTERN, MOBILE_CRASH_GROUPS_INDEX_PATTERN] : []),
  ]);
  await deleteSessionsTemplate(esClient, [
    ...(createdBrowser ? [SESSIONS_INDEX_TEMPLATE_NAME] : []),
    ...(createdMobile
      ? [MOBILE_SESSIONS_INDEX_TEMPLATE_NAME, MOBILE_CRASH_GROUPS_INDEX_TEMPLATE_NAME]
      : []),
  ]);
};

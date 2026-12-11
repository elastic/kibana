/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-oblt';
import { CRASH_FINGERPRINT_CASES } from '../../../../common/mobile/crash_fingerprint.test_helpers';

type Stream = 'logs' | 'traces';

/**
 * The namespace of each Scout config's own data streams, so one config's teardown never deletes
 * the data of another running on the same cluster.
 */
export const CRASH_DATA_NAMESPACES = { api: 'scoutcrashesapi', ui: 'scoutcrashesui' } as const;
type CrashDataNamespace = (typeof CRASH_DATA_NAMESPACES)[keyof typeof CRASH_DATA_NAMESPACES];

const dataStream = (stream: Stream, namespace: CrashDataNamespace): string =>
  `${stream}-generic.otel-${namespace}`;

/** Applications of their own, so the other mobile fixtures' counts stay as they are. */
export const CRASH_APPS = {
  android: 'scout-crashes-android',
  ios: 'scout-crashes-ios',
  iosRelease: 'scout-crashes-ios-release',
  lateHistory: 'scout-crashes-late-history',
  fingerprints: 'scout-crash-fingerprints',
  breakdowns: 'scout-crash-breakdowns',
} as const;

/** The device models of the breakdown group's crashes, one each; two more crashes have none. */
export const BREAKDOWN_DEVICE_MODELS = [
  'Model A',
  'Model B',
  'Model C',
  'Model D',
  'Model E',
  'Model F',
  'Model G',
] as const;

const at = (time: string) => `2021-01-18T${time}.000Z`;

const jvmTrace = (type: string, frame: string, line: number) =>
  [
    `${type}: crashed`,
    `\tat ${frame}(MainActivity.kt:${line})`,
    '\tat android.os.Looper.loop(Looper.java:294)',
  ].join('\n');

interface Crash {
  serviceName: string;
  osName: 'Android' | 'iOS';
  version: string;
  installationId: string;
  sessionId?: string;
  /** When the SDK sent it: EDOT iOS sends a crash on the next launch. */
  timestamp: string;
  /** When the SDK observed it, when not when it was sent: EDOT iOS sets the crash's time. */
  observedTimestamp?: string;
  /** EDOT iOS with legacy names sends `crash`. */
  eventName?: 'app.crash' | 'crash';
  type?: string;
  message?: string;
  stacktrace?: string;
  source?: string;
  /** `elastic.error.kind`, which picks a freeze's frame rules. */
  errorKind?: string;
  storedFingerprint?: string;
  /** Unset for a crash whose resource has no device model. */
  deviceModel?: string;
  environment?: string;
  osVersion: string;
}

const android = {
  serviceName: CRASH_APPS.android,
  osName: 'Android',
} as const;

/** The release and OS the delayed iOS crash happened on, before the updates that sent it. */
export const IOS_CRASHED_RELEASE = '8.4.0';
export const IOS_CRASHED_OS_VERSION = '16.7.8';
/** The environment of the iOS crash sent after the range. */
export const IOS_LATE_CRASH_ENVIRONMENT = 'production';

const ios = {
  serviceName: CRASH_APPS.ios,
  osName: 'iOS',
  version: '8.5.0',
  deviceModel: 'iPhone13,2',
  osVersion: '17.6.1',
  type: 'SIGSEGV',
  message: 'SEGV_MAPERR',
} as const;

const CRASHES: Crash[] = [
  // A device stuck in a crash loop on the older release: 4 events, 1 user.
  ...['05:00', '06:00', '07:00', '08:00'].map((time) => ({
    ...android,
    version: '4.1.0',
    installationId: 'crash-loop-device',
    sessionId: 'crash-loop-session',
    timestamp: at(`12:${time}`),
    type: 'java.lang.IllegalStateException',
    message: 'Fragment not attached to an activity.',
    stacktrace: jvmTrace('java.lang.IllegalStateException', 'com.example.Settings.onAttach', 42),
    deviceModel: 'SM-A145R',
    osVersion: '13',
  })),
  // A crash only the newest release has, on 3 devices, at different lines of the same frames.
  ...[
    { time: '20:00', line: 88, deviceModel: 'Pixel 8', osVersion: '15' },
    { time: '30:00', line: 91, deviceModel: 'Pixel 8', osVersion: '15' },
    { time: '40:00', line: 88, deviceModel: 'SM-S911B', osVersion: '14' },
  ].map(({ time, line, deviceModel, osVersion }, index) => ({
    ...android,
    version: '4.2.0',
    installationId: `crash-npe-device-${index + 1}`,
    sessionId: `crash-npe-session-${index + 1}`,
    timestamp: at(`12:${time}`),
    type: 'java.lang.NullPointerException',
    message: 'TrackRecorder is null',
    stacktrace: jvmTrace(
      'java.lang.NullPointerException',
      'com.example.MainActivity.onResume',
      line
    ),
    deviceModel,
    osVersion,
  })),
  // A crash both releases have: the older release's before the range but in the lookback, so it is
  // not new, even with the newest release picked.
  ...[
    { time: '11:30:00', version: '4.1.0' },
    { time: '12:45:00', version: '4.2.0' },
  ].map(({ time, version }) => ({
    ...android,
    version,
    installationId: 'crash-recurring-device',
    sessionId: `crash-recurring-session-${version}`,
    timestamp: at(time),
    type: 'java.lang.IllegalArgumentException',
    message: 'Invalid route id: null',
    stacktrace: jvmTrace('java.lang.IllegalArgumentException', 'com.example.RouteLoader.load', 17),
    deviceModel: 'Pixel 8',
    osVersion: '15',
  })),
  // The same iOS crash with different load addresses: sent on the next launch with the legacy
  // name, sent after the range ended, and without a session.
  {
    ...ios,
    installationId: 'crash-ios-device-1',
    sessionId: 'CRASH-IOS-SESSION-1',
    eventName: 'crash',
    timestamp: at('12:50:00'),
    observedTimestamp: at('12:15:00'),
    stacktrace: CRASH_FINGERPRINT_CASES.iosLaunchA.stacktrace,
  },
  // Crashed on the older release and OS, and sent after both were updated: its resource has the
  // new ones, its report the ones that crashed. The only crash of its environment, sent after the
  // range: the pickers still offer it.
  {
    ...ios,
    installationId: 'crash-ios-device-2',
    sessionId: 'CRASH-IOS-SESSION-2',
    environment: IOS_LATE_CRASH_ENVIRONMENT,
    timestamp: at('13:20:00'),
    observedTimestamp: at('12:55:00'),
    stacktrace: CRASH_FINGERPRINT_CASES.iosLaunchB.stacktrace
      .replace(
        `Version:         ${ios.version} (850)`,
        `Version:         ${IOS_CRASHED_RELEASE} (840)`
      )
      .replace(
        `OS Version:      iPhone OS ${ios.osVersion} (21G93)`,
        `OS Version:      iPhone OS ${IOS_CRASHED_OS_VERSION} (20H343)`
      ),
  },
  {
    ...ios,
    installationId: 'crash-ios-device-2',
    timestamp: at('12:35:00'),
    observedTimestamp: at('12:35:00'),
    stacktrace: CRASH_FINGERPRINT_CASES.iosLaunchA.stacktrace,
  },
  // Sent in the range, but it happened before: not one of the range's crashes.
  {
    ...ios,
    installationId: 'crash-ios-device-3',
    sessionId: 'CRASH-IOS-SESSION-3',
    timestamp: at('12:10:00'),
    observedTimestamp: at('11:30:00'),
    stacktrace: CRASH_FINGERPRINT_CASES.iosLaunchB.stacktrace,
  },
  // Sent in the range two days after it happened: in no crash count, as in no session summary.
  {
    ...ios,
    installationId: 'crash-ios-device-4',
    timestamp: at('12:40:00'),
    observedTimestamp: '2021-01-16T12:40:00.000Z',
    type: 'SIGABRT',
    message: 'abort',
  },
  // The newest release's only crash, and iOS reports sent after the range: one of 8.5.0 by 9.0.0,
  // and one by 9.1.0 without a `Version:` line, of no release. 8.5.0 is still the newest release
  // that ran in the range.
  {
    ...ios,
    serviceName: CRASH_APPS.iosRelease,
    installationId: 'crash-release-device-1',
    timestamp: at('12:30:00'),
    type: 'NSInvalidArgumentException',
    message: 'unrecognized selector sent to instance',
  },
  {
    ...ios,
    serviceName: CRASH_APPS.iosRelease,
    version: '9.0.0',
    installationId: 'crash-release-device-2',
    timestamp: at('13:20:00'),
    observedTimestamp: at('12:50:00'),
    stacktrace: CRASH_FINGERPRINT_CASES.iosLaunchA.stacktrace,
  },
  {
    ...ios,
    serviceName: CRASH_APPS.iosRelease,
    version: '9.1.0',
    installationId: 'crash-release-device-3',
    timestamp: at('13:25:00'),
    observedTimestamp: at('12:52:00'),
    stacktrace: CRASH_FINGERPRINT_CASES.iosLaunchA.stacktrace.replace(/^Version:.*\n/m, ''),
  },
  // A crash on the older release sent in the range two days after it happened, then on time on the
  // newest: counted once, but the group crashed on both releases, first two days earlier.
  ...[
    { version: '1.0.0', timestamp: at('12:10:00'), observedTimestamp: '2021-01-16T12:10:00.000Z' },
    { version: '2.0.0', timestamp: at('12:20:00') },
  ].map((crash, index) => ({
    ...android,
    ...crash,
    serviceName: CRASH_APPS.lateHistory,
    installationId: `crash-late-history-device-${index + 1}`,
    type: 'java.lang.IllegalStateException',
    message: 'Player already released',
    stacktrace: jvmTrace('java.lang.IllegalStateException', 'com.example.Player.play', 12),
    deviceModel: 'Pixel 8',
    osVersion: '15',
  })),
  // More device models than a breakdown shows, and two crashes without one, which rank first and
  // take a row: "Other" must count both, and the top must still be five models.
  // The first has the zero observed time an exporter can leave: still a crash of the range.
  ...[...BREAKDOWN_DEVICE_MODELS, undefined, undefined].map((deviceModel, index) => ({
    ...(index === 0 ? { observedTimestamp: '1970-01-01T00:00:00.000Z' } : {}),
    serviceName: CRASH_APPS.breakdowns,
    osName: 'Android' as const,
    version: '1.0.0',
    installationId: `crash-breakdown-device-${index}`,
    timestamp: at(`12:${String(30 + index).padStart(2, '0')}:00`),
    type: 'java.lang.NullPointerException',
    message: 'crashed',
    stacktrace: jvmTrace('java.lang.NullPointerException', 'com.example.Breakdown.run', 1),
    deviceModel,
    osVersion: '15',
  })),
  // The fingerprint's golden cases, one device and session each.
  ...Object.entries(CRASH_FINGERPRINT_CASES).map(([name, crash], index) => ({
    serviceName: CRASH_APPS.fingerprints,
    osName: 'Android' as const,
    version: '1.0.0',
    installationId: `crash-case-${name}`,
    sessionId: `crash-case-${name}`,
    timestamp: at(`12:${String(10 + index).padStart(2, '0')}:00`),
    deviceModel: 'Pixel 8',
    osVersion: '15',
    ...crash,
  })),
];

/** The NPE's latest crash, whose session the detail lists before it. */
export const NPE_LATEST_SESSION = 'crash-npe-session-3';

const npeSession = {
  'service.name': CRASH_APPS.android,
  'service.version': '4.2.0',
  'os.name': 'Android',
};

/** The request just before the NPE's latest crash, which the fixture sends three times. */
const NPE_POST = {
  '@timestamp': at('12:39:55'),
  name: 'POST',
  kind: 'Client',
  trace_id: 'c'.repeat(32),
  span_id: 'c'.repeat(15) + '2',
  duration: 420_000_000,
  attributes: {
    'session.id': NPE_LATEST_SESSION,
    'app.screen.name': 'Map',
    'http.request.method': 'POST',
    'url.full': 'https://api.example.com/tracks?id=7',
    'http.response.status_code': 503,
  },
};
const NPE_POST_ID = 'dx-mobile-crash-npe-post';

/**
 * Events of the NPE's latest session and of another session of the app, and of the iOS session in
 * uppercase, as EDOT iOS writes its id, and in lowercase.
 */
const SESSION_EVENTS: Array<{
  stream: Stream;
  resource: Record<string, string>;
  /** Set where a copy must keep the document id. */
  id?: string;
  /** Indexed after the traces data stream rolls over, so into another of its backing indices. */
  afterRollover?: boolean;
  document: Record<string, unknown>;
}> = [
  {
    stream: 'traces',
    resource: npeSession,
    document: {
      '@timestamp': at('12:39:50'),
      name: 'elastic.app.screen.load',
      kind: 'Internal',
      trace_id: 'c'.repeat(32),
      span_id: 'c'.repeat(15) + '1',
      duration: 50_000_000,
      attributes: { 'session.id': NPE_LATEST_SESSION, 'app.screen.name': 'Map' },
    },
  },
  { stream: 'traces', resource: npeSession, id: NPE_POST_ID, document: NPE_POST },
  // The same request span sent again, as an SDK retrying an export does: listed once, whether the
  // copy is another document of the same index, or has the same document id in another index.
  { stream: 'traces', resource: npeSession, document: NPE_POST },
  {
    stream: 'traces',
    resource: npeSession,
    id: NPE_POST_ID,
    afterRollover: true,
    document: NPE_POST,
  },
  // Another request, in another trace, whose span id happens to be the same: listed too.
  {
    stream: 'traces',
    resource: npeSession,
    document: {
      '@timestamp': at('12:39:57'),
      name: 'GET',
      kind: 'Client',
      trace_id: 'f'.repeat(32),
      span_id: 'c'.repeat(15) + '2',
      duration: 80_000_000,
      attributes: {
        'session.id': NPE_LATEST_SESSION,
        'app.screen.name': 'Map',
        'http.request.method': 'GET',
        'url.full': 'https://api.example.com/tiles',
        'http.response.status_code': 200,
      },
    },
  },
  {
    stream: 'logs',
    resource: npeSession,
    document: {
      '@timestamp': at('12:39:58'),
      event_name: 'app.widget.click',
      attributes: {
        'session.id': NPE_LATEST_SESSION,
        'app.screen.name': 'Map',
        'app.widget.name': 'Start recording',
      },
    },
  },
  // Another user's tap just before the crash, in the same app: never listed in this session.
  {
    stream: 'logs',
    resource: npeSession,
    document: {
      '@timestamp': at('12:39:59'),
      event_name: 'app.widget.click',
      attributes: { 'session.id': 'crash-npe-session-2', 'app.widget.name': 'Another session' },
    },
  },
  // After the crash: never listed before it.
  {
    stream: 'logs',
    resource: npeSession,
    document: {
      '@timestamp': at('12:41:00'),
      event_name: 'app.widget.click',
      attributes: { 'session.id': NPE_LATEST_SESSION, 'app.widget.name': 'Retry' },
    },
  },
  // A crash-free session on a separate installation, so the crash-loop app's rates stay below 100%.
  {
    stream: 'logs',
    resource: { ...npeSession, 'app.installation.id': 'crash-free-device' },
    document: {
      '@timestamp': at('12:25:00'),
      event_name: 'app.widget.click',
      attributes: { 'session.id': 'crash-free-session', 'app.widget.name': 'Explore' },
    },
  },
  {
    stream: 'traces',
    resource: { 'service.name': CRASH_APPS.ios, 'service.version': '8.5.0', 'os.name': 'iOS' },
    document: {
      '@timestamp': at('12:54:50'),
      name: 'Transfer - view appearing',
      kind: 'Client',
      scope: { name: 'UIViewController' },
      trace_id: 'd'.repeat(32),
      span_id: 'd'.repeat(16),
      duration: 57_000_000,
      attributes: { 'session.id': 'CRASH-IOS-SESSION-2' },
    },
  },
  // The same iOS session with its id in lowercase, as an SDK that doesn't uppercase it writes it.
  {
    stream: 'traces',
    resource: { 'service.name': CRASH_APPS.ios, 'service.version': '8.5.0', 'os.name': 'iOS' },
    document: {
      '@timestamp': at('12:54:40'),
      name: 'Accounts - view appearing',
      kind: 'Client',
      scope: { name: 'UIViewController' },
      trace_id: 'e'.repeat(32),
      span_id: 'e'.repeat(16),
      duration: 57_000_000,
      attributes: { 'session.id': 'crash-ios-session-2' },
    },
  },
  // OSLog levels without a severity number: a fault is listed, an info log isn't.
  ...[
    { time: '12:54:45', severity: 'FAULT', body: 'Keychain read failed' },
    { time: '12:54:47', severity: 'INFO', body: 'Transfer form shown' },
  ].map(({ time, severity, body }) => ({
    stream: 'logs' as const,
    resource: { 'service.name': CRASH_APPS.ios, 'service.version': '8.5.0', 'os.name': 'iOS' },
    document: {
      '@timestamp': at(time),
      severity_text: severity,
      body: { text: body },
      attributes: { 'session.id': 'CRASH-IOS-SESSION-2' },
    },
  })),
  // The launch of 9.0.0 that sent the late iOS report, after the range.
  {
    stream: 'traces',
    resource: {
      'service.name': CRASH_APPS.iosRelease,
      'service.version': '9.0.0',
      'os.name': 'iOS',
    },
    document: {
      '@timestamp': at('13:30:00'),
      name: 'Accounts - view appearing',
      kind: 'Client',
      scope: { name: 'UIViewController' },
      trace_id: 'a'.repeat(32),
      span_id: 'a'.repeat(16),
      duration: 57_000_000,
      attributes: { 'session.id': 'CRASH-RELEASE-SESSION-2' },
    },
  },
];

const mobileResource = (attributes: Record<string, string>, osName: string) => ({
  'telemetry.distro.name': 'elastic',
  'telemetry.sdk.name': 'opentelemetry',
  'telemetry.sdk.language': osName === 'iOS' ? 'swift' : 'java',
  ...attributes,
});

const documents = [
  ...CRASHES.map((crash, index) => ({
    id: `dx-mobile-crash-${index}`,
    stream: 'logs' as const,
    afterRollover: false,
    document: {
      '@timestamp': crash.timestamp,
      // OTel sets it on every log record; EDOT iOS to the crash's time, before it is sent.
      observed_timestamp: crash.observedTimestamp ?? crash.timestamp,
      event_name: crash.eventName ?? 'app.crash',
      resource: {
        attributes: mobileResource(
          {
            'service.name': crash.serviceName,
            'service.version': crash.version,
            'os.name': crash.osName,
            'os.version': crash.osVersion,
            ...(crash.deviceModel ? { 'device.model.identifier': crash.deviceModel } : {}),
            ...(crash.environment ? { 'deployment.environment.name': crash.environment } : {}),
            'app.installation.id': crash.installationId,
          },
          crash.osName
        ),
      },
      attributes: {
        ...(crash.sessionId ? { 'session.id': crash.sessionId } : {}),
        ...(crash.type ? { 'exception.type': crash.type } : {}),
        ...(crash.message ? { 'exception.message': crash.message } : {}),
        ...(crash.stacktrace ? { 'exception.stacktrace': crash.stacktrace } : {}),
        ...(crash.source ? { 'elastic.exception.source': crash.source } : {}),
        ...(crash.errorKind ? { 'elastic.error.kind': crash.errorKind } : {}),
        ...(crash.storedFingerprint
          ? { 'elastic.error.grouping_key': crash.storedFingerprint }
          : {}),
      },
    },
  })),
  ...SESSION_EVENTS.map(({ stream, resource, id, afterRollover = false, document }, position) => ({
    id: id ?? `dx-mobile-crash-session-${position}`,
    stream,
    afterRollover,
    document: {
      ...document,
      resource: { attributes: mobileResource(resource, resource['os.name']) },
    },
  })),
];

/**
 * Deletes the namespace's data streams with their backing indices, so a run that was interrupted
 * leaves nothing behind.
 */
export const deleteMobileCrashData = async (
  esClient: EsClient,
  namespace: CrashDataNamespace
): Promise<void> => {
  await esClient.indices.deleteDataStream(
    { name: [dataStream('logs', namespace), dataStream('traces', namespace)] },
    { ignore: [404] }
  );
};

const indexDocuments = async (
  esClient: EsClient,
  namespace: CrashDataNamespace,
  batch: typeof documents
): Promise<void> => {
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: batch.flatMap(({ id, stream, document }) => [
      { create: { _index: dataStream(stream, namespace), _id: id } },
      document,
    ]),
  });
  const failure = items.find((item) => item.create?.error);
  if (errors && failure) {
    throw new Error(`Could not ingest the mobile crash data: ${JSON.stringify(failure)}`);
  }
};

/**
 * Indexes the crash documents, replacing what an interrupted run left behind. The traces data
 * stream rolls over before the copy of a span is indexed, so the copy keeps its document id in
 * another backing index, as a retried export can.
 */
export const ingestMobileCrashData = async (
  esClient: EsClient,
  namespace: CrashDataNamespace
): Promise<void> => {
  // Data streams only accept `create`, which would keep a leftover document's old body.
  await deleteMobileCrashData(esClient, namespace);
  await indexDocuments(
    esClient,
    namespace,
    documents.filter(({ afterRollover }) => !afterRollover)
  );
  await esClient.indices.rollover({ alias: dataStream('traces', namespace) });
  await indexDocuments(
    esClient,
    namespace,
    documents.filter(({ afterRollover }) => afterRollover)
  );
};

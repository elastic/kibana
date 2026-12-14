/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, type ApiClientFixture, type EsClient, type KbnClient } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import {
  MOBILE_CRASH_GROUPS_INDEX_PATTERN,
  MOBILE_REQUESTS_INDEX_PATTERN,
  MOBILE_REQUESTS_TASK_ID,
  MOBILE_SESSIONS_INDEX_PATTERN,
  MOBILE_SESSIONS_TASK_ID,
  type SessionsStatusResponse,
} from '../../../../common/sessions';
import { deleteSessionsData } from '../../common/fixtures/sessions_data';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

const { COMMON_HEADERS, SESSIONS_ENABLE_PATH } = testData;

const STATUS_PATH = 'internal/digital_experience/sessions/status';
const LOGS_INDEX = 'logs-generic.otel-default';
const TRACES_INDEX = 'traces-generic.otel-default';

/** Applications and an environment no other suite uses, so their summaries are exactly these. */
const IOS_APP = 'dx-mobile-contract-ios';
const ANDROID_APP = 'dx-mobile-contract-android';
const UPSTREAM_ANDROID_APP = 'dx-mobile-contract-android-upstream';
const BACKEND_APP = 'dx-mobile-contract-backend';
const BROWSER_APP = 'dx-mobile-contract-browser';
const URLS_APP = 'dx-mobile-contract-urls';
const APPS = [IOS_APP, ANDROID_APP, UPSTREAM_ANDROID_APP, BACKEND_APP, BROWSER_APP, URLS_APP];
const ENVIRONMENT = 'dx-mobile-contract-env';
const IOS_SESSION = 'DX-MOBILE-IOS-SESSION-1';
const ANDROID_SESSION = 'dx-mobile-android-session-1';
const UPSTREAM_ANDROID_SESSION = 'dx-mobile-android-upstream-session-1';
const CRASHING_SESSION = 'dx-mobile-android-crashing-session-1';
const BACKEND_SESSION = 'dx-mobile-backend-session-1';
const BROWSER_SESSION = 'dx-mobile-browser-session-1';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** The task is run with `run_soon`, so summarizing takes seconds, not minutes. */
const SUMMARIZE_TIMEOUT_MS = 90_000;
const POLL_MS = 2_000;

const iosResource = {
  attributes: {
    'service.name': IOS_APP,
    'service.version': '2.3.0',
    'app.build_id': '230',
    'app.installation.id': 'DX-MOBILE-IOS-INSTALL-1',
    'telemetry.sdk.name': 'iOS',
    'telemetry.sdk.language': 'swift',
    'deployment.environment.name': ENVIRONMENT,
    'device.model.identifier': 'iPhone15,2',
    'device.manufacturer': 'Apple',
    'os.name': 'iOS',
    'os.version': '18.1',
  },
};

/** The next launch, which sends the crash: the app and the OS were updated in between. */
const relaunchedIosResource = {
  attributes: {
    ...iosResource.attributes,
    'service.version': '2.4.0',
    'app.build_id': '240',
    'os.version': '18.2',
  },
};

const androidResource = {
  attributes: {
    'service.name': ANDROID_APP,
    'service.version': '5.0.1',
    'app.installation.id': 'dx-mobile-android-install-1',
    'telemetry.sdk.name': 'android',
    // As any Java backend's: the task tells them apart by the SDK name.
    'telemetry.sdk.language': 'java',
    'deployment.environment.name': ENVIRONMENT,
    'device.model.identifier': 'Pixel 8',
    'device.manufacturer': 'Google',
    'os.name': 'Android',
    'os.version': '15',
  },
};

/** EDOT Android once it reports the upstream SDK name, identifying itself by its distro. */
const upstreamAndroidResource = {
  attributes: {
    ...androidResource.attributes,
    'service.name': UPSTREAM_ANDROID_APP,
    'telemetry.sdk.name': 'opentelemetry',
    'telemetry.distro.name': 'elastic',
  },
};

/** An EDOT Java service: the Elastic distro too, but not a mobile OS. */
const backendResource = {
  attributes: {
    'service.name': BACKEND_APP,
    'telemetry.sdk.name': 'opentelemetry',
    'telemetry.sdk.language': 'java',
    'telemetry.distro.name': 'elastic',
    'os.name': 'Linux',
    'deployment.environment.name': ENVIRONMENT,
  },
};

/** EDOT Browser in Safari on an iPhone: the Elastic distro and a mobile OS, but not an app. */
const browserResource = {
  attributes: {
    'service.name': BROWSER_APP,
    'telemetry.sdk.name': 'opentelemetry',
    'telemetry.sdk.language': 'webjs',
    'telemetry.distro.name': 'elastic',
    'os.name': 'iOS',
    'deployment.environment.name': ENVIRONMENT,
  },
};

/** The crashes of one group: the same type and frames. */
const CRASH_ATTRIBUTES = {
  'exception.type': 'java.lang.IllegalStateException',
  'exception.message': 'boom',
  'exception.stacktrace':
    'java.lang.IllegalStateException: boom\n\tat com.example.Feed.load(Feed.java:42)',
};

/**
 * Three mobile sessions, a backend one and a browser one. The iOS session has two screen views, a
 * tap, two requests (a success and a 503) and a crash sent five minutes after it happened by the
 * next launch, as EDOT iOS does, with that launch's newer app and OS. The Android one has two taps
 * and a crash sent two days late, which is left out. The upstream Android one has a tap.
 */
const buildEvents = (startMs: number) => {
  const at = (offsetMs: number) => new Date(startMs + offsetMs).toISOString();
  const log = (
    resource: { attributes: Record<string, string> },
    sessionId: string,
    offsetMs: number,
    eventName: string,
    attributes: Record<string, unknown> = {},
    observedOffsetMs?: number
  ) => ({
    '@timestamp': at(offsetMs),
    ...(observedOffsetMs === undefined ? {} : { observed_timestamp: at(observedOffsetMs) }),
    event_name: eventName,
    resource,
    attributes: { 'session.id': sessionId, ...attributes },
  });
  let spans = 0;
  const span = (offsetMs: number, fields: Record<string, unknown>) => {
    spans += 1;
    const id = String(spans).padStart(16, '0');
    return {
      '@timestamp': at(offsetMs),
      trace_id: `${id}${id}`,
      span_id: id,
      duration: 10_000_000,
      resource: iosResource,
      ...fields,
      attributes: { 'session.id': IOS_SESSION, ...(fields.attributes as object) },
    };
  };
  const screenView = (offsetMs: number, name: string) =>
    span(offsetMs, { kind: 'Internal', name, scope: { name: 'UIViewController' }, attributes: {} });
  const request = (offsetMs: number, statusCode: number) =>
    span(offsetMs, {
      kind: 'Client',
      name: 'GET',
      attributes: {
        'http.request.method': 'GET',
        'url.full': 'https://api.example.com/cart',
        'http.response.status_code': statusCode,
      },
      status: { code: statusCode >= 500 ? 'Error' : 'Unset' },
    });

  return {
    logs: [
      log(iosResource, IOS_SESSION, 10 * SECOND_MS, 'app.widget.click', {
        'user.email': 'ana@example.com',
        'network.connection.type': 'wifi',
        'client.geo.country_iso_code': 'NL',
        'client.geo.city_name': 'Amsterdam',
      }),
      log(
        relaunchedIosResource,
        IOS_SESSION,
        5 * MINUTE_MS,
        'app.crash',
        { 'network.connection.type': 'cell' },
        40 * SECOND_MS
      ),
      log(androidResource, ANDROID_SESSION, 0, 'app.widget.click', {
        'network.connection.type': 'cell',
      }),
      log(androidResource, ANDROID_SESSION, 15 * SECOND_MS, 'app.widget.click'),
      log(androidResource, ANDROID_SESSION, 5 * SECOND_MS, 'elastic.app.start', {
        'start.type': 'cold',
        'elastic.app.start.duration': 800,
      }),
      log(androidResource, ANDROID_SESSION, 12 * SECOND_MS, 'elastic.error', {
        'elastic.error.kind': 'anr',
        'elastic.error.user_perceived': true,
      }),
      log(
        androidResource,
        ANDROID_SESSION,
        30 * SECOND_MS,
        'app.crash',
        {},
        30 * SECOND_MS - 2 * DAY_MS
      ),
      log(androidResource, CRASHING_SESSION, 0, 'app.widget.click'),
      log(androidResource, CRASHING_SESSION, 10 * SECOND_MS, 'app.crash', CRASH_ATTRIBUTES),
      log(androidResource, CRASHING_SESSION, 20 * SECOND_MS, 'app.crash', CRASH_ATTRIBUTES),
      log(androidResource, CRASHING_SESSION, 30 * SECOND_MS, 'elastic.error', {
        'elastic.error.kind': 'hang',
        'elastic.error.duration': 3000,
        'exception.type': 'Hang',
        'exception.stacktrace': 'Hang\n0 App 0x1 Feed.load + 12',
      }),
      log(upstreamAndroidResource, UPSTREAM_ANDROID_SESSION, 0, 'app.widget.click'),
      log(backendResource, BACKEND_SESSION, 0, 'app.widget.click'),
      log(browserResource, BROWSER_SESSION, 0, 'app.widget.click'),
    ],
    spans: [
      screenView(0, 'CatalogViewController'),
      request(12 * SECOND_MS, 200),
      request(14 * SECOND_MS, 503),
      screenView(20 * SECOND_MS, 'CartViewController'),
    ],
  };
};

/** The `url.full` of requests without `url.path` or `server.address`, and their host and endpoint. */
const URL_CASES = [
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
];

/** An EDOT Android client span per `URL_CASES` entry, without a session so no summary changes. */
const urlSpans = (startMs: number) =>
  URL_CASES.map(({ url }, index) => {
    const id = (0xf000 + index).toString(16).padStart(16, '0');
    return {
      '@timestamp': new Date(startMs + index * SECOND_MS).toISOString(),
      trace_id: `${id}${id}`,
      span_id: id,
      kind: 'Client',
      name: 'GET',
      duration: 10_000_000,
      resource: { attributes: { ...androidResource.attributes, 'service.name': URLS_APP } },
      attributes: {
        'http.request.method': 'GET',
        'url.full': url,
        'http.response.status_code': 200,
      },
    };
  });

const ingestUrlSpans = async (esClient: EsClient, startMs: number) => {
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: urlSpans(startMs).flatMap((document) => [
      { create: { _index: TRACES_INDEX } },
      document,
    ]),
  });
  if (errors) {
    throw new Error(`Could not ingest the requests: ${JSON.stringify(items)}`);
  }
};

/** The host and endpoint of each item, sorted by endpoint, to compare regardless of order. */
const hostsAndEndpointsOf = (
  items: ReadonlyArray<{ host: string | null; endpoint: string | null }>
) =>
  items
    .map(({ host, endpoint }) => ({ host, endpoint }))
    .sort((a, b) => (a.endpoint ?? '').localeCompare(b.endpoint ?? ''));

const ingestEvents = async (esClient: EsClient, startMs: number) => {
  const { logs, spans } = buildEvents(startMs);
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: [
      ...logs.flatMap((document) => [{ create: { _index: LOGS_INDEX } }, document]),
      ...spans.flatMap((document) => [{ create: { _index: TRACES_INDEX } }, document]),
    ],
  });
  if (errors) {
    throw new Error(`Could not ingest the events: ${JSON.stringify(items)}`);
  }
};

const deleteEvents = (esClient: EsClient) =>
  esClient.deleteByQuery({
    index: [LOGS_INDEX, TRACES_INDEX],
    query: { terms: { 'resource.attributes.service.name': APPS } },
    refresh: true,
    ignore_unavailable: true,
  });

/** Runs the mobile summaries task now instead of at its next interval. */
const runMobileSessionsTask = (kbnClient: KbnClient) =>
  kbnClient.request({
    method: 'POST',
    path: `/internal/ftr/task_manager/${encodeURIComponent(MOBILE_SESSIONS_TASK_ID)}/run_soon`,
    headers: { 'x-elastic-internal-origin': 'kibana' },
  });

/** The fields of a request rollup the tests read. */
interface RequestRollup {
  '@timestamp': string;
  count: number;
  with_outcome: number;
  successes: number;
  server_errors: number;
  duration: { sum_ms: number; count: number; histogram: { values: number[]; counts: number[] } };
  slowest_failed: { duration_ms: number; trace_id: string } | null;
  raw_spans: number;
  host: string | null;
  endpoint: string | null;
}

/** Runs the mobile requests task now instead of at its next interval. */
const runMobileRequestsTask = (kbnClient: KbnClient) =>
  kbnClient.request({
    method: 'POST',
    path: `/internal/ftr/task_manager/${encodeURIComponent(MOBILE_REQUESTS_TASK_ID)}/run_soon`,
    headers: { 'x-elastic-internal-origin': 'kibana' },
  });

/** The request rollups of an application, by minute. */
const getRollups = async (esClient: EsClient, serviceName: string) => {
  await esClient.indices.refresh({
    index: MOBILE_REQUESTS_INDEX_PATTERN,
    ignore_unavailable: true,
    allow_no_indices: true,
  });
  const { hits } = await esClient.search<RequestRollup>({
    index: MOBILE_REQUESTS_INDEX_PATTERN,
    ignore_unavailable: true,
    allow_no_indices: true,
    query: { term: { 'service.name': serviceName } },
    sort: [{ '@timestamp': 'asc' }],
  });
  return hits.hits.flatMap(({ _source }) => (_source ? [_source] : []));
};

const getSummary = async (esClient: EsClient, sessionId: string) => {
  const { hits } = await esClient.search<Record<string, unknown>>({
    index: MOBILE_SESSIONS_INDEX_PATTERN,
    ignore_unavailable: true,
    query: { term: { 'session.id': sessionId.toLowerCase() } },
  });
  return hits.hits[0]?._source;
};

const getCrashGroups = async (esClient: EsClient, sessionId: string) => {
  const { hits } = await esClient.search({
    index: MOBILE_CRASH_GROUPS_INDEX_PATTERN,
    ignore_unavailable: true,
    query: { term: { 'session.id': sessionId.toLowerCase() } },
    sort: [{ count: 'desc' }],
  });
  return hits.hits.map(({ _source }) => _source);
};

apiTest.describe(
  'Digital Experience mobile session summaries task',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    let adminHeaders: Record<string, string>;

    const getStatus = async (apiClient: ApiClientFixture) => {
      const response = await apiClient.get(STATUS_PATH, {
        headers: adminHeaders,
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as SessionsStatusResponse;
    };

    apiTest.beforeAll(async ({ apiServices, esClient, kbnClient, samlAuth }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
      await deleteSessionsData(esClient, kbnClient);
      await deleteEvents(esClient);
      adminHeaders = {
        ...COMMON_HEADERS,
        ...(await samlAuth.asInteractiveUser('admin')).cookieHeader,
      };
    });

    // Removing the tasks also invalidates their API keys.
    apiTest.afterAll(async ({ apiServices, esClient, kbnClient }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
      await deleteSessionsData(esClient, kbnClient);
      await deleteEvents(esClient);
    });

    apiTest(
      'summarizes EDOT iOS and EDOT Android sessions, with late crashes at their time',
      async ({ apiClient, esClient, kbnClient }) => {
        apiTest.setTimeout(3 * SUMMARIZE_TIMEOUT_MS);
        // Far enough back that the crash sent five minutes later is past the sync delay too.
        const startMs = Date.now() - 20 * MINUTE_MS;
        const at = (offsetMs: number) => new Date(startMs + offsetMs).toISOString();
        await ingestEvents(esClient, startMs);

        const response = await apiClient.post(SESSIONS_ENABLE_PATH, {
          headers: adminHeaders,
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
        expect((response.body as SessionsStatusResponse).mobile).toMatchObject({
          installed: true,
          apiKeyInvalid: false,
        });

        // A summary can show up from a window that ends between its session's events, so wait
        // until every event is summarized.
        const newestEventMs = startMs + 5 * MINUTE_MS;
        await expect
          .poll(
            async () => {
              await runMobileSessionsTask(kbnClient);
              const { summarizedUntil } = (await getStatus(apiClient)).mobile;
              return summarizedUntil !== null && Date.parse(summarizedUntil) > newestEventMs;
            },
            { timeout: SUMMARIZE_TIMEOUT_MS, intervals: [POLL_MS] }
          )
          .toBe(true);
        await esClient.indices.refresh({
          index: [MOBILE_SESSIONS_INDEX_PATTERN, MOBILE_CRASH_GROUPS_INDEX_PATTERN],
        });

        // The Kibana the summary was built by, which another cluster links back to, depends on
        // where the test Kibana runs.
        const { kibana_url: kibanaUrl, ...summary } =
          (await getSummary(esClient, IOS_SESSION)) ?? {};
        expect(kibanaUrl).toMatch(/^https?:\/\//);
        expect(summary).toStrictEqual({
          session: { id: IOS_SESSION.toLowerCase() },
          service: { name: IOS_APP },
          start_time: at(0),
          // The crash, at the time it happened rather than when it was sent.
          end_time: at(40 * SECOND_MS),
          duration_ms: 40 * SECOND_MS,
          event_count: 6,
          crash_count: 1,
          exception_count: 0,
          native_crash_count: 1,
          anr_count: 0,
          perceived_anr_count: 0,
          hang_count: 0,
          hang_duration_bins: { under_1s: 0, '1s_to_2s': 0, '2s_to_5s': 0, '5s_and_over': 0 },
          hang_thresholds_ms: [],
          app_start: { cold: { sum_ms: 0, count: 0 }, warm: { sum_ms: 0, count: 0 } },
          screen_view_count: 2,
          tap_count: 1,
          http_request_count: 2,
          http_failed_request_count: 1,
          // Two requests of 10 ms each.
          http_request_duration: { sum_ms: 20, count: 2 },
          platform: 'ios',
          environment: ENVIRONMENT,
          user: { key: 'ana@example.com' },
          app: { version: '2.3.0', build_id: '230', installation_id: 'DX-MOBILE-IOS-INSTALL-1' },
          device: { model: 'iPhone15,2', manufacturer: 'Apple' },
          os: { name: 'iOS', version: '18.1' },
          network: { connection_type: 'wifi' },
          geo: { country_iso: 'NL', region: null, city: 'Amsterdam' },
          search: [
            IOS_SESSION.toLowerCase(),
            'ana@example.com',
            '2.3.0',
            'iphone15,2',
            'ios',
            '18.1',
            'nl',
            'amsterdam',
          ],
        });

        expect(await getSummary(esClient, ANDROID_SESSION)).toMatchObject({
          service: { name: ANDROID_APP },
          start_time: at(0),
          end_time: at(15 * SECOND_MS),
          event_count: 4,
          crash_count: 0,
          native_crash_count: 0,
          anr_count: 1,
          perceived_anr_count: 1,
          hang_count: 0,
          app_start: { cold: { sum_ms: 800, count: 1 }, warm: { sum_ms: 0, count: 0 } },
          tap_count: 2,
          platform: 'android',
          app: { version: '5.0.1', build_id: null, installation_id: 'dx-mobile-android-install-1' },
          device: { model: 'Pixel 8', manufacturer: 'Google' },
          os: { name: 'Android', version: '15' },
          network: { connection_type: 'cell' },
        });
        expect(await getSummary(esClient, UPSTREAM_ANDROID_SESSION)).toMatchObject({
          service: { name: UPSTREAM_ANDROID_APP },
          tap_count: 1,
          platform: 'android',
        });
        // Two crashes of one group and a hang: two groups, with counts 2 and 1.
        expect(await getSummary(esClient, CRASHING_SESSION)).toMatchObject({
          event_count: 4,
          crash_count: 2,
          hang_count: 1,
        });
        expect(await getCrashGroups(esClient, CRASHING_SESSION)).toMatchObject([
          {
            session: { id: CRASHING_SESSION },
            service: { name: ANDROID_APP },
            kind: 'crash',
            type: 'java.lang.IllegalStateException',
            count: 2,
            first_time: at(10 * SECOND_MS),
            last_time: at(20 * SECOND_MS),
            times: expect.arrayContaining([at(10 * SECOND_MS), at(20 * SECOND_MS)]),
            release: '5.0.1',
            os: { name: 'Android', version: '15' },
            device: { model: 'Pixel 8' },
            app: { installation_id: 'dx-mobile-android-install-1' },
            environment: ENVIRONMENT,
            platform: 'android',
            ios_report: false,
            javascript: false,
          },
          { kind: 'hang', type: 'Hang', count: 1, first_time: at(30 * SECOND_MS) },
        ]);
        // The iOS session's one crash, under the lowercased id of its uppercase one.
        expect(await getCrashGroups(esClient, IOS_SESSION)).toMatchObject([
          {
            session: { id: IOS_SESSION.toLowerCase() },
            kind: 'crash',
            count: 1,
            first_time: at(40 * SECOND_MS),
            platform: 'ios',
          },
        ]);
        // The ANR is a group; the crash sent two days late is left out.
        expect(await getCrashGroups(esClient, ANDROID_SESSION)).toMatchObject([
          { kind: 'anr', count: 1 },
        ]);
        expect(await getSummary(esClient, BACKEND_SESSION)).toBeUndefined();
        expect(await getSummary(esClient, BROWSER_SESSION)).toBeUndefined();

        await expect
          .poll(
            async () => {
              const { health, rebuilding } = (await getStatus(apiClient)).mobile;
              return { health, rebuilding };
            },
            { timeout: SUMMARIZE_TIMEOUT_MS, intervals: [POLL_MS] }
          )
          .toStrictEqual({ health: 'healthy', rebuilding: false });
      }
    );

    // Runs after the test above, which ingests the requests and sets sessions up.
    apiTest(
      'rolls the requests up by minute, endpoint and connection, each span once',
      async ({ apiClient, esClient, kbnClient }) => {
        apiTest.setTimeout(2 * SUMMARIZE_TIMEOUT_MS);
        const countOf = (rollups: RequestRollup[]) =>
          rollups.reduce((total, { count }) => total + count, 0);

        // The two requests of the iOS session; the other applications send none.
        await expect
          .poll(
            async () => {
              await runMobileRequestsTask(kbnClient);
              return countOf(await getRollups(esClient, IOS_APP));
            },
            { timeout: SUMMARIZE_TIMEOUT_MS, intervals: [POLL_MS] }
          )
          .toBe(2);

        // Two seconds apart, so in one minute or two.
        const rollups = await getRollups(esClient, IOS_APP);
        rollups.forEach((rollup) => {
          expect(rollup).toMatchObject({
            service: { name: IOS_APP },
            environment_name: ENVIRONMENT,
            os: { name: 'iOS' },
            release: '2.3.0',
            http: { method: 'GET' },
            host: 'api.example.com',
            endpoint: '/cart',
            network: { connection_type: null, carrier: null },
          });
          // At the start of its minute, which Lens and the time filter read.
          expect(Date.parse(rollup['@timestamp']) % MINUTE_MS).toBe(0);
        });
        const sum = (pick: (rollup: RequestRollup) => number) =>
          rollups.reduce((total, rollup) => total + pick(rollup), 0);
        expect({
          withOutcome: sum(({ with_outcome: value }) => value),
          successes: sum(({ successes }) => successes),
          serverErrors: sum(({ server_errors: value }) => value),
          durationSumMs: sum(({ duration }) => duration.sum_ms),
          durationCount: sum(({ duration }) => duration.count),
          histogramCount: sum(({ duration }) =>
            duration.histogram.counts.reduce((total, count) => total + count, 0)
          ),
          rawSpans: sum(({ raw_spans: value }) => value),
        }).toStrictEqual({
          withOutcome: 2,
          successes: 1,
          serverErrors: 1,
          // Two requests of 10 ms each.
          durationSumMs: 20,
          durationCount: 2,
          histogramCount: 2,
          rawSpans: 2,
        });
        rollups.forEach(({ duration }) => {
          expect(duration.histogram.values.every((value) => value === 10)).toBe(true);
        });
        // The 503, the third span the session sent.
        const failed = rollups.flatMap(({ slowest_failed: sample }) => (sample ? [sample] : []));
        expect(failed).toHaveLength(1);
        expect(failed[0]).toMatchObject({
          duration_ms: 10,
          trace_id: '3'.padStart(16, '0').repeat(2),
        });

        // Running again rewrites the same minutes instead of adding to them.
        await runMobileRequestsTask(kbnClient);
        await expect
          .poll(
            async () => {
              const { health, rebuilding } = (await getStatus(apiClient)).mobileRequests;
              return { health, rebuilding };
            },
            { timeout: SUMMARIZE_TIMEOUT_MS, intervals: [POLL_MS] }
          )
          .toStrictEqual({ health: 'healthy', rebuilding: false });
        const again = await getRollups(esClient, IOS_APP);
        expect(again).toHaveLength(rollups.length);
        expect(countOf(again)).toBe(2);
      }
    );

    // Runs after the tests above, which set sessions up.
    apiTest(
      'reads the host and endpoint of requests that send only url.full',
      async ({ esClient, kbnClient }) => {
        apiTest.setTimeout(2 * SUMMARIZE_TIMEOUT_MS);
        await ingestUrlSpans(esClient, Date.now() - 20 * MINUTE_MS);

        await expect
          .poll(
            async () => {
              await runMobileRequestsTask(kbnClient);
              const rollups = await getRollups(esClient, URLS_APP);
              return rollups.reduce((total, { count }) => total + count, 0);
            },
            { timeout: SUMMARIZE_TIMEOUT_MS, intervals: [POLL_MS] }
          )
          .toBe(URL_CASES.length);

        const rollups = await getRollups(esClient, URLS_APP);
        expect(hostsAndEndpointsOf(rollups)).toStrictEqual(hostsAndEndpointsOf(URL_CASES));
      }
    );
  }
);

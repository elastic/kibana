/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, type ApiClientFixture, type EsClient, type KbnClient } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import {
  BROWSER_SDK_LANGUAGE,
  EVENT_DEAD_CLICK,
  EVENT_ERROR_CLICK,
  EVENT_RAGE_CLICK,
  EVENT_REPLAY_EVENT,
  EVENT_REPLAY_START,
  FRUSTRATION_CLICK_COUNT,
} from '../../../../common/otel_data';
import {
  SESSIONS_INDEX_PATTERN,
  SESSIONS_TASK_ID,
  SESSIONS_TASK_TYPE,
  type SessionListResponse,
  type SessionsStatus,
} from '../../../../common/sessions';
import { deleteSessionsData } from '../../common/fixtures/sessions_data';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

const { COMMON_HEADERS, SESSIONS_ENABLE_PATH } = testData;

const STATUS_PATH = 'internal/digital_experience/sessions/status';
const LOGS_INDEX = 'logs-generic.otel-default';
const TRACES_INDEX = 'traces-generic.otel-default';
/** Where EDOT Browser's session replay writes, a match of the OTel logs pattern the task reads. */
const REPLAY_INDEX = 'logs-rum.replay.otel-default';
/** Separate data streams whose dynamic mappings diverge (`long` vs `float`/`keyword`). */
const UNION_LONG_INDEX = 'logs-dx.union_long.otel-test';
const UNION_FLOAT_INDEX = 'logs-dx.union_float.otel-test';

/** An application and environment no other suite uses, so its summaries are exactly these. */
const APP = 'dx-sessions-contract';
const UNION_APP = 'dx-sessions-union';
const SESSIONS_LIST_PATH = `internal/digital_experience/applications/${APP}/sessions`;
const ENVIRONMENT = 'dx-sessions-contract-env';
// Uppercase, as EDOT iOS writes them: the hash ranges take any id.
const SESSION = 'DX-CONTRACT-SESSION-1';
const SESSION_AFTER_NEW_KEY = 'DX-CONTRACT-SESSION-2';
/** In the window of `SESSION`, without its frustration signals, for the frustration filter to leave out. */
const CALM_SESSION = 'DX-CONTRACT-SESSION-3';
/** Spans `UNION_LONG_INDEX` and `UNION_FLOAT_INDEX` so the task must resolve conflicting field types. */
const UNION_SESSION = 'DX-CONTRACT-SESSION-UNION';
/** Two applications that share one session id, whose events carry different attributes over time. */
const VARYING_APP = 'dx-sessions-varying';
const VARYING_OTHER_APP = 'dx-sessions-varying-other';
const VARYING_SESSION = 'DX-CONTRACT-SESSION-VARYING';
/** One event carries every attribute and the next carries none. */
const VARYING_PARTIAL_SESSION = 'DX-CONTRACT-SESSION-PARTIAL';

/** The element of the rage clicks; the dead click is on another one. */
const FRUSTRATED_TARGET = '#pay';
const DEAD_TARGET = '#coupon';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** The task is run with `run_soon`, so summarizing takes seconds, not minutes. */
const SUMMARIZE_TIMEOUT_MS = 90_000;
const POLL_MS = 2_000;
const TEST_TIMEOUT_MS = 4 * SUMMARIZE_TIMEOUT_MS;

/** Task Manager names the key it grants after the task type and the user. */
const TASK_API_KEY_NAME_PREFIX = `TaskManager: ${SESSIONS_TASK_TYPE}`;

const resource = {
  attributes: {
    'service.name': APP,
    'telemetry.sdk.language': BROWSER_SDK_LANGUAGE,
    'deployment.environment.name': ENVIRONMENT,
    'browser.name': 'Chrome',
    'browser.version': '130',
    'os.name': 'macOS',
  },
};

const url = (path: string) => `https://${APP}.example.com${path}`;

/**
 * One session's OTel events, with something for every field of the summary: three page views of
 * two pages (one by its hash route), a page load, two web vitals, a click, two rage clicks, a dead
 * click and an error click, two JS errors, and three requests: a success,
 * a 503 and one with no response.
 */
const buildEvents = (sessionId: string, startMs: number) => {
  const at = (offsetMs: number) => new Date(startMs + offsetMs).toISOString();
  const log = (offsetMs: number, eventName: string, attributes: Record<string, unknown> = {}) => ({
    '@timestamp': at(offsetMs),
    event_name: eventName,
    resource,
    attributes: { 'session.id': sessionId, ...attributes },
  });
  let spans = 0;
  const request = (offsetMs: number, method: string, statusCode?: number) => {
    spans += 1;
    const id = `${sessionId.length}${String(spans).padStart(15, '0')}`;
    return {
      '@timestamp': at(offsetMs),
      trace_id: `${id}${id}`,
      span_id: id,
      kind: 'Client',
      name: `fetch ${method} /api`,
      duration: 10_000_000,
      resource,
      attributes: {
        'session.id': sessionId,
        'http.request.method': method,
        'url.full': url('/api'),
        ...(statusCode ? { 'http.response.status_code': statusCode } : {}),
      },
      status: { code: statusCode === undefined || statusCode >= 500 ? 'Error' : 'Unset' },
    };
  };
  return {
    logs: [
      log(0, 'browser.navigation_timing', {
        'url.full': url('/home?ref=ad'),
        'browser.navigation_timing.load_event_end': 1500,
      }),
      log(0, 'browser.navigation', { 'url.full': url('/home?ref=ad') }),
      log(2 * SECOND_MS, 'browser.web_vital', {
        'browser.web_vital.name': 'LCP',
        'browser.web_vital.value': 2000,
      }),
      log(3 * SECOND_MS, 'browser.web_vital', {
        'browser.web_vital.name': 'cls',
        'browser.web_vital.value': 0.1,
      }),
      log(5 * SECOND_MS, EVENT_RAGE_CLICK, {
        'browser.css_selector': FRUSTRATED_TARGET,
        [FRUSTRATION_CLICK_COUNT]: 4,
        'url.full': url('/home?ref=ad'),
      }),
      log(6 * SECOND_MS, EVENT_RAGE_CLICK, {
        'browser.css_selector': FRUSTRATED_TARGET,
        [FRUSTRATION_CLICK_COUNT]: 4,
        'url.full': url('/home?ref=ad'),
      }),
      log(7 * SECOND_MS, EVENT_DEAD_CLICK, {
        'browser.css_selector': DEAD_TARGET,
        'url.full': url('/home?ref=ad'),
      }),
      log(8 * SECOND_MS, EVENT_ERROR_CLICK, {
        'browser.css_selector': FRUSTRATED_TARGET,
        'url.full': url('/home?ref=ad'),
      }),
      log(10 * SECOND_MS, 'browser.user_action.click', { 'browser.css_selector': 'a#cart' }),
      log(20 * SECOND_MS, 'browser.navigation', { 'url.full': url('/#/cart') }),
      log(25 * SECOND_MS, 'exception', {
        'exception.type': 'TypeError',
        'exception.message': 'cart is undefined',
        'user.email': 'jane@example.com',
        'client.geo.country_iso_code': 'NL',
        'client.geo.city_name': 'Amsterdam',
      }),
      // Revisit the exact URL so the first view alone cannot place the next two issues.
      log(26 * SECOND_MS, 'browser.navigation', { 'url.full': url('/home?ref=ad') }),
      log(28 * SECOND_MS, 'exception', { 'exception.type': 'TypeError' }),
    ],
    spans: [
      request(12 * SECOND_MS, 'GET', 200),
      request(14 * SECOND_MS, 'POST', 503),
      request(30 * SECOND_MS, 'GET'),
    ],
  };
};

const REPLAY_EVENT_COUNT = 40;

/**
 * The records of a recording of the session: the start of its segment just before the first event,
 * and a record per second to after the last. They carry the application and session of the events,
 * as the recorder writes them, and are not activity: they must not change the counts and times.
 */
const buildReplayRecords = (sessionId: string, startMs: number) => {
  const segment = `${sessionId}-segment`;
  const record = (offsetMs: number, eventName: string, attributes: Record<string, unknown>) => ({
    '@timestamp': new Date(startMs + offsetMs).toISOString(),
    event_name: eventName,
    resource,
    attributes: { 'session.id': sessionId, 'elastic.replay.segment.id': segment, ...attributes },
  });
  return [
    record(-2 * SECOND_MS, EVENT_REPLAY_START, {
      'elastic.replay.trigger': 'sampled',
      'elastic.replay.format': 'rrweb/2',
    }),
    ...Array.from({ length: REPLAY_EVENT_COUNT }, (_, sequence) =>
      record((sequence + 1) * SECOND_MS, EVENT_REPLAY_EVENT, {
        'elastic.replay.sequence': sequence,
        'elastic.replay.event.type': sequence === 0 ? 2 : 3,
      })
    ),
  ];
};

const FRUSTRATION_EVENT_NAMES: readonly string[] = [
  EVENT_RAGE_CLICK,
  EVENT_DEAD_CLICK,
  EVENT_ERROR_CLICK,
];

const ingestEvents = async (
  esClient: EsClient,
  sessionId: string,
  startMs: number,
  { frustrated = true, replay = false }: { frustrated?: boolean; replay?: boolean } = {}
) => {
  const { logs, spans } = buildEvents(sessionId, startMs);
  const logsToIngest = frustrated
    ? logs
    : logs.filter(({ event_name: eventName }) => !FRUSTRATION_EVENT_NAMES.includes(eventName));
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: [
      ...logsToIngest.flatMap((document) => [{ create: { _index: LOGS_INDEX } }, document]),
      ...spans.flatMap((document) => [{ create: { _index: TRACES_INDEX } }, document]),
      ...(replay ? buildReplayRecords(sessionId, startMs) : []).flatMap((document) => [
        { create: { _index: REPLAY_INDEX } },
        document,
      ]),
    ],
  });
  if (errors) {
    throw new Error(`Could not ingest the events: ${JSON.stringify(items)}`);
  }
};

const deleteUnionDataStreams = async (esClient: EsClient) => {
  await Promise.all(
    [UNION_LONG_INDEX, UNION_FLOAT_INDEX].map((name) =>
      esClient.indices.deleteDataStream({ name }, { ignore: [404] })
    )
  );
};

/**
 * Ingests one session across two `logs-*.otel-*` data streams whose dynamic mappings diverge:
 * integers (`long`) in `UNION_LONG_INDEX`, decimals (`float`) and string `user.id` (`keyword`) in
 * `UNION_FLOAT_INDEX`. Mirrors backing-index rollovers where ES|QL sees union-typed fields.
 */
const ingestUnionEvents = async (esClient: EsClient, startMs: number) => {
  const unionResource = {
    attributes: {
      ...resource.attributes,
      'service.name': UNION_APP,
    },
  };
  const at = (offsetMs: number) => new Date(startMs + offsetMs).toISOString();
  const doc = (offsetMs: number, eventName: string, attributes: Record<string, unknown>) => ({
    '@timestamp': at(offsetMs),
    event_name: eventName,
    resource: unionResource,
    attributes: { 'session.id': UNION_SESSION, ...attributes },
  });
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: [
      { create: { _index: UNION_LONG_INDEX } },
      doc(0, 'browser.navigation_timing', {
        'url.full': url('/union'),
        'browser.navigation_timing.load_event_end': 1500,
        'user.id': 42,
      }),
      { create: { _index: UNION_LONG_INDEX } },
      doc(2 * SECOND_MS, 'browser.web_vital', {
        'browser.web_vital.name': 'LCP',
        'browser.web_vital.value': 2000,
      }),
      { create: { _index: UNION_FLOAT_INDEX } },
      doc(5 * SECOND_MS, 'browser.navigation_timing', {
        'url.full': url('/union'),
        'browser.navigation_timing.load_event_end': 1200.5,
        'http.response.status_code': '200',
        'user.id': 'user-42',
      }),
      { create: { _index: UNION_FLOAT_INDEX } },
      doc(6 * SECOND_MS, 'browser.web_vital', {
        'browser.web_vital.name': 'cls',
        'browser.web_vital.value': 0.1,
      }),
    ],
  });
  if (errors) {
    throw new Error(`Could not ingest union events: ${JSON.stringify(items)}`);
  }
};

/**
 * Ingests sessions whose attributes change as they go, to pin which event each attribute group is
 * read from: the latest event that carries any field of the group. The group's other fields stay
 * null when that event lacks them, and an event with no attributes at all changes nothing.
 */
const ingestVaryingAttributeEvents = async (esClient: EsClient, startMs: number) => {
  const at = (offsetMs: number) => new Date(startMs + offsetMs).toISOString();
  const doc = (
    app: string,
    sessionId: string,
    offsetMs: number,
    eventName: string,
    resourceAttributes: Record<string, unknown>,
    attributes: Record<string, unknown> = {}
  ) => ({
    '@timestamp': at(offsetMs),
    event_name: eventName,
    resource: {
      attributes: {
        'service.name': app,
        'telemetry.sdk.language': BROWSER_SDK_LANGUAGE,
        ...resourceAttributes,
      },
    },
    attributes: { 'session.id': sessionId, ...attributes },
  });
  const page = (app: string, path: string) => ({ 'url.full': `https://${app}.example.com${path}` });
  const documents = [
    doc(
      VARYING_APP,
      VARYING_SESSION,
      0,
      'browser.navigation',
      {
        'deployment.environment.name': 'varying-env',
        'browser.name': 'Chrome',
        'browser.version': '130',
        'os.name': 'macOS',
        'service.version': '1.0.0',
      },
      page(VARYING_APP, '/home')
    ),
    doc(
      VARYING_APP,
      VARYING_SESSION,
      5 * SECOND_MS,
      'browser.user_action.click',
      { 'browser.name': 'Chrome', 'browser.version': '130', 'os.name': 'macOS' },
      {
        'browser.css_selector': 'a#cart',
        'client.geo.country_iso_code': 'NL',
        'client.geo.region_name': 'North Holland',
        'client.geo.city_name': 'Amsterdam',
      }
    ),
    // The browser updates and the visitor is on a phone from here on.
    doc(
      VARYING_APP,
      VARYING_SESSION,
      10 * SECOND_MS,
      'browser.navigation',
      {
        'browser.name': 'Chrome',
        'browser.version': '131',
        'os.name': 'macOS',
        'browser.mobile': true,
        'service.version': '1.1.0',
      },
      { ...page(VARYING_APP, '/cart'), 'user.email': 'jane@example.com' }
    ),
    // A later geo with the country alone: the city and region of the earlier one do not carry over.
    doc(
      VARYING_APP,
      VARYING_SESSION,
      15 * SECOND_MS,
      'exception',
      {},
      {
        'exception.type': 'TypeError',
        'exception.message': 'cart is undefined',
        'user.email': 'john@example.com',
        'client.geo.country_iso_code': 'DE',
      }
    ),
    // Nothing but the click: it must not blank any group.
    doc(
      VARYING_APP,
      VARYING_SESSION,
      20 * SECOND_MS,
      'browser.user_action.click',
      {},
      {
        'browser.css_selector': 'a#pay',
      }
    ),
    // The same session id in another application is a session of its own.
    doc(
      VARYING_OTHER_APP,
      VARYING_SESSION,
      SECOND_MS,
      'browser.navigation',
      {
        'deployment.environment.name': 'varying-other-env',
        'browser.name': 'Firefox',
        'browser.version': '120',
        'os.name': 'Windows',
      },
      {
        ...page(VARYING_OTHER_APP, '/'),
        'client.geo.country_iso_code': 'FR',
        'client.geo.city_name': 'Paris',
      }
    ),
    doc(
      VARYING_OTHER_APP,
      VARYING_SESSION,
      4 * SECOND_MS,
      'browser.user_action.click',
      {},
      {
        'browser.css_selector': 'a#x',
      }
    ),
    doc(
      VARYING_APP,
      VARYING_PARTIAL_SESSION,
      0,
      'browser.navigation',
      {
        'browser.name': 'Safari',
        'browser.version': '17',
        'os.name': 'iOS',
        'browser.mobile': false,
      },
      {
        ...page(VARYING_APP, '/partial'),
        'user.id': 'user-1',
        'client.geo.country_iso_code': 'US',
        'client.geo.region_name': 'California',
        'client.geo.city_name': 'San Francisco',
      }
    ),
    doc(
      VARYING_APP,
      VARYING_PARTIAL_SESSION,
      3 * SECOND_MS,
      'browser.user_action.click',
      {},
      {
        'browser.css_selector': 'a#y',
      }
    ),
  ];
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: documents.flatMap((document) => [{ create: { _index: LOGS_INDEX } }, document]),
  });
  if (errors) {
    throw new Error(`Could not ingest the varying attribute events: ${JSON.stringify(items)}`);
  }
};

const getSummaryOf = async (esClient: EsClient, app: string, sessionId: string) => {
  const { hits } = await esClient.search<Record<string, unknown>>({
    index: SESSIONS_INDEX_PATTERN,
    ignore_unavailable: true,
    query: {
      bool: { filter: [{ term: { 'service.name': app } }, { term: { 'session.id': sessionId } }] },
    },
  });
  return hits.hits[0]?._source;
};

const deleteEvents = async (esClient: EsClient) => {
  await deleteUnionDataStreams(esClient);
  await esClient.deleteByQuery({
    index: [LOGS_INDEX],
    query: { terms: { 'resource.attributes.service.name': [VARYING_APP, VARYING_OTHER_APP] } },
    refresh: true,
    ignore_unavailable: true,
  });
  await esClient.deleteByQuery({
    index: [LOGS_INDEX, TRACES_INDEX, REPLAY_INDEX],
    query: { term: { 'resource.attributes.service.name': APP } },
    refresh: true,
    ignore_unavailable: true,
  });
};

/** Runs the summaries task now instead of at its next interval. */
const runSessionsTask = (kbnClient: KbnClient) =>
  kbnClient.request({
    method: 'POST',
    path: `/internal/ftr/task_manager/${encodeURIComponent(SESSIONS_TASK_ID)}/run_soon`,
    headers: { 'x-elastic-internal-origin': 'kibana' },
  });

const getSummary = async (esClient: EsClient, sessionId: string) => {
  const { hits } = await esClient.search<Record<string, unknown>>({
    index: SESSIONS_INDEX_PATTERN,
    ignore_unavailable: true,
    query: { term: { 'session.id': sessionId } },
  });
  return hits.hits[0]?._source;
};

/** The task's API keys that still work. */
const activeTaskApiKeyIds = async (esClient: EsClient): Promise<string[]> => {
  const { api_keys: apiKeys } = await esClient.security.queryApiKeys({
    size: 100,
    query: {
      bool: {
        filter: [{ prefix: { name: TASK_API_KEY_NAME_PREFIX } }, { term: { invalidated: false } }],
      },
    },
  });
  return apiKeys.map(({ id }) => id);
};

apiTest.describe(
  'Digital Experience session summaries task',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    let adminHeaders: Record<string, string>;

    const getStatus = async (apiClient: ApiClientFixture) => {
      const response = await apiClient.get(STATUS_PATH, {
        headers: adminHeaders,
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as SessionsStatus;
    };

    const enable = async (apiClient: ApiClientFixture) => {
      const response = await apiClient.post(SESSIONS_ENABLE_PATH, {
        headers: adminHeaders,
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as SessionsStatus;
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

    // Removing the task also invalidates its API key.
    apiTest.afterAll(async ({ apiServices, esClient, kbnClient }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
      await deleteSessionsData(esClient, kbnClient);
      await deleteEvents(esClient);
    });

    // One test, as the stages build on each other: a retry in a fresh worker runs `beforeAll` again.
    apiTest(
      'summarizes the OTel events of a session, and recovers from an invalidated key',
      async ({ apiClient, config, esClient, kbnClient }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);
        // Far enough back for the task's sync delay.
        const startMs = Date.now() - 20 * MINUTE_MS;

        await apiTest.step('builds the expected summary from the events', async () => {
          // The recording has more records than the session has events, from before its first
          // event to after its last: only that a replay exists reaches the summary.
          await ingestEvents(esClient, SESSION, startMs, { replay: true });
          await ingestEvents(esClient, CALM_SESSION, startMs, { frustrated: false });
          await ingestUnionEvents(esClient, startMs);
          await ingestVaryingAttributeEvents(esClient, startMs);
          const status = await enable(apiClient);
          expect(status).toMatchObject({ installed: true, apiKeyInvalid: false });

          await expect
            .poll(
              async () => {
                await runSessionsTask(kbnClient);
                const summaries = await Promise.all([
                  ...[SESSION, CALM_SESSION, UNION_SESSION].map((sessionId) =>
                    getSummary(esClient, sessionId)
                  ),
                  getSummaryOf(esClient, VARYING_APP, VARYING_SESSION),
                  getSummaryOf(esClient, VARYING_OTHER_APP, VARYING_SESSION),
                  getSummaryOf(esClient, VARYING_APP, VARYING_PARTIAL_SESSION),
                ]);
                return summaries.every((summary) => summary !== undefined);
              },
              { timeout: SUMMARIZE_TIMEOUT_MS, intervals: [POLL_MS] }
            )
            .toBe(true);

          const at = (offsetMs: number) => new Date(startMs + offsetMs).toISOString();
          const noSamples = { count: 0, good: 0, needs_improvement: 0, poor: 0 };
          // The Kibana the summary was built by, which another cluster links back to, depends on
          // where the test Kibana runs.
          const {
            kibana_url: kibanaUrl,
            updated_at: updatedAt,
            ...summary
          } = (await getSummary(esClient, SESSION)) ?? {};
          expect(kibanaUrl).toMatch(/^https?:\/\//);
          // When the summary was written, not when the session was last active.
          expect(Date.parse(String(updatedAt))).toBeGreaterThan(Date.parse(at(30 * SECOND_MS)));
          expect(summary).toStrictEqual({
            // The test events report no sampling rate: the session counts as recorded in full.
            session: { id: SESSION, sampling_rate: 1 },
            service: { name: APP, version: null },
            start_time: at(0),
            end_time: at(30 * SECOND_MS),
            duration_ms: 30 * SECOND_MS,
            event_count: 16,
            page_view_count: 3,
            page_load_count: 1,
            // The frustration events summarize clicks that are counted already.
            click_count: 1,
            js_error_count: 2,
            rage_click_count: 2,
            dead_click_count: 1,
            error_click_count: 1,
            frustration_count: 4,
            frustration_targets: [FRUSTRATED_TARGET, DEAD_TARGET],
            frustration_pages: ['/home'],
            // Each issue is on the page viewed last before it.
            js_error_pages: ['/cart', '/home'],
            failed_request_pages: ['/home'],
            // The same pages named as Top pages names them: by their path, as the events report no route.
            js_error_routes: ['/cart', '/home'],
            failed_request_routes: ['/home'],
            http_request_count: 3,
            http_failed_request_count: 2,
            // All three requests report 10 ms, one with no response.
            http_request_duration: { sum_ms: 30, count: 3 },
            bounced: false,
            has_replay: true,
            // Pages in first-view order, once each, without their query string.
            journey: ['/home', '/cart'],
            entry_page: '/home',
            exit_page: '/home',
            journey_routes: ['/home', '/cart'],
            entry_route: '/home',
            exit_route: '/home',
            environment: ENVIRONMENT,
            user: { key: 'jane@example.com' },
            user_agent: { browser: 'Chrome', browser_version: '130', os: 'macOS', device: null },
            geo: { country_iso: 'NL', region: null, city: 'Amsterdam' },
            // A float field stores 0.1 as its nearest float.
            web_vitals: { lcp: 2000, inp: null, cls: Math.fround(0.1), fcp: null, ttfb: null },
            web_vital_samples: {
              lcp: { count: 1, good: 1, needs_improvement: 0, poor: 0 },
              inp: noSamples,
              cls: { count: 1, good: 1, needs_improvement: 0, poor: 0 },
              fcp: noSamples,
              ttfb: noSamples,
            },
            // Each sample as its 2% bucket, to 4 significant digits.
            web_vital_histograms: {
              lcp: { values: [2007], counts: [1] },
              cls: { values: [0.1005], counts: [1] },
            },
            load_time: { p75: 1500, count: 1, histogram: { values: [1491], counts: [1] } },
            search: [
              SESSION.toLowerCase(),
              'jane@example.com',
              'chrome',
              'macos',
              'nl',
              'amsterdam',
              '/home',
              '/cart',
            ],
          });

          expect(await getSummary(esClient, CALM_SESSION)).toMatchObject({ has_replay: false });
          expect(await getSummary(esClient, UNION_SESSION)).toMatchObject({
            service: { name: UNION_APP, version: null },
            user: { key: 'user-42' },
            web_vitals: { lcp: 2000, inp: null, cls: Math.fround(0.1), fcp: null, ttfb: null },
            web_vital_samples: {
              lcp: { count: 1, good: 1, needs_improvement: 0, poor: 0 },
              cls: { count: 1, good: 1, needs_improvement: 0, poor: 0 },
            },
            load_time: { count: 2 },
          });

          // Each group reads its latest event that carries any of its fields.
          expect(await getSummaryOf(esClient, VARYING_APP, VARYING_SESSION)).toMatchObject({
            service: { name: VARYING_APP, version: '1.1.0' },
            event_count: 5,
            environment: 'varying-env',
            user: { key: 'john@example.com' },
            user_agent: {
              browser: 'Chrome',
              browser_version: '131',
              os: 'macOS',
              device: 'Mobile',
            },
            geo: { country_iso: 'DE', region: null, city: null },
          });
          expect(await getSummaryOf(esClient, VARYING_OTHER_APP, VARYING_SESSION)).toMatchObject({
            service: { name: VARYING_OTHER_APP, version: null },
            event_count: 2,
            environment: 'varying-other-env',
            user: { key: null },
            user_agent: {
              browser: 'Firefox',
              browser_version: '120',
              os: 'Windows',
              device: null,
            },
            geo: { country_iso: 'FR', region: null, city: 'Paris' },
          });
          expect(await getSummaryOf(esClient, VARYING_APP, VARYING_PARTIAL_SESSION)).toMatchObject({
            event_count: 2,
            user: { key: 'user-1' },
            user_agent: { browser: 'Safari', browser_version: '17', os: 'iOS', device: 'Desktop' },
            geo: { country_iso: 'US', region: 'California', city: 'San Francisco' },
          });

          await expect
            .poll(
              async () => {
                const { health, rebuilding, enabledBy } = await getStatus(apiClient);
                return { health, rebuilding, hasEnabledBy: enabledBy !== null };
              },
              { timeout: SUMMARIZE_TIMEOUT_MS, intervals: [POLL_MS] }
            )
            .toStrictEqual({ health: 'healthy', rebuilding: false, hasEnabledBy: true });
        });

        await apiTest.step('lists the session as frustrated', async () => {
          const list = async (query: Record<string, string>) => {
            const response = await apiClient.get(
              `${SESSIONS_LIST_PATH}?${new URLSearchParams({
                start: new Date(startMs - MINUTE_MS).toISOString(),
                end: new Date(startMs + MINUTE_MS).toISOString(),
                environment: ENVIRONMENT,
                ...query,
              })}`,
              { headers: adminHeaders, responseType: 'json' }
            );
            expect(response).toHaveStatusCode(200);
            return response.body as SessionListResponse;
          };

          const all = await list({});
          expect(all.sessions.map(({ sessionId }) => sessionId).sort()).toStrictEqual([
            SESSION,
            CALM_SESSION,
          ]);
          expect(all.kpis.sessionsWithFrustration).toBe(1);

          const frustrated = await list({ withFrustration: 'true' });
          expect(frustrated.sessions.map(({ sessionId }) => sessionId)).toStrictEqual([SESSION]);
          expect(frustrated.sessions[0].frustration).toStrictEqual({
            rageClicks: 2,
            deadClicks: 1,
            errorClicks: 1,
            total: 4,
          });
          expect(frustrated.kpis.sessionsWithFrustration).toBe(1);

          const onTarget = await list({ frustrationTarget: FRUSTRATED_TARGET });
          expect(onTarget.sessions.map(({ sessionId }) => sessionId)).toStrictEqual([SESSION]);
          const onOtherTarget = await list({ frustrationTarget: '#nowhere' });
          expect(onOtherTarget.sessions).toStrictEqual([]);
        });

        await apiTest.step('reports an invalidated key, and stops summarizing', async (step) => {
          // With UIAM the task runs with its UIAM API key, which this suite's server cannot
          // invalidate: invalidating the Elasticsearch key leaves the task working.
          step.skip(config.uiam === true, 'The task runs with a UIAM API key');
          const keyIds = await activeTaskApiKeyIds(esClient);
          expect(keyIds.length).toBeGreaterThan(0);
          await esClient.security.invalidateApiKey({ ids: keyIds });

          await expect
            .poll(
              async () => {
                await runSessionsTask(kbnClient);
                const { apiKeyInvalid, health } = await getStatus(apiClient);
                return { apiKeyInvalid, health };
              },
              { timeout: SUMMARIZE_TIMEOUT_MS, intervals: [POLL_MS] }
            )
            .toStrictEqual({ apiKeyInvalid: true, health: 'degraded' });
        });

        await apiTest.step('summarizes again once sessions are enabled again', async () => {
          const status = await enable(apiClient);
          expect(status.apiKeyInvalid).toBe(false);
          // After the checkpoint, which is a minute before the last successful run: the task leaves
          // out events older than it, as it already summarized that time.
          await ingestEvents(esClient, SESSION_AFTER_NEW_KEY, Date.now() - 30 * SECOND_MS);

          await expect
            .poll(
              async () => {
                await runSessionsTask(kbnClient);
                return (await getSummary(esClient, SESSION_AFTER_NEW_KEY)) !== undefined;
              },
              { timeout: SUMMARIZE_TIMEOUT_MS, intervals: [POLL_MS] }
            )
            .toBe(true);
          // The summaries of the first key are kept.
          expect(await getSummary(esClient, SESSION)).toBeDefined();
          expect((await getStatus(apiClient)).health).toBe('healthy');
        });
      }
    );
  }
);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveIndices } from '../../../common/indices';
import type { SearchRequest, SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { REPLAY_INDEX } from '../../../common/otel_data';
import { SESSIONS_INDEX_PATTERN } from '../../../common/sessions';
import { TELEMETRY_SDK_LANGUAGE } from '@kbn/apm-types';
import {
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import {
  SESSION_CLICK_MARKERS_SIZE,
  SESSION_MARKERS_SIZE,
  SESSION_MAX_VISITS,
  SESSION_SKELETON_SIZE,
  SESSION_VISIT_EVENTS_SIZE,
  SESSION_VISIT_REQUESTS_SIZE,
  buildPageVisits,
  buildPageVisitsWithEvents,
  buildTimeline,
  getSession,
  getSessionVisitMatches,
  getSessionVisits,
  type OtelEventFields,
} from './get_session';
import type { StoredSessionDocument } from './list_sessions';

const START = '2026-10-20T10:00:00.000Z';
const startMs = Date.parse(START);
const at = (offsetMs: number) => new Date(startMs + offsetMs).toISOString();

/** Raw events as the `fields` option returns them: arrays of values by dotted name. */
const events: OtelEventFields[] = [
  {
    '@timestamp': [at(0)],
    event_name: ['browser.navigation'],
    'attributes.url.full': ['https://shop.example.com/?ref=ad'],
  },
  // EDOT Browser's span for the same page load, which is not a page view of its own.
  {
    '@timestamp': [at(0)],
    name: ['documentLoad'],
    duration: [850_000_000],
    'attributes.url.full': ['https://shop.example.com/?ref=ad'],
  },
  {
    '@timestamp': [at(1_000)],
    event_name: ['browser.web_vital'],
    'attributes.browser.web_vital.name': ['lcp'],
    'attributes.browser.web_vital.value': [1200],
  },
  {
    '@timestamp': [at(2_000)],
    event_name: ['browser.user_action.click'],
    'attributes.browser.css_selector': ['button.add'],
    'attributes.url.full': ['https://shop.example.com/'],
  },
  {
    '@timestamp': [at(5_000)],
    event_name: ['browser.navigation'],
    'attributes.url.full': ['https://shop.example.com/#/cart'],
  },
  {
    '@timestamp': [at(6_000)],
    event_name: ['exception'],
    'attributes.exception.type': ['TypeError'],
    'attributes.exception.message': ['x is undefined'],
    'attributes.url.full': ['https://shop.example.com/#/cart'],
  },
  { name: ['missing timestamp'] },
];

const summaryResponse = (
  source?: StoredSessionDocument
): SearchResponse<StoredSessionDocument> => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, failed: 0 },
  hits: {
    hits: source ? [{ _index: 'digital-experience-sessions-browser-1', _source: source }] : [],
  },
});

const sessionSource = (fields: {
  start_time?: string;
  end_time?: string;
  has_replay?: boolean;
  click_count?: number;
}) => ({
  session: { id: 'abc', sampling_rate: 1 },
  service: { name: 'web' },
  ...fields,
});

const eventsResponse = (
  fields: Array<OtelEventFields | undefined>,
  total = fields.length
): SearchResponse => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, failed: 0 },
  hits: {
    total: { value: total, relation: 'eq' },
    hits: fields.map((eventFields) => ({
      _index: 'logs-browser.otel-default',
      fields: eventFields,
    })),
  },
});

const frustration = (eventName: string, attrs: OtelEventFields = {}): OtelEventFields => ({
  '@timestamp': [at(5_000)],
  event_name: [eventName],
  'attributes.browser.css_selector': ['#pay'],
  'attributes.url.full': ['https://shop.example.com/checkout'],
  ...attrs,
});

describe('buildTimeline', () => {
  it('classifies events and computes offsets from the session start', () => {
    const timeline = buildTimeline(events, startMs);

    expect(
      timeline.map(({ kind, name, offsetMs, page }) => ({ kind, name, offsetMs, page }))
    ).toEqual([
      { kind: 'page_view', name: 'browser.navigation', offsetMs: 0, page: '/' },
      { kind: 'web_vital', name: 'LCP', offsetMs: 1_000, page: null },
      { kind: 'click', name: 'browser.user_action.click', offsetMs: 2_000, page: '/' },
      { kind: 'page_view', name: 'browser.navigation', offsetMs: 5_000, page: '/cart' },
      { kind: 'error', name: 'TypeError', offsetMs: 6_000, page: '/cart' },
    ]);
    expect(timeline[1].detail).toBe('1200');
    expect(timeline[2].detail).toBe('button.add');
    expect(timeline[4].detail).toBe('x is undefined');
  });

  it('reads an attribute from the resource when the event has none', () => {
    const [event] = buildTimeline(
      [
        {
          '@timestamp': [at(0)],
          event_name: ['browser.navigation'],
          'resource.attributes.url.full': ['https://shop.example.com/checkout'],
        },
      ],
      startMs
    );

    expect(event).toEqual(
      expect.objectContaining({
        kind: 'page_view',
        page: '/checkout',
        detail: 'https://shop.example.com/checkout',
      })
    );
  });

  it('counts only exceptions as errors, and leaves out what the journey does not list', () => {
    const timeline = buildTimeline(
      [
        {
          '@timestamp': [at(0)],
          name: ['HTTP GET'],
          duration: [2_000_000],
          'attributes.event.outcome': ['failure'],
          'attributes.error.type': ['500'],
        },
        { '@timestamp': [at(1)], name: ['HTTP GET'], duration: [1_000_000] },
        { '@timestamp': [at(2)], event_name: ['app.log'] },
      ],
      startMs
    );

    // A failed request is not a JS error: the summary counts it as a failed request. Nor is it, or
    // a log, an event of the journey.
    expect(timeline).toEqual([]);
  });
});

describe('buildTimeline frustration signals', () => {
  it('lists them as frustration events with the selector and, for rage clicks, the click count', () => {
    const timeline = buildTimeline(
      [
        frustration('elastic.frustration.rage_click', {
          'attributes.elastic.frustration.click_count': [5],
        }),
        frustration('elastic.frustration.dead_click'),
        frustration('elastic.frustration.error_click', {
          'attributes.exception.message': ['x is undefined'],
        }),
        {
          '@timestamp': [at(6_000)],
          event_name: ['browser.user_action.click'],
          'attributes.browser.css_selector': ['#pay'],
          'attributes.url.full': ['https://shop.example.com/checkout'],
        },
      ],
      startMs
    );

    expect(
      timeline.map(({ kind, name, detail, clickCount }) => ({ kind, name, detail, clickCount }))
    ).toEqual([
      {
        kind: 'frustration',
        name: 'elastic.frustration.rage_click',
        detail: '#pay',
        clickCount: 5,
      },
      {
        kind: 'frustration',
        name: 'elastic.frustration.dead_click',
        detail: '#pay',
        clickCount: null,
      },
      {
        kind: 'frustration',
        name: 'elastic.frustration.error_click',
        detail: '#pay',
        clickCount: null,
      },
      { kind: 'click', name: 'browser.user_action.click', detail: '#pay', clickCount: null },
    ]);
    expect(timeline[0]).toMatchObject({ offsetMs: 5_000, page: '/checkout' });
  });

  it('falls back to the XPath when there is no selector', () => {
    const [event] = buildTimeline(
      [
        frustration('elastic.frustration.dead_click', {
          'attributes.browser.css_selector': undefined,
          'attributes.target_xpath': ['//*[@id="pay"]'],
        }),
      ],
      startMs
    );

    expect(event.detail).toBe('//*[@id="pay"]');
  });

  it('carries the exception of an error click, and its trace, but none for the others', () => {
    const [errorClick, rageClick] = buildTimeline(
      [
        frustration('elastic.frustration.error_click', {
          'attributes.exception.type': ['TypeError'],
          'attributes.exception.message': ['cart is undefined'],
          'attributes.exception.stacktrace': [
            'TypeError: cart is undefined\n    at pay (app.js:1:2)',
          ],
          trace_id: ['t1'],
          span_id: ['s1'],
        }),
        frustration('elastic.frustration.rage_click'),
      ],
      startMs
    );

    expect(errorClick).toMatchObject({
      exception: {
        type: 'TypeError',
        message: 'cart is undefined',
        stacktrace: 'TypeError: cart is undefined\n    at pay (app.js:1:2)',
      },
      stacktrace: null,
      traceId: 't1',
      spanId: 's1',
    });
    expect(rageClick).not.toHaveProperty('exception');
  });

  it('keeps an exception without a type or stack trace, as a thrown string reports it', () => {
    const [event] = buildTimeline(
      [
        frustration('elastic.frustration.error_click', {
          'attributes.exception.message': ['out of stock'],
        }),
      ],
      startMs
    );

    expect(event.exception).toEqual({ type: null, message: 'out of stock', stacktrace: null });
  });
});

describe('buildPageVisits', () => {
  it('counts frustration signals per visit without counting them as clicks', () => {
    const visits = buildPageVisits(
      [
        {
          '@timestamp': [at(0)],
          event_name: ['browser.navigation'],
          'attributes.url.full': ['https://shop.example.com/checkout'],
        },
        {
          '@timestamp': [at(1_000)],
          event_name: ['browser.user_action.click'],
          'attributes.browser.css_selector': ['#pay'],
        },
        frustration('elastic.frustration.rage_click'),
        frustration('elastic.frustration.dead_click'),
      ],
      startMs,
      at(10_000)
    );

    expect(visits).toEqual([
      expect.objectContaining({ page: '/checkout', clickCount: 1, frustrationCount: 2 }),
    ]);
  });

  it('builds the per-page journey with counts and web vitals', () => {
    const visits = buildPageVisits(events, startMs, at(10_000));

    expect(visits).toEqual([
      {
        page: '/',
        url: 'https://shop.example.com/?ref=ad',
        startTime: at(0),
        endTime: at(5_000),
        durationMs: 5_000,
        clickCount: 1,
        errorCount: 0,
        frustrationCount: 0,
        webVitals: { lcp: 1200, inp: null, cls: null, fcp: null, ttfb: null },
        load: null,
        requestCount: 0,
        failedRequestCount: 0,
        transferSize: 0,
      },
      {
        page: '/cart',
        url: 'https://shop.example.com/#/cart',
        startTime: at(5_000),
        endTime: at(10_000),
        durationMs: 5_000,
        clickCount: 0,
        errorCount: 1,
        frustrationCount: 0,
        webVitals: { lcp: null, inp: null, cls: null, fcp: null, ttfb: null },
        load: null,
        requestCount: 0,
        failedRequestCount: 0,
        transferSize: 0,
      },
    ]);
  });

  it('keeps a web vital on the page it names, though it arrives after the next page view', () => {
    const visits = buildPageVisits(
      [
        {
          '@timestamp': [at(0)],
          event_name: ['browser.navigation'],
          'attributes.url.full': ['https://shop.example.com/products'],
        },
        {
          '@timestamp': [at(5_000)],
          event_name: ['browser.navigation'],
          'attributes.url.full': ['https://shop.example.com/cart'],
        },
        // EDOT Browser settles LCP when the page is left, so it lands after the next page view.
        {
          '@timestamp': [at(5_100)],
          event_name: ['browser.web_vital'],
          'attributes.browser.web_vital.name': ['lcp'],
          'attributes.browser.web_vital.value': [1900],
          'attributes.url.full': ['https://shop.example.com/products'],
        },
      ],
      startMs,
      at(10_000)
    );

    expect(visits.map(({ page, webVitals }) => [page, webVitals.lcp])).toEqual([
      ['/products', 1900],
      ['/cart', null],
    ]);
  });

  it('ends the last visit at the newest request when that is newer than the summary and the events', () => {
    const visits = buildPageVisits(events, startMs, at(10_000), at(12_500));

    expect(visits.at(-1)).toEqual(
      expect.objectContaining({ endTime: at(12_500), durationMs: 7_500 })
    );
  });

  it('keeps the summary end when requests are older than it', () => {
    const visits = buildPageVisits(events, startMs, at(10_000), at(8_000));

    expect(visits.at(-1)?.endTime).toBe(at(10_000));
  });

  it('opens a visit for a page view with no URL, rather than leaving its events on the page before', () => {
    const visits = buildPageVisits(
      [
        {
          '@timestamp': [at(0)],
          event_name: ['browser.navigation'],
          'attributes.url.full': ['https://shop.example.com/'],
        },
        { '@timestamp': [at(2_000)], event_name: ['browser.navigation'] },
        {
          '@timestamp': [at(3_000)],
          event_name: ['browser.user_action.click'],
          'attributes.browser.css_selector': ['button.buy'],
        },
      ],
      startMs,
      at(5_000)
    );

    expect(visits.map(({ page, clickCount }) => [page, clickCount])).toEqual([
      ['/', 0],
      [null, 1],
    ]);
  });

  describe('a page load, which EDOT Browser logs at DOMContentLoaded but its span starts earlier', () => {
    const products = {
      '@timestamp': [at(0)],
      event_name: ['browser.navigation'],
      'attributes.url.full': ['https://shop.example.com/products'],
    };
    const cartLoad = {
      '@timestamp': [at(5_000)],
      name: ['documentLoad'],
      'attributes.url.full': ['https://shop.example.com/cart'],
    };
    const cartError = {
      '@timestamp': [at(5_200)],
      event_name: ['exception'],
      'attributes.exception.type': ['TypeError'],
      'attributes.url.full': ['https://shop.example.com/cart'],
    };
    const cart = {
      '@timestamp': [at(5_500)],
      event_name: ['browser.navigation'],
      'attributes.url.full': ['https://shop.example.com/cart?step=1'],
      'attributes.browser.navigation.same_document': [false],
    };

    it('starts its visit with the span, so the errors of the loading page stay on it', () => {
      const visits = buildPageVisits([products, cartLoad, cartError, cart], startMs, at(10_000));

      expect(visits).toEqual([
        expect.objectContaining({ page: '/products', endTime: at(5_000), errorCount: 0 }),
        expect.objectContaining({
          page: '/cart',
          url: 'https://shop.example.com/cart?step=1',
          startTime: at(5_000),
          errorCount: 1,
        }),
      ]);
    });

    it('lets no in-app navigation to the same page take over a span whose page load was not logged', () => {
      const inAppCart = {
        ...cart,
        'attributes.browser.navigation.same_document': [true],
      };
      const visits = buildPageVisits(
        [products, cartLoad, cartError, inAppCart],
        startMs,
        at(10_000)
      );

      expect(
        visits.map(({ page, startTime, errorCount }) => [page, startTime, errorCount])
      ).toEqual([
        ['/products', at(0), 1],
        ['/cart', at(5_500), 0],
      ]);
    });

    it('keeps the page load pending across an in-app navigation a router makes before DOMContentLoaded', () => {
      const routed = {
        '@timestamp': [at(5_300)],
        event_name: ['browser.navigation'],
        'attributes.url.full': ['https://shop.example.com/cart'],
        'attributes.browser.navigation.same_document': [true],
      };
      const visits = buildPageVisits(
        [products, cartLoad, cartError, routed, cart],
        startMs,
        at(10_000)
      );

      expect(
        visits.map(({ page, startTime, errorCount }) => [page, startTime, errorCount])
      ).toEqual([
        ['/products', at(0), 0],
        ['/cart', at(5_000), 1],
        ['/cart', at(5_300), 0],
      ]);
    });

    it('holds the page load navigation on the visit its span started, not on the in-app one after it', () => {
      const routed = {
        '@timestamp': [at(5_300)],
        event_name: ['browser.navigation'],
        'attributes.url.full': ['https://shop.example.com/cart'],
        'attributes.browser.navigation.same_document': [true],
      };
      const { events: held } = buildPageVisitsWithEvents(
        [products, cartLoad, cartError, routed, cart],
        startMs,
        at(10_000)
      );

      expect(held.map((visitEvents) => visitEvents.map(({ timestamp }) => timestamp))).toEqual([
        [at(0)],
        [at(5_500)],
        [at(5_300)],
      ]);
    });

    it('starts no visit for a span without its page view, which the summary does not count', () => {
      const visits = buildPageVisits([products, cartLoad, cartError], startMs, at(10_000));

      expect(visits.map(({ page, errorCount }) => [page, errorCount])).toEqual([['/products', 1]]);
    });
  });
});

describe('buildPageVisitsWithEvents', () => {
  const lcp = (offsetMs: number, value: number, url?: string): OtelEventFields => ({
    '@timestamp': [at(offsetMs)],
    event_name: ['browser.web_vital'],
    'attributes.browser.web_vital.name': ['lcp'],
    'attributes.browser.web_vital.value': [value],
    ...(url ? { 'attributes.url.full': [url] } : {}),
  });
  const view = (offsetMs: number, url: string): OtelEventFields => ({
    '@timestamp': [at(offsetMs)],
    event_name: ['browser.navigation'],
    'attributes.url.full': [url],
  });

  it('holds the page views and web vitals of each visit, which its details start from', () => {
    const { visits, events: held } = buildPageVisitsWithEvents(
      [
        view(0, 'https://shop.example.com/'),
        lcp(1_000, 1200),
        view(5_000, 'https://shop.example.com/cart'),
      ],
      startMs,
      at(8_000)
    );

    expect(visits.map(({ page }) => page)).toEqual(['/', '/cart']);
    expect(held.map((visitEvents) => visitEvents.map(({ kind }) => kind))).toEqual([
      ['page_view', 'web_vital'],
      ['page_view'],
    ]);
  });

  it('gives a web vital that names an earlier page to the visit of that page', () => {
    const { events: held } = buildPageVisitsWithEvents(
      [
        view(0, 'https://shop.example.com/'),
        view(5_000, 'https://shop.example.com/cart'),
        lcp(5_200, 900, 'https://shop.example.com/'),
      ],
      startMs,
      at(8_000)
    );

    expect(held.map((visitEvents) => visitEvents.map(({ kind }) => kind))).toEqual([
      ['page_view', 'web_vital'],
      ['page_view'],
    ]);
  });

  it('starts every visit with no requests, which are counted by the details', () => {
    const { visits } = buildPageVisitsWithEvents(
      [view(0, 'https://shop.example.com/')],
      startMs,
      at(1_000)
    );

    expect(visits[0]).toEqual(
      expect.objectContaining({ requestCount: 0, failedRequestCount: 0, transferSize: 0 })
    );
  });
});

const baseResponse = {
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, failed: 0 },
};

interface Rollup {
  clicks?: number;
  errors?: number;
  frustration?: number;
  requests?: number;
  failed?: number;
  bytes?: number;
}

const requestCounts = (requests = 0) => ({
  doc_count: requests,
  linked: { value: requests },
  unlinked: { doc_count: 0 },
});

const rollupResponse = (
  buckets: Rollup[],
  counts: {
    request?: number;
    click?: number;
    error?: number;
    frustration?: number;
    web_vital?: number;
  } = {}
): SearchResponse => ({
  ...baseResponse,
  hits: { hits: [] },
  aggregations: {
    counts: {
      buckets: {
        click: { doc_count: counts.click ?? 0 },
        error: { doc_count: counts.error ?? 0 },
        frustration: { doc_count: counts.frustration ?? 0 },
        web_vital: { doc_count: counts.web_vital ?? 0 },
      },
    },
    requests: requestCounts(counts.request),
    visits: {
      buckets: buckets.map((bucket) => ({
        doc_count: 0,
        clicks: { doc_count: bucket.clicks ?? 0 },
        errors: { doc_count: bucket.errors ?? 0 },
        frustration: { doc_count: bucket.frustration ?? 0 },
        requests: { ...requestCounts(bucket.requests), bytes: { value: bucket.bytes ?? null } },
        failed: { doc_count: bucket.failed ?? 0 },
      })),
    },
  },
});

const latestResponse = (latestMs?: number): SearchResponse => ({
  ...baseResponse,
  hits: { hits: [] },
  aggregations: { latest: { value: latestMs ?? null } },
});

interface ReplayTabBucket {
  key: string;
  events: {
    first: { value: number | null };
    last: { value: number | null };
    segments: { value: number };
  };
  snapshots: { segments: { value: number } };
  starts: { first: { hits: { hits: Array<{ fields?: Record<string, unknown[]> }> } } };
}

/** A tab bucket of the replay search's aggregation: one playable page load unless told otherwise. */
const replayTabBucket = (
  tabId: string,
  {
    segments = 1,
    snapshots = segments,
    trigger,
  }: { segments?: number; snapshots?: number; trigger?: string } = {}
): ReplayTabBucket => ({
  key: tabId,
  events: {
    first: { value: 1_000 },
    last: { value: 5_000 },
    segments: { value: segments },
  },
  snapshots: { segments: { value: snapshots } },
  starts: {
    first: {
      hits: {
        hits: trigger ? [{ fields: { 'attributes.elastic.replay.trigger': [trigger] } }] : [],
      },
    },
  },
});

const replayTabsResponse = (buckets: ReplayTabBucket[]): SearchResponse =>
  ({
    took: 1,
    timed_out: false,
    _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
    hits: { total: { value: 0, relation: 'eq' }, hits: [] },
    aggregations: { tabs: { buckets } },
  }) as unknown as SearchResponse;

describe('getSession and getSessionVisits', () => {
  let client: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

  beforeEach(() => {
    client = elasticsearchServiceMock.createElasticsearchClient();
  });

  interface Responses {
    summary?: SearchResponse<StoredSessionDocument>;
    /** The page views, page load spans and web vitals. */
    skeleton?: SearchResponse;
    /** The newest event of the session, in milliseconds. */
    latestMs?: number;
    markers?: SearchResponse;
    /** The clicks for the replay's markers. */
    clicks?: SearchResponse;
    /** The browser tabs that recorded the session, as the replay search aggregates them. */
    replayTabs?: ReplayTabBucket[];
    pageLoads?: SearchResponse;
    rollups?: SearchResponse;
  }

  /** Answers each search by what it asks for, as the skeleton's run side by side. */
  const answer = ({
    summary = summaryResponse(sessionSource({ start_time: START, end_time: at(10_000) })),
    skeleton = eventsResponse([]),
    latestMs,
    markers = eventsResponse([]),
    clicks = eventsResponse([]),
    replayTabs = [replayTabBucket('tab-1')],
    pageLoads = eventsResponse([]),
    rollups = rollupResponse([]),
  }: Responses) =>
    client.search.mockImplementation(async (request?: SearchRequest) => {
      if (request?.index === SESSIONS_INDEX_PATTERN) {
        return summary;
      }
      if (request?.index === REPLAY_INDEX) {
        return replayTabsResponse(replayTabs);
      }
      if (request?.aggs && 'latest' in request.aggs) {
        return latestResponse(latestMs);
      }
      if (request?.aggs && ('counts' in request.aggs || 'visits' in request.aggs)) {
        return rollups;
      }
      const query = JSON.stringify(request?.query);
      if (query.includes('browser.navigation_timing')) {
        return pageLoads;
      }
      if (query.includes('browser.user_action.click') && !query.includes('exception')) {
        return clicks;
      }
      return query.includes('documentLoad') ? skeleton : markers;
    });

  const skeletonEvents = [events[0], events[1], events[2], events[4]];
  const params = { serviceName: 'web', sessionId: 'abc', indices: LOCAL_INDICES };

  describe('getSession', () => {
    it('returns null when the session is not in the sessions index', async () => {
      client.search.mockResolvedValueOnce(summaryResponse());

      expect(await getSession(client, params)).toBeNull();
      expect(client.search).toHaveBeenCalledTimes(1);
      expect(client.search).toHaveBeenCalledWith({
        index: SESSIONS_INDEX_PATTERN,
        ignore_unavailable: true,
        allow_no_indices: true,
        size: 1,
        sort: [{ end_time: 'desc' }],
        query: {
          bool: {
            filter: [{ term: { 'service.name': 'web' } }, { term: { 'session.id': 'abc' } }],
          },
        },
      });
    });

    it('fails, rather than reports the session missing, when a cluster the search skipped may have it', async () => {
      const remote = resolveIndices(['eu-west']);
      const summary = summaryResponse();
      summary._clusters = {
        total: 2,
        successful: 1,
        skipped: 1,
        running: 0,
        partial: 0,
        failed: 0,
        details: {
          '(local)': { status: 'successful', indices: '', timed_out: false },
          'eu-west': { status: 'skipped', indices: '', timed_out: false },
        },
      };
      client.search.mockResolvedValueOnce(summary);

      await expect(getSession(client, { ...params, indices: remote })).rejects.toThrow(
        'skipped or failed on the clusters: eu-west'
      );
    });

    it('reads the events from the cluster its summary was found on', async () => {
      const remote = resolveIndices(['eu-west']);
      const summary = summaryResponse(sessionSource({ start_time: START, end_time: at(10_000) }));
      summary.hits.hits[0]._index = 'eu-west:digital-experience-sessions-browser-1';
      client.search.mockImplementation(async (request?: SearchRequest) =>
        request?.index === remote.browserSessions ? summary : eventsResponse([])
      );

      await getSession(client, { ...params, indices: remote });

      const [lookup, ...reads] = client.search.mock.calls.map(([request]) => request?.index);
      // The summary is looked up on every cluster searched, the events on its own alone.
      expect(lookup).toBe(
        'digital-experience-sessions-browser-*,eu-west:digital-experience-sessions-browser-*'
      );
      expect(reads.length).toBeGreaterThan(0);
      reads.forEach((index) => {
        expect(index).toEqual(['eu-west:traces-*.otel-*', 'eu-west:logs-*.otel-*']);
      });
    });

    it('builds the visits from the page views and web vitals alone, with what each did counted', async () => {
      answer({
        skeleton: eventsResponse(skeletonEvents),
        markers: eventsResponse([events[5]]),
        rollups: rollupResponse(
          [
            { clicks: 1, requests: 12, bytes: 2048.4 },
            { errors: 1, requests: 3, failed: 1 },
          ],
          { request: 15, click: 1, error: 1, web_vital: 1 }
        ),
      });

      const detail = await getSession(client, params);

      expect(detail?.session.sessionId).toBe('abc');
      expect(detail?.pageVisits).toEqual([
        expect.objectContaining({
          page: '/',
          webVitals: expect.objectContaining({ lcp: 1200 }),
          clickCount: 1,
          requestCount: 12,
          failedRequestCount: 0,
          transferSize: 2048,
        }),
        expect.objectContaining({
          page: '/cart',
          errorCount: 1,
          requestCount: 3,
          failedRequestCount: 1,
        }),
      ]);
      expect(detail?.pageVisitsTruncated).toBe(false);
      expect(detail?.counts).toEqual({
        request: 15,
        click: 1,
        error: 1,
        frustration: 0,
        web_vital: 1,
      });
      expect(detail?.markers.map(({ kind, name }) => [kind, name])).toEqual([
        ['error', 'TypeError'],
      ]);
      expect(detail?.markersTruncated).toBe(false);
    });

    it('loads only the names the visits are built from, and counts over the time between visits', async () => {
      answer({ skeleton: eventsResponse(skeletonEvents), rollups: rollupResponse([{}, {}]) });

      await getSession(client, params);

      const calls = client.search.mock.calls.map(([request]) => request);
      const skeleton = calls.find((request) => JSON.stringify(request).includes('documentLoad'));
      expect(skeleton).toEqual(
        expect.objectContaining({
          index: ['traces-*.otel-*', 'logs-*.otel-*'],
          size: SESSION_SKELETON_SIZE,
          track_total_hits: SESSION_SKELETON_SIZE + 1,
          sort: [{ '@timestamp': 'asc' }],
          _source: false,
        })
      );
      expect(JSON.stringify(skeleton?.query)).toContain('browser.web_vital');
      // Not the clicks, which a visit loads when it is opened.
      expect(JSON.stringify(skeleton?.query)).not.toContain('browser.user_action.click');
      expect(JSON.stringify(skeleton?.query)).toContain(SOURCE_SESSION_ID_FIELD);
      expect(JSON.stringify(skeleton?.query)).toContain(SOURCE_SERVICE_NAME_FIELD);
      expect(JSON.stringify(skeleton?.query)).toContain(TELEMETRY_SDK_LANGUAGE);

      const rollups = calls.find((request) => request?.aggs && 'counts' in request.aggs);
      expect(rollups).toEqual(expect.objectContaining({ size: 0 }));
      // The first visit takes what came before it, the last what comes after.
      expect(rollups?.aggs?.visits).toEqual(
        expect.objectContaining({
          date_range: expect.objectContaining({
            ranges: [{ to: at(5_000) }, { from: at(5_000) }],
          }),
        })
      );
    });

    it('asks for no visits to count when the session has no page views', async () => {
      answer({ skeleton: eventsResponse([]) });

      const detail = await getSession(client, params);

      expect(detail?.pageVisits).toEqual([]);
      const rollups = client.search.mock.calls
        .map(([request]) => request)
        .find((request) => request?.aggs && 'counts' in request.aggs);
      expect(rollups?.aggs).not.toHaveProperty('visits');
    });

    it('counts clicks, errors and frustration by event name or span name, as the journey lists them', async () => {
      answer({ skeleton: eventsResponse(skeletonEvents), rollups: rollupResponse([{}, {}]) });

      await getSession(client, params);

      const rollups = client.search.mock.calls
        .map(([request]) => request)
        .find((request) => request?.aggs && 'counts' in request.aggs);
      const clickFilters = JSON.stringify([
        rollups?.aggs?.counts,
        rollups?.aggs?.visits?.aggs?.clicks,
      ]);
      expect(clickFilters).toContain('"event_name"');
      expect(clickFilters).toMatch(/"terms":\{"name":\[[^\]]*browser\.user_action\.click/);
    });

    it('starts a visit with the first activity when there are no page views or web vitals', async () => {
      answer({
        skeleton: eventsResponse([]),
        markers: eventsResponse([events[3]]),
        rollups: rollupResponse([{ clicks: 1 }]),
      });

      const detail = await getSession(client, params);

      expect(detail?.pageVisits).toHaveLength(1);
      expect(detail?.pageVisits[0]).toEqual(
        expect.objectContaining({ page: '/', startTime: at(2_000), clickCount: 1 })
      );
    });

    it('puts a page load on the visit it started', async () => {
      answer({
        skeleton: eventsResponse(skeletonEvents),
        rollups: rollupResponse([{}, {}]),
        pageLoads: eventsResponse([
          {
            '@timestamp': [at(1_800)],
            event_name: ['browser.navigation_timing'],
            'attributes.url.full': ['https://shop.example.com/?ref=ad'],
            'attributes.browser.resource_timing.fetch_start': [2],
            'attributes.browser.resource_timing.response_end': [300],
            'attributes.browser.navigation_timing.load_event_end': [1_800],
          },
        ]),
      });

      const detail = await getSession(client, params);

      expect(detail?.pageVisits.map(({ load }) => load?.loadMs ?? null)).toEqual([1_800, null]);
    });

    it('flags page views cut off at their size, and ends the last visit at its last event', async () => {
      answer({
        skeleton: {
          ...eventsResponse(skeletonEvents, SESSION_SKELETON_SIZE + 1),
        },
        // Newer than the cut-off events, which is no sign the last visit lasted until then.
        latestMs: startMs + 9_000,
        rollups: rollupResponse([{}, {}]),
      });

      const detail = await getSession(client, params);

      expect(detail?.pageVisitsTruncated).toBe(true);
      expect(detail?.pageVisits.at(-1)).toEqual(
        expect.objectContaining({ page: '/cart', endTime: at(5_000), durationMs: 0 })
      );
    });

    it('cuts the visits to the most it shows', async () => {
      const manyViews = Array.from({ length: SESSION_MAX_VISITS + 2 }, (_, index) => ({
        '@timestamp': [at(index * 1_000)],
        event_name: ['browser.navigation'],
        'attributes.url.full': [`https://shop.example.com/p${index}`],
      }));
      answer({ skeleton: eventsResponse(manyViews) });

      const detail = await getSession(client, params);

      expect(detail?.pageVisits).toHaveLength(SESSION_MAX_VISITS);
      expect(detail?.pageVisitsTruncated).toBe(true);
    });

    it('flags markers cut off at their size', async () => {
      answer({
        skeleton: eventsResponse(skeletonEvents),
        markers: eventsResponse([events[5]], SESSION_MARKERS_SIZE + 1),
        rollups: rollupResponse([{}, {}]),
      });

      expect((await getSession(client, params))?.markersTruncated).toBe(true);
    });

    describe('click markers for the replay', () => {
      const withReplay = summaryResponse(
        sessionSource({ start_time: START, end_time: at(10_000), has_replay: true, click_count: 2 })
      );
      const clickEvent = (
        offsetMs: number,
        selector?: string,
        xpath?: string
      ): OtelEventFields => ({
        '@timestamp': [at(offsetMs)],
        event_name: ['browser.user_action.click'],
        ...(selector ? { 'attributes.browser.css_selector': [selector] } : {}),
        ...(xpath ? { 'attributes.target_xpath': [xpath] } : {}),
      });
      const clickSearches = () =>
        client.search.mock.calls
          .map(([request]) => request)
          .filter((request) => request?.size === SESSION_CLICK_MARKERS_SIZE);

      it('loads the clicks of a session with a replay, labelled with what was clicked', async () => {
        answer({
          summary: withReplay,
          skeleton: eventsResponse(skeletonEvents),
          clicks: eventsResponse([
            clickEvent(2_000, 'button.add'),
            clickEvent(3_000, undefined, '/html/body/a'),
          ]),
          rollups: rollupResponse([{}, {}]),
        });

        const detail = await getSession(client, params);

        expect(
          detail?.clickMarkers.map(({ kind, offsetMs, detail: label }) => [kind, offsetMs, label])
        ).toEqual([
          ['click', 2_000, 'button.add'],
          ['click', 3_000, '/html/body/a'],
        ]);
        expect(detail?.clickMarkersTruncated).toBe(false);
      });

      it('asks for the clicks alone, with their own size and only the fields a marker needs', async () => {
        answer({ summary: withReplay, skeleton: eventsResponse(skeletonEvents) });

        await getSession(client, params);

        const [request] = clickSearches();
        expect(clickSearches()).toHaveLength(1);
        expect(request?.track_total_hits).toBe(SESSION_CLICK_MARKERS_SIZE + 1);
        expect(request?.fields).toEqual(
          expect.arrayContaining(['@timestamp', 'event_name', 'attributes.browser.css_selector'])
        );
        expect(request?.fields).not.toContain('trace_id');
        const query = JSON.stringify(request?.query);
        expect(query).toContain('click');
        expect(query).not.toContain('exception');
        expect(query).not.toContain('rage_click');
      });

      it('asks only for the clicks of the tab whose recording the player plays', async () => {
        answer({
          summary: withReplay,
          skeleton: eventsResponse(skeletonEvents),
          replayTabs: [replayTabBucket('tab-2')],
        });

        await getSession(client, params);

        const [request] = clickSearches();
        expect(JSON.stringify(request?.query)).toContain(
          JSON.stringify({ term: { 'attributes.browser.tab.id': 'tab-2' } })
        );
        const [tabSearch] = client.search.mock.calls
          .map(([searched]) => searched)
          .filter((searched) => searched?.index === REPLAY_INDEX);
        expect(JSON.stringify(tabSearch?.query)).toContain('"abc"');
      });

      it('plays the first tab unless another is asked for, and lists them all', async () => {
        answer({
          summary: withReplay,
          skeleton: eventsResponse(skeletonEvents),
          replayTabs: [
            replayTabBucket('tab-1', { trigger: 'sampled' }),
            replayTabBucket('tab-2', { segments: 3, snapshots: 2, trigger: 'error' }),
          ],
        });

        const first = await getSession(client, params);

        expect(first?.replayTabId).toBe('tab-1');
        expect(first?.replayTabs).toEqual([
          {
            tabId: 'tab-1',
            startTimestamp: 1_000,
            endTimestamp: 5_000,
            segments: 1,
            playableSegments: 1,
            trigger: 'sampled',
          },
          {
            tabId: 'tab-2',
            startTimestamp: 1_000,
            endTimestamp: 5_000,
            segments: 3,
            playableSegments: 2,
            trigger: 'error',
          },
        ]);
      });

      it('scopes the clicks to the tab asked for, and to the first when the session has no such tab', async () => {
        answer({
          summary: withReplay,
          skeleton: eventsResponse(skeletonEvents),
          replayTabs: [replayTabBucket('tab-1'), replayTabBucket('tab-2')],
        });

        const second = await getSession(client, { ...params, replayTabId: 'tab-2' });
        const unknown = await getSession(client, { ...params, replayTabId: 'gone' });

        expect(second?.replayTabId).toBe('tab-2');
        expect(unknown?.replayTabId).toBe('tab-1');
        const [secondSearch, unknownSearch] = clickSearches();
        expect(JSON.stringify(secondSearch?.query)).toContain(
          '"attributes.browser.tab.id":"tab-2"'
        );
        expect(JSON.stringify(unknownSearch?.query)).toContain(
          '"attributes.browser.tab.id":"tab-1"'
        );
      });

      it('reads no trigger it does not know', async () => {
        answer({
          summary: withReplay,
          skeleton: eventsResponse(skeletonEvents),
          replayTabs: [replayTabBucket('tab-1', { trigger: 'manual' }), replayTabBucket('tab-2')],
        });

        const detail = await getSession(client, params);

        expect(detail?.replayTabs.map(({ trigger }) => trigger)).toEqual([null, null]);
      });

      it('loads the clicks of a session with a replay whose summary counts none yet', async () => {
        answer({
          summary: summaryResponse(
            sessionSource({
              start_time: START,
              end_time: at(10_000),
              has_replay: true,
              click_count: 0,
            })
          ),
          skeleton: eventsResponse(skeletonEvents),
          clicks: eventsResponse([clickEvent(2_000, 'button.add')]),
          rollups: rollupResponse([{}, {}]),
        });

        const detail = await getSession(client, params);

        expect(clickSearches()).toHaveLength(1);
        expect(detail?.clickMarkers).toHaveLength(1);
      });

      it('makes no click search when the session has no recording to play', async () => {
        answer({
          summary: withReplay,
          skeleton: eventsResponse(skeletonEvents),
          clicks: eventsResponse([clickEvent(2_000, 'button.add')]),
          replayTabs: [],
        });

        const detail = await getSession(client, params);

        expect(clickSearches()).toHaveLength(0);
        expect(detail?.clickMarkers).toEqual([]);
        expect(detail?.clickMarkersTruncated).toBe(false);
        expect(detail?.replayTabs).toEqual([]);
        expect(detail?.replayTabId).toBeNull();
      });

      it('flags clicks cut off at their size, and leaves the waterfall markers alone', async () => {
        answer({
          summary: withReplay,
          skeleton: eventsResponse(skeletonEvents),
          markers: eventsResponse([events[5]]),
          clicks: eventsResponse([clickEvent(2_000, 'button.add')], SESSION_CLICK_MARKERS_SIZE + 1),
          rollups: rollupResponse([{}, {}]),
        });

        const detail = await getSession(client, params);

        expect(detail?.clickMarkersTruncated).toBe(true);
        expect(detail?.markers.map(({ kind }) => kind)).toEqual(['error']);
        expect(detail?.markersTruncated).toBe(false);
      });

      it.each([
        ['has no replay', { has_replay: false, click_count: 2 }],
        ['does not say whether it has a replay', { click_count: 2 }],
      ])('makes no click search for a session that %s', async (_, fields) => {
        answer({
          summary: summaryResponse(
            sessionSource({ start_time: START, end_time: at(10_000), ...fields })
          ),
          skeleton: eventsResponse(skeletonEvents),
          clicks: eventsResponse([clickEvent(2_000, 'button.add')]),
        });

        const detail = await getSession(client, params);

        expect(clickSearches()).toHaveLength(0);
        expect(
          client.search.mock.calls.filter(([searched]) => searched?.index === REPLAY_INDEX)
        ).toHaveLength(0);
        expect(detail?.clickMarkers).toEqual([]);
        expect(detail?.clickMarkersTruncated).toBe(false);
      });
    });

    it('keeps the last page visit open until the newest raw event', async () => {
      answer({
        summary: summaryResponse(sessionSource({ start_time: START, end_time: at(3_000) })),
        skeleton: eventsResponse(skeletonEvents),
        latestMs: startMs + 6_000,
        rollups: rollupResponse([{}, {}]),
      });

      const detail = await getSession(client, params);

      // The summary ends at 3s, but the task has not summarized the events at 5s and 6s yet.
      expect(detail?.pageVisits.at(-1)).toEqual(
        expect.objectContaining({ page: '/cart', endTime: at(6_000), durationMs: 1_000 })
      );
    });

    it('opens a visit per page view, so reloading a page does not merge it into the last one', async () => {
      const load = (offsetMs: number) => ({
        '@timestamp': [at(offsetMs)],
        event_name: ['browser.navigation'],
        'attributes.url.full': ['https://shop.example.com/'],
      });
      const vital = (offsetMs: number, value: number) => ({
        '@timestamp': [at(offsetMs)],
        event_name: ['browser.web_vital'],
        'attributes.browser.web_vital.name': ['lcp'],
        'attributes.browser.web_vital.value': [value],
      });
      answer({
        summary: summaryResponse(sessionSource({ start_time: START, end_time: at(21_000) })),
        skeleton: eventsResponse([load(0), vital(1_000, 1200), load(20_000), vital(21_000, 2400)]),
        rollups: rollupResponse([{}, {}]),
      });

      const detail = await getSession(client, params);

      // Two loads of the same URL are two visits, each keeping the vitals it measured.
      expect(detail?.pageVisits.map(({ page, durationMs }) => ({ page, durationMs }))).toEqual([
        { page: '/', durationMs: 20_000 },
        { page: '/', durationMs: 1_000 },
      ]);
      expect(detail?.pageVisits.map(({ webVitals }) => webVitals.lcp)).toEqual([1200, 2400]);
    });

    it('does not throw when the summary has no start or end time', async () => {
      answer({
        summary: summaryResponse(sessionSource({})),
        skeleton: eventsResponse(skeletonEvents),
        rollups: rollupResponse([{}, {}]),
      });

      const detail = await getSession(client, params);

      expect(detail?.pageVisits.at(-1)?.endTime).toBe(at(5_000));
      const eventsRequest = client.search.mock.calls
        .map(([request]) => request)
        .find((request) => JSON.stringify(request?.query).includes('documentLoad'));
      expect(JSON.stringify(eventsRequest?.query?.bool?.filter)).not.toContain('range');
    });
  });

  describe('getSessionVisits', () => {
    const clickEvent = events[3];
    const eventsFor = (...hits: OtelEventFields[]) => eventsResponse(hits);
    /** The header and body of every search a call of msearch sent. */
    const searchesOfCall = (call: number) => client.msearch.mock.calls[call][0].searches ?? [];
    const msearchResponses = (...responses: SearchResponse[]) =>
      client.msearch.mockResolvedValue({
        took: 1,
        responses: responses.map((response) => ({ ...response, status: 200 })),
      });

    it('returns null when the session is not in the sessions index', async () => {
      client.search.mockResolvedValueOnce(summaryResponse());

      expect(await getSessionVisits(client, params, [at(0)])).toBeNull();
    });

    it('loads the events and requests of the visits asked for, between their starts', async () => {
      answer({ skeleton: eventsResponse(skeletonEvents) });
      msearchResponses(eventsFor(clickEvent), eventsFor());

      const response = await getSessionVisits(client, params, [at(0)]);

      expect(client.msearch).toHaveBeenCalledTimes(1);
      const searches = searchesOfCall(0);
      expect(searches).toHaveLength(4);
      const [header, eventsBody] = searches;
      expect(header).toEqual({
        index: ['traces-*.otel-*', 'logs-*.otel-*'],
        ignore_unavailable: true,
        allow_no_indices: true,
      });
      expect(eventsBody).toEqual(
        expect.objectContaining({
          size: SESSION_VISIT_EVENTS_SIZE,
          sort: [{ '@timestamp': 'asc' }],
        })
      );
      // The first visit has no lower bound, and ends where the next one starts.
      expect(JSON.stringify(eventsBody)).toContain(`"lt":"${at(5_000)}"`);
      const eventsQuery = JSON.stringify((eventsBody as { query?: unknown }).query);
      expect(eventsQuery).toContain('browser.user_action.click');
      // Not the page views and web vitals, which the visits were built from.
      expect(eventsQuery).not.toContain('browser.web_vital');
      expect(eventsQuery).not.toContain('browser.navigation');
      expect((searches[3] as { size?: number }).size).toBe(SESSION_VISIT_REQUESTS_SIZE);

      // Its page view and web vital, which the visits were built from, and the click it loaded.
      expect(response?.visits).toEqual([
        expect.objectContaining({
          startTime: at(0),
          events: [
            expect.objectContaining({ kind: 'page_view' }),
            expect.objectContaining({ kind: 'web_vital' }),
            expect.objectContaining({ kind: 'click' }),
          ],
          eventsTruncated: false,
          requests: [],
          requestsTruncated: false,
        }),
      ]);
    });

    it('bounds the last visit by nothing after it, and leaves out visits that are gone', async () => {
      answer({ skeleton: eventsResponse(skeletonEvents) });
      msearchResponses(eventsFor(), eventsFor());

      const response = await getSessionVisits(client, params, [at(5_000), at(1)]);

      expect(response?.visits.map(({ startTime }) => startTime)).toEqual([at(5_000)]);
      const [, eventsBody] = searchesOfCall(0);
      expect(JSON.stringify(eventsBody)).toContain(`"gte":"${at(5_000)}"`);
      expect(JSON.stringify(eventsBody)).not.toContain('"lt"');
    });

    it('loads nothing when none of the visits exists', async () => {
      answer({ skeleton: eventsResponse(skeletonEvents) });

      expect(await getSessionVisits(client, params, [at(1)])).toEqual({ visits: [] });
      expect(client.msearch).not.toHaveBeenCalled();
    });

    it('places a request on the visit it started in, and flags a visit cut off at its size', async () => {
      answer({ skeleton: eventsResponse(skeletonEvents) });
      const fetchRecord = (offsetMs: number, url: string): OtelEventFields => ({
        '@timestamp': [at(offsetMs)],
        event_name: ['browser.resource_timing'],
        'attributes.url.full': [url],
        'attributes.browser.resource_timing.initiator_type': ['fetch'],
        'attributes.browser.resource_timing.fetch_start': [100],
        'attributes.browser.resource_timing.response_end': [300],
      });
      msearchResponses(
        eventsResponse([], SESSION_VISIT_EVENTS_SIZE + 1),
        eventsResponse(
          [
            fetchRecord(2_300, 'https://shop.example.com/api/a'),
            fetchRecord(5_800, 'https://shop.example.com/api/b'),
          ],
          SESSION_VISIT_REQUESTS_SIZE + 1
        )
      );

      const response = await getSessionVisits(client, params, [at(0)]);

      // The second request started in the next visit, though the first one's window reaches it.
      expect(response?.visits[0].requests.map(({ url }) => url)).toEqual([
        'https://shop.example.com/api/a',
      ]);
      expect(response?.visits[0].eventsTruncated).toBe(true);
      expect(response?.visits[0].requestsTruncated).toBe(true);
    });

    describe('getSessionVisitMatches', () => {
      const matchesResponse = (...counts: number[]): SearchResponse => ({
        ...baseResponse,
        hits: { hits: [] },
        aggregations: { visits: { buckets: counts.map((count) => ({ doc_count: count })) } },
      });
      /** The search that counts matches: the one that has no events of its own to return. */
      const matchSearch = () =>
        client.search.mock.calls
          .map(([request]) => request)
          .find((request) => request?.size === 0 && request.aggs && 'visits' in request.aggs);

      it('returns null when the session is not in the sessions index', async () => {
        client.search.mockResolvedValueOnce(summaryResponse());

        expect(
          await getSessionVisitMatches(client, params, { search: 'cart', kinds: ['request'] })
        ).toBeNull();
      });

      it('lists the visits with a match, over the time between each start and the next', async () => {
        answer({ skeleton: eventsResponse(skeletonEvents), rollups: matchesResponse(0, 3) });

        const response = await getSessionVisitMatches(client, params, {
          search: 'cart',
          kinds: ['request', 'click'],
        });

        expect(response).toEqual({ startTimes: [at(5_000)] });
        expect(matchSearch()?.aggs?.visits).toEqual(
          expect.objectContaining({
            date_range: expect.objectContaining({
              ranges: [{ to: at(5_000) }, { from: at(5_000) }],
            }),
          })
        );
      });

      it('looks for the text, whatever its case, in the kinds asked for only', async () => {
        answer({ skeleton: eventsResponse(skeletonEvents), rollups: matchesResponse(1, 0) });

        await getSessionVisitMatches(client, params, { search: 'Pay*Now?', kinds: ['error'] });

        const query = JSON.stringify(matchSearch()?.query);
        // The wildcard characters of what was typed are text, not wildcards.
        expect(query).toContain('*Pay\\\\*Now\\\\?*');
        expect(query).toContain('"case_insensitive":true');
        expect(query).toContain('"match_phrase_prefix"');
        expect(query).toContain('"exception"');
        expect(query).not.toContain('browser.user_action.click');
        expect(query).toContain(SOURCE_SESSION_ID_FIELD);
      });

      it('looks in what the journey shows of each kind, so a visit found has rows that match', async () => {
        answer({ skeleton: eventsResponse(skeletonEvents), rollups: matchesResponse(1, 0) });

        await getSessionVisitMatches(client, params, { search: 'cart', kinds: ['click'] });
        const clickQuery = JSON.stringify(matchSearch()?.query);
        // A click is searched by its name and selector, not by the page it was on.
        expect(clickQuery).toContain('attributes.browser.css_selector');
        expect(clickQuery).not.toContain('url.full');

        client.search.mockClear();
        await getSessionVisitMatches(client, params, { search: 'cart', kinds: ['request'] });
        expect(JSON.stringify(matchSearch()?.query)).toContain('url.full');
      });

      it('finds a web vital on the visit of the page it measured, not the one open when it was reported', async () => {
        // LCP of the first page, reported just after the navigation to the second.
        const lateVital: OtelEventFields = {
          '@timestamp': [at(5_500)],
          event_name: ['browser.web_vital'],
          'attributes.browser.web_vital.name': ['lcp'],
          'attributes.browser.web_vital.value': [900],
          'attributes.url.full': ['https://shop.example.com/'],
        };
        answer({ skeleton: eventsResponse(skeletonEvents), markers: eventsResponse([lateVital]) });

        const response = await getSessionVisitMatches(client, params, {
          search: 'lcp',
          kinds: ['web_vital'],
        });

        expect(response).toEqual({ startTimes: [at(0)] });
        // Not found by when it was reported: no counts over the time between visits.
        expect(matchSearch()).toBeUndefined();
      });

      it('matches nothing without a kind, or without visits, and asks no search', async () => {
        answer({ skeleton: eventsResponse(skeletonEvents) });
        expect(await getSessionVisitMatches(client, params, { search: 'cart', kinds: [] })).toEqual(
          {
            startTimes: [],
          }
        );
        expect(matchSearch()).toBeUndefined();

        answer({ skeleton: eventsResponse([]) });
        expect(
          await getSessionVisitMatches(client, params, { search: 'cart', kinds: ['click'] })
        ).toEqual({ startTimes: [] });
        expect(matchSearch()).toBeUndefined();
      });
    });

    it('fails when a search of the visits fails', async () => {
      answer({ skeleton: eventsResponse(skeletonEvents) });
      client.msearch.mockResolvedValue({
        took: 1,
        responses: [
          { error: { type: 'search_phase_execution_exception', reason: 'boom' }, status: 500 },
          { ...eventsResponse([]), status: 200 },
        ],
      });

      await expect(getSessionVisits(client, params, [at(0)])).rejects.toThrow('boom');
    });
  });
});

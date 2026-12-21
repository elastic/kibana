/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SESSIONS_FRUSTRATION_VALUES, SESSIONS_JOURNEY_SIZE } from '../../../common/sessions';
import { routeKeyOfPageRef } from './page_ref';
import {
  sessionDocumentId,
  toEsqlRows,
  toHistogram,
  toIssuePages,
  toSessionDocuments,
  type EsqlRow,
} from './summary_documents';

const summaryRow = (overrides: EsqlRow = {}): EsqlRow => ({
  service: 'storefront-web',
  session: 'Session-A',
  start_time: '2026-11-10T10:00:00.000Z',
  end_time: '2026-11-10T10:05:00.000Z',
  event_count: 20,
  replay_start_count: 0,
  page_view_count: 3,
  page_load_count: 1,
  click_count: 4,
  js_error_count: 2,
  rage_click_count: 2,
  dead_click_count: 1,
  error_click_count: 0,
  frustration_count: 3,
  http_request_count: 5,
  http_failed_request_count: 1,
  // Nanoseconds, as the spans store them.
  http_request_duration_sum: 1_250_000_000,
  http_timed_request_count: 5,
  sampling_rate: 0.25,
  attribute_environment: 'production',
  attribute_user: 'Ana@Example.com',
  attribute_browser: 'Chrome',
  attribute_browser_version: '130',
  attribute_os: 'macOS',
  attribute_device: null,
  attribute_country_iso: 'ES',
  attribute_region: null,
  attribute_city: 'Madrid',
  attribute_app_version: '2.4.0',
  lcp_p75: 2100.5,
  lcp_samples: 4,
  lcp_good: 2,
  lcp_up_to_needs_improvement: 3,
  inp_p75: null,
  inp_samples: 0,
  inp_good: 0,
  inp_up_to_needs_improvement: 0,
  load_time_p75: 1800,
  load_time_samples: 1,
  // A single sample is a single value, the latest ones a list.
  load_time_values: 1800,
  lcp_values: [2000, 2010, 2100, 2500],
  ...overrides,
});

// The summary query returns the pages, each as its route and its URL split by a tab, in first-view
// order. The first page reports no route.
const JOURNEY: EsqlRow = {
  pages: [
    '\thttps://shop.example.com/',
    '/cart\thttps://shop.example.com/cart?item=1',
    '/cart\thttps://shop.example.com/cart?item=2',
  ],
  exit: '/checkout\thttps://shop.example.com/checkout#/done',
};

describe('toIssuePages', () => {
  const urls = [
    'https://shop.example/pay',
    'https://shop.example/cart?a=1',
    'https://shop.example/',
  ];
  const starts = [
    '2026-11-10T10:03:00.000Z',
    '2026-11-10T10:01:00.000Z',
    '2026-11-10T10:00:00.000Z',
  ];

  it('puts each issue on the page viewed last before it', () => {
    expect(
      toIssuePages(['2026-11-10T10:02:59.000Z', '2026-11-10T10:03:00.000Z'], urls, starts)
    ).toEqual(['/cart', '/pay']);
  });

  it('puts an issue before the first page view on the first page', () => {
    expect(toIssuePages('2026-11-10T09:59:00.000Z', urls, starts)).toEqual(['/']);
  });

  it('does not guess the page of an issue older than the retained visits', () => {
    expect(
      toIssuePages('2026-11-10T10:00:30.000Z', urls.slice(0, 2), starts.slice(0, 2), 3)
    ).toEqual([]);
  });

  it('lists a page once, however many issues it had', () => {
    expect(
      toIssuePages(['2026-11-10T10:01:10.000Z', '2026-11-10T10:01:20.000Z'], urls, starts)
    ).toEqual(['/cart']);
  });

  it('has none without issues, or without page views to tell the page by', () => {
    expect(toIssuePages(null, urls, starts)).toEqual([]);
    expect(toIssuePages('2026-11-10T10:02:00.000Z', [], null)).toEqual([]);
  });

  it('has none when the page views do not match their times', () => {
    expect(toIssuePages('2026-11-10T10:02:00.000Z', urls, starts.slice(0, 2))).toEqual([]);
  });

  it('names the page by its route when asked, or by its path when it reports none', () => {
    const refs = [
      '/pay\thttps://shop.example/pay',
      '\thttps://shop.example/cart?a=1',
      '/\thttps://shop.example/',
    ];

    expect(toIssuePages('2026-11-10T10:03:30.000Z', refs, starts, 3, routeKeyOfPageRef)).toEqual([
      '/pay',
    ]);
    expect(toIssuePages('2026-11-10T10:01:30.000Z', refs, starts, 3, routeKeyOfPageRef)).toEqual([
      '/cart',
    ]);
    expect(toIssuePages('2026-11-10T10:03:30.000Z', refs, starts)).toEqual(['/pay']);
  });
});

describe('toEsqlRows', () => {
  it('keys each row by its column names', () => {
    expect(
      toEsqlRows({
        columns: [
          { name: 'service', type: 'keyword' },
          { name: 'sessions', type: 'long' },
        ],
        values: [['a', 1]],
      })
    ).toEqual([{ service: 'a', sessions: 1 }]);
  });
});

describe('toSessionDocuments', () => {
  it('builds the summary from both rows of a session', () => {
    const [document] = toSessionDocuments([summaryRow(JOURNEY)]);

    expect(document).toEqual({
      session: { id: 'Session-A', sampling_rate: 0.25 },
      service: { name: 'storefront-web', version: '2.4.0' },
      start_time: '2026-11-10T10:00:00.000Z',
      end_time: '2026-11-10T10:05:00.000Z',
      duration_ms: 300_000,
      event_count: 20,
      page_view_count: 3,
      page_load_count: 1,
      click_count: 4,
      js_error_count: 2,
      rage_click_count: 2,
      dead_click_count: 1,
      error_click_count: 0,
      frustration_count: 3,
      frustration_targets: [],
      frustration_pages: [],
      js_error_pages: [],
      failed_request_pages: [],
      http_request_count: 5,
      http_failed_request_count: 1,
      http_request_duration: { sum_ms: 1250, count: 5 },
      bounced: false,
      has_replay: false,
      // In first-view order, query strings dropped, repeats kept once.
      journey: ['/', '/cart'],
      entry_page: '/',
      exit_page: '/done',
      // As Top pages names them: the route, or the path of a page that reports none.
      entry_route: '/',
      exit_route: '/checkout',
      journey_routes: ['/', '/cart'],
      js_error_routes: [],
      failed_request_routes: [],
      environment: 'production',
      user: { key: 'Ana@Example.com' },
      user_agent: { browser: 'Chrome', browser_version: '130', os: 'macOS', device: null },
      geo: { country_iso: 'ES', region: null, city: 'Madrid' },
      web_vitals: { lcp: 2100.5, inp: null, cls: null, fcp: null, ttfb: null },
      web_vital_samples: {
        lcp: { count: 4, good: 2, needs_improvement: 1, poor: 1 },
        inp: { count: 0, good: 0, needs_improvement: 0, poor: 0 },
        cls: { count: 0, good: 0, needs_improvement: 0, poor: 0 },
        fcp: { count: 0, good: 0, needs_improvement: 0, poor: 0 },
        ttfb: { count: 0, good: 0, needs_improvement: 0, poor: 0 },
      },
      // Each sample is stored as its 2% bucket, to 4 significant digits.
      load_time: { p75: 1800, count: 1, histogram: { values: [1817], counts: [1] } },
      web_vital_histograms: { lcp: { values: [2007, 2088, 2495], counts: [2, 1, 1] } },
      search: [
        'session-a',
        'ana@example.com',
        'chrome',
        'macos',
        'es',
        'madrid',
        '/done',
        '/',
        '/cart',
      ],
    });
  });

  const products = 'https://shop.example.com/products';
  const cartPage = 'https://shop.example.com/cart?step=1';
  const cartNavigation = '2026-11-10T10:00:05.500Z';
  const cartLoad = {
    pages: [products, cartPage],
    visit_count: 2,
    page_view_count: 2,
    visit_urls: [cartPage, products],
    visit_starts: [cartNavigation, '2026-11-10T10:00:00.000Z'],
    load_navigations: cartNavigation,
    document_urls: 'https://shop.example.com/cart',
    document_starts: '2026-11-10T10:00:05.000Z',
    js_error_times: '2026-11-10T10:00:05.200Z',
    failed_request_times: '2026-11-10T10:00:05.300Z',
  };

  it('attributes issues before DOMContentLoaded to the loading page without adding a visit', () => {
    const [document] = toSessionDocuments([summaryRow(cartLoad)]);

    expect(document).toMatchObject({
      journey: ['/products', '/cart'],
      page_view_count: 2,
      js_error_pages: ['/cart'],
      failed_request_pages: ['/cart'],
    });
  });

  it.each<[string, EsqlRow]>([
    ['an in-app navigation', { load_navigations: null }],
    ['a different page', { document_urls: 'https://shop.example.com/other' }],
    ['a span before the previous navigation', { document_starts: '2026-11-10T09:59:59.000Z' }],
    ['a span after the navigation', { document_starts: '2026-11-10T10:00:06.000Z' }],
  ])('does not move issues for %s', (_, overrides) => {
    const [document] = toSessionDocuments([summaryRow({ ...cartLoad, ...overrides })]);

    expect(document.js_error_pages).toEqual(['/products']);
    expect(document.failed_request_pages).toEqual(['/products']);
  });

  it('matches the load of a revisit without moving earlier issues to the returning page', () => {
    const [document] = toSessionDocuments([
      summaryRow({
        ...cartLoad,
        pages: [cartPage, products],
        visit_count: 3,
        page_view_count: 3,
        visit_urls: [cartPage, products, cartPage],
        visit_starts: [cartNavigation, '2026-11-10T10:00:03.000Z', '2026-11-10T10:00:01.000Z'],
        load_navigations: [cartNavigation, '2026-11-10T10:00:01.000Z'],
        document_urls: [cartPage, cartPage],
        document_starts: [cartLoad.document_starts, '2026-11-10T10:00:00.000Z'],
        failed_request_times: '2026-11-10T10:00:04.999Z',
      }),
    ]);

    expect(document.js_error_pages).toEqual(['/cart']);
    expect(document.failed_request_pages).toEqual(['/products']);
  });

  it('keeps the page load a router interrupts with an in-app navigation, as the session timeline does', () => {
    // The span starts the /cart load, the error follows, the router navigates in-app, and then the
    // load's navigation is logged at DOMContentLoaded
    const [document] = toSessionDocuments([
      summaryRow({
        ...cartLoad,
        pages: [products, cartPage],
        visit_count: 3,
        page_view_count: 3,
        visit_urls: [cartPage, cartPage, products],
        visit_starts: [cartNavigation, '2026-11-10T10:00:05.300Z', '2026-11-10T10:00:00.000Z'],
        js_error_times: '2026-11-10T10:00:05.200Z',
        failed_request_times: '2026-11-10T10:00:05.100Z',
      }),
    ]);

    expect(document.js_error_pages).toEqual(['/cart']);
    expect(document.failed_request_pages).toEqual(['/cart']);
  });

  it('does not extend the oldest retained visit across a truncated navigation', () => {
    const [document] = toSessionDocuments([
      summaryRow({
        ...cartLoad,
        visit_urls: cartPage,
        visit_starts: cartNavigation,
        document_starts: '2026-11-10T09:59:59.000Z',
      }),
    ]);

    expect(document.js_error_pages).toEqual([]);
    expect(document.failed_request_pages).toEqual([]);
  });

  it('does not blame the previous page for issues after a navigation without a URL', () => {
    const [document] = toSessionDocuments([
      summaryRow({
        ...cartLoad,
        visit_urls: ['', products],
        js_error_times: '2026-11-10T10:00:06.000Z',
      }),
    ]);

    expect(document.js_error_pages).toEqual([]);
    expect(document.failed_request_pages).toEqual(['/products']);
  });

  it('places JS errors and failed requests on a revisited URL without repeating it in the journey', () => {
    const home = 'https://shop.example.com/home';
    const cart = 'https://shop.example.com/cart';
    const [document] = toSessionDocuments([
      summaryRow({
        pages: [home, cart],
        exit: home,
        visit_count: 3,
        visit_urls: [home, cart, home],
        visit_starts: [
          '2026-11-10T10:02:00.000Z',
          '2026-11-10T10:01:00.000Z',
          '2026-11-10T10:00:00.000Z',
        ],
        js_error_times: ['2026-11-10T10:01:30.000Z', '2026-11-10T10:02:00.000Z'],
        failed_request_times: '2026-11-10T10:04:00.000Z',
      }),
    ]);

    expect(document.journey).toEqual(['/home', '/cart']);
    expect(document.js_error_pages).toEqual(['/cart', '/home']);
    expect(document.failed_request_pages).toEqual(['/home']);
  });

  it('names the pages of the journey, the issues and the entry and exit by their route', () => {
    const order = (id: number) => `/orders/{id}\thttps://shop.example.com/orders/${id}`;
    const [document] = toSessionDocuments([
      summaryRow({
        pages: ['\thttps://shop.example.com/', order(1), order(2)],
        exit: order(2),
        visit_count: 3,
        visit_urls: [order(2), order(1), '\thttps://shop.example.com/'],
        visit_starts: [
          '2026-11-10T10:02:00.000Z',
          '2026-11-10T10:01:00.000Z',
          '2026-11-10T10:00:00.000Z',
        ],
        js_error_times: '2026-11-10T10:02:30.000Z',
        failed_request_times: '2026-11-10T10:00:30.000Z',
      }),
    ]);

    // Two orders are one route, a page without a route is named by its path, and the paths stay.
    expect(document).toMatchObject({
      journey: ['/', '/orders/1', '/orders/2'],
      journey_routes: ['/', '/orders/{id}'],
      entry_route: '/',
      exit_route: '/orders/{id}',
      js_error_pages: ['/orders/2'],
      js_error_routes: ['/orders/{id}'],
      failed_request_pages: ['/'],
      failed_request_routes: ['/'],
    });
  });

  it('names the pages by their path when the events report no route, or when the query predates routes', () => {
    const [document] = toSessionDocuments([
      summaryRow({
        pages: ['https://shop.example.com/cart?a=1', '\thttps://shop.example.com/pay'],
        exit: 'https://shop.example.com/pay#/done',
      }),
    ]);

    expect(document).toMatchObject({
      journey_routes: ['/cart', '/pay'],
      entry_route: '/cart',
      exit_route: '/done',
    });
  });

  it('names a session that started on a page without a page load by its route', () => {
    const [document] = toSessionDocuments([
      summaryRow({
        page_view_count: 0,
        page_load_count: 0,
        pages: ['/product/{id}\t'],
        exit: '/product/{id}\t',
        visit_count: 0,
        visit_urls: null,
        visit_starts: null,
      }),
    ]);

    expect(document).toMatchObject({
      page_view_count: 0,
      entry_page: '/product/{id}',
      exit_page: '/product/{id}',
      journey: ['/product/{id}'],
      entry_route: '/product/{id}',
      exit_route: '/product/{id}',
    });
  });

  it('enters on the page the session started on, then follows its page views', () => {
    const [document] = toSessionDocuments([
      summaryRow({
        pages: [
          '/\t',
          '/cart\thttps://shop.example.com/cart',
          '/pay\thttps://shop.example.com/pay',
        ],
        exit: '/pay\thttps://shop.example.com/pay',
      }),
    ]);

    expect(document).toMatchObject({
      entry_page: '/',
      exit_page: '/pay',
      journey: ['/', '/cart', '/pay'],
      journey_routes: ['/', '/cart', '/pay'],
    });
  });

  it('does not repeat the start page its page load names with its URL', () => {
    const order = (id: number) => `/orders/{id}\thttps://shop.example.com/orders/${id}`;
    const [document] = toSessionDocuments([
      summaryRow({
        pages: ['/orders/{id}\t', order(1), order(2)],
        loaded_pages: [order(1)],
        exit: order(2),
      }),
    ]);

    expect(document).toMatchObject({
      entry_page: '/orders/1',
      journey: ['/orders/1', '/orders/2'],
      journey_routes: ['/orders/{id}'],
      entry_route: '/orders/{id}',
    });
  });

  it('keeps the start page when the first page view is an in-app navigation to the same route', () => {
    const order = (id: number) => `/orders/{id}\thttps://shop.example.com/orders/${id}`;
    const [document] = toSessionDocuments([
      summaryRow({
        pages: ['/orders/{id}\t', order(2)],
        loaded_pages: null,
        exit: order(2),
      }),
    ]);

    expect(document).toMatchObject({
      entry_page: '/orders/{id}',
      exit_page: '/orders/2',
      journey: ['/orders/{id}', '/orders/2'],
      bounced: false,
    });
  });

  it('has no routes without page views', () => {
    const [document] = toSessionDocuments([summaryRow({ pages: null, exit: null })]);

    expect(document).toMatchObject({
      journey_routes: [],
      entry_route: null,
      exit_route: null,
      js_error_routes: [],
      failed_request_routes: [],
    });
  });

  it('keeps as many distinct pages as the journey size, and no more', () => {
    const pages = Array.from(
      { length: SESSIONS_JOURNEY_SIZE + 5 },
      (_, index) => `/product/{id}\thttps://shop.example.com/product-${index}`
    );
    const [document] = toSessionDocuments([summaryRow({ pages, exit: pages[pages.length - 1] })]);

    expect(document.journey).toHaveLength(SESSIONS_JOURNEY_SIZE);
    // They share a route, which is one page for Top pages.
    expect(document.journey_routes).toEqual(['/product/{id}']);
    expect(document.exit_page).toBe(`/product-${SESSIONS_JOURNEY_SIZE + 4}`);
  });

  it('counts a visit that never left its landing page as a bounce', () => {
    const [single] = toSessionDocuments([summaryRow({ pages: ['https://shop.example/'] })]);
    const [several] = toSessionDocuments([
      summaryRow({ pages: ['https://shop.example/', 'https://shop.example/cart'] }),
    ]);
    const [none] = toSessionDocuments([summaryRow()]);

    expect(single.bounced).toBe(true);
    expect(several.bounced).toBe(false);
    // Without a captured page there was none to leave.
    expect(none.bounced).toBe(false);
  });

  it('has a replay when the session has a replay start record, one per recorded segment', () => {
    const [one] = toSessionDocuments([summaryRow({ replay_start_count: 1 })]);
    const [several] = toSessionDocuments([summaryRow({ replay_start_count: 3 })]);

    expect(one.has_replay).toBe(true);
    expect(several.has_replay).toBe(true);
  });

  it('keeps the sampling rate of the session, and 1 for one recorded in full', () => {
    const [sampled] = toSessionDocuments([summaryRow({ sampling_rate: 0.1 })]);
    const [full] = toSessionDocuments([summaryRow({ sampling_rate: null })]);

    expect(sampled.session.sampling_rate).toBe(0.1);
    expect(full.session.sampling_rate).toBe(1);
  });

  it('has no replay without a replay start record, as a value rather than a missing one', () => {
    const [none] = toSessionDocuments([summaryRow({ replay_start_count: 0 })]);
    const [missing] = toSessionDocuments([summaryRow({ replay_start_count: null })]);

    expect(none.has_replay).toBe(false);
    expect(missing.has_replay).toBe(false);
  });

  it('bounces on the pages seen, not the page views reported for one page', () => {
    const [document] = toSessionDocuments([
      summaryRow({
        pages: ['https://shop.example/', 'https://shop.example/?ref=ad'],
        page_view_count: 2,
      }),
    ]);

    expect(document.bounced).toBe(true);
    expect(document.page_view_count).toBe(2);
  });

  it('takes the entry and exit page from the last view when the journey is empty', () => {
    const [document] = toSessionDocuments([
      summaryRow({ pages: [], exit: 'https://shop.example.com/a?b' }),
    ]);

    expect(document).toMatchObject({ journey: [], entry_page: '/a', exit_page: '/a' });
  });

  it('has no pages without page views', () => {
    const [document] = toSessionDocuments([summaryRow({ pages: null, exit: null })]);

    expect(document).toMatchObject({ journey: [], entry_page: null, exit_page: null });
  });

  it('takes a single page URL, which ES|QL returns as a value rather than a list', () => {
    const [document] = toSessionDocuments([
      summaryRow({ pages: 'https://a.example.com/x|y', exit: [] }),
    ]);

    expect(document.journey).toEqual(['/x|y']);
  });

  it('has no load time without a page load that finished loading', () => {
    const [document] = toSessionDocuments([
      summaryRow({ load_time_p75: null, load_time_samples: 0, load_time_values: null }),
    ]);

    expect(document.load_time).toEqual({ p75: null, count: 0 });
  });

  it('counts no frustration for a row without the columns', () => {
    const [document] = toSessionDocuments([
      summaryRow({
        rage_click_count: null,
        dead_click_count: null,
        error_click_count: null,
        frustration_count: null,
      }),
    ]);

    expect(document).toMatchObject({
      rage_click_count: 0,
      dead_click_count: 0,
      error_click_count: 0,
      frustration_count: 0,
    });
  });

  it('keeps the frustrated selectors, and the page paths of the frustrated URLs, without repeats', () => {
    const [document] = toSessionDocuments([
      summaryRow({
        frustration_targets: ['#buy', 'button.promo', '#buy'],
        frustration_urls: [
          'https://shop.example.com/cart?item=1',
          'https://shop.example.com/cart?item=2',
          'https://shop.example.com/checkout?step=pay',
        ],
      }),
    ]);

    expect(document).toMatchObject({
      frustration_targets: ['#buy', 'button.promo'],
      frustration_pages: ['/cart', '/checkout'],
    });
  });

  it('takes a single frustrated selector and URL, which ES|QL returns as values rather than lists', () => {
    const [document] = toSessionDocuments([
      summaryRow({ frustration_targets: '#buy', frustration_urls: 'https://shop.example.com/' }),
    ]);

    expect(document).toMatchObject({ frustration_targets: ['#buy'], frustration_pages: ['/'] });
  });

  it('keeps the frustrated selectors and pages with the most signals, in the order the query ranks them', () => {
    // The query returns them by signals, most first, which is not their sorted order.
    const ranked = Array.from({ length: 30 }, (_, index) =>
      String(index).padStart(2, '0')
    ).reverse();
    const [document] = toSessionDocuments([
      summaryRow({
        frustration_targets: ranked.map((index) => `#target-${index}`),
        frustration_urls: ranked.flatMap((index) => [
          `https://shop.example.com/page-${index}?q=1`,
          `https://shop.example.com/page-${index}?q=2`,
        ]),
      }),
    ]);

    const kept = ranked.slice(0, SESSIONS_FRUSTRATION_VALUES);
    expect(document.frustration_targets).toEqual(kept.map((index) => `#target-${index}`));
    expect(document.frustration_pages).toEqual(kept.map((index) => `/page-${index}`));
  });

  it('has no application version when the events report none', () => {
    const [document] = toSessionDocuments([summaryRow({ attribute_app_version: null })]);

    expect(document.service).toEqual({ name: 'storefront-web', version: null });
  });

  it('falls back to "Mobile" or "Desktop" from browser.mobile without a device model or type', () => {
    const deviceOf = (overrides: EsqlRow) =>
      toSessionDocuments([summaryRow(overrides)])[0].user_agent.device;

    expect(deviceOf({ attribute_mobile: 'true' })).toBe('Mobile');
    expect(deviceOf({ attribute_mobile: 'false' })).toBe('Desktop');
    expect(deviceOf({ attribute_device: 'iPhone', attribute_mobile: 'true' })).toBe('iPhone');
    expect(deviceOf({ attribute_mobile: null })).toBeNull();
  });

  it('skips rows without a session, an application or times', () => {
    expect(
      toSessionDocuments([
        summaryRow({ session: null }),
        summaryRow({ service: '' }),
        summaryRow({ end_time: null }),
      ])
    ).toEqual([]);
  });

  it('skips a session whose only events in the window are replay start records', () => {
    // The start records are not counted in a session's times, so the query returns none for it.
    expect(
      toSessionDocuments([
        summaryRow({ start_time: null, end_time: null, event_count: 0, replay_start_count: 2 }),
      ])
    ).toEqual([]);
  });
});

describe('sessionDocumentId', () => {
  it('tells the same session id of two applications apart', () => {
    expect(sessionDocumentId('a', 'session')).not.toBe(sessionDocumentId('b', 'session'));
    expect(sessionDocumentId('a', 'session')).toBe(sessionDocumentId('a', 'session'));
  });
});

describe('toHistogram', () => {
  it('stores each sample as its 2% bucket, in ascending order, with the samples in it', () => {
    expect(toHistogram([2500, 2000, 2010, 2100], 4)).toEqual({
      values: [2007, 2088, 2495],
      counts: [2, 1, 1],
    });
  });

  it('keeps a sample that is not positive as it is, like a CLS of 0', () => {
    expect(toHistogram([0, 0, 0.1], 3)).toEqual({ values: [0, 0.1005], counts: [2, 1] });
  });

  it('scales the counts up to every sample of a session that had more than it keeps', () => {
    // 50 kept of 200: each kept sample stands for four.
    const histogram = toHistogram([...Array(25).fill(1000), ...Array(25).fill(3000)], 200);

    expect(histogram?.counts).toEqual([100, 100]);
  });

  it('has no histogram without samples, and skips what is not a number', () => {
    expect(toHistogram(null, 0)).toBeUndefined();
    expect(toHistogram([], 0)).toBeUndefined();
    expect(toHistogram(['x', null, Number.NaN], 3)).toBeUndefined();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout-oblt';

export const ES_ARCHIVES = {
  RUM_TEST_DATA: 'x-pack/solutions/observability/plugins/ux/e2e/fixtures/rum_test_data',
};

export const TIME_RANGE = {
  rangeFrom: '2021-01-18T12:00:00.000Z',
  rangeTo: '2021-01-18T13:00:00.000Z',
};

/**
 * From `TIME_RANGE` to now: the applications list reads EDOT Browser applications from the mock
 * sessions, which are recent, and Classic RUM ones from the 2021 archive.
 */
export const LIST_TIME_RANGE = { rangeFrom: TIME_RANGE.rangeFrom, rangeTo: 'now' };

/**
 * Has page loads in both sources inside `TIME_RANGE`: Classic RUM in `RUM_TEST_DATA` and EDOT
 * Browser in the mock OTel data.
 */
export const SERVICE_NAME = 'elastic-co-frontend';

/** The other EDOT Browser applications of the mock OTel data (`otel_rum_data.ndjson`). */
export const OTEL_APPS = {
  shop: 'otel-shop',
  checkout: 'otel-checkout',
  /** The only one in `STAGING_ENVIRONMENT`. */
  docs: 'otel-docs',
  /** The only one without an environment ("Not defined"). */
  blog: 'otel-blog',
} as const;

/** The page loads of `OTEL_APPS.shop` inside `TIME_RANGE`, as its Overview KPI shows them. */
export const OTEL_SHOP_PAGE_LOADS = '5';

/**
 * Of the page loads of `OTEL_APPS.shop`, three are from Chrome on macOS in Germany, one from Safari
 * on iOS in France, and one has no browser. The OS is in `browser.platform`, one of the
 * alternatives the sessions read too.
 */
export const OTEL_SHOP_CHROME_PAGE_LOADS = '3';
export const OTEL_SHOP_SAFARI_PAGE_LOADS = '1';

export const STAGING_ENVIRONMENT = 'staging';

// The vitals and errors of the fixture carry no route or URL, as from an app that reports no
// routes, so no page has any. Nor are there route changes.
const NO_SIGNALS = {
  routeChanges: 0,
  lcpP75Ms: null,
  inpP75Ms: null,
  clsP75: null,
  lcpSamples: null,
  inpSamples: null,
  clsSamples: null,
  jsErrors: null,
};

// Nor do they carry a browser, system, device or country, so no segment has any.
const NO_SEGMENT_SIGNALS = { lcpP75Ms: null, inpP75Ms: null, jsErrors: null };

/**
 * The usage of `OTEL_APPS.shop` inside `TIME_RANGE`; every duration is a
 * single sample, so the percentiles are exact.
 */
export const OTEL_SHOP_USAGE = {
  topPages: [
    {
      url: 'https://otel-shop.example.com/',
      pageLoads: 3,
      loadTimeP75Ms: null,
      apdex: null,
      apdexSamples: 0,
      ...NO_SIGNALS,
    },
    {
      url: 'https://otel-shop.example.com/products',
      pageLoads: 2,
      loadTimeP75Ms: 1200,
      // Under the default T of 3 s; only one of the two page loads has a load time.
      apdex: 1,
      apdexSamples: 1,
      ...NO_SIGNALS,
    },
  ],
  // A page load without browser attributes and a click without a selector sit in no row.
  breakdowns: {
    pageLoads: 5,
    // No region or city: the fixture's visitors have no GeoIP subdivisions
    regions: [],
    cities: [],
    browsers: [
      { name: 'Chrome', pageLoads: 3, ...NO_SEGMENT_SIGNALS },
      { name: 'Safari', pageLoads: 1, ...NO_SEGMENT_SIGNALS },
    ],
    operatingSystems: [
      { name: 'macOS', pageLoads: 3, ...NO_SEGMENT_SIGNALS },
      { name: 'iOS', pageLoads: 1, ...NO_SEGMENT_SIGNALS },
    ],
    devices: [
      { name: 'MacBook Pro', pageLoads: 3, ...NO_SEGMENT_SIGNALS },
      { name: 'iPhone', pageLoads: 1, ...NO_SEGMENT_SIGNALS },
    ],
    countries: [
      { name: 'DE', pageLoads: 3, ...NO_SEGMENT_SIGNALS },
      { name: 'FR', pageLoads: 1, ...NO_SEGMENT_SIGNALS },
    ],
  },
  // The vitals of the fixture carry no country, so the country map has nothing to draw.
  hasCountryVitals: false,
  topClicks: [
    { cssSelector: '#add-to-cart', tagName: 'BUTTON', count: 2 },
    { cssSelector: '.nav-link', tagName: 'A', count: 1 },
  ],
  totalClicks: 4,
  // The frustration documents are not clicks: they add to `frustration` and not to `totalClicks`.
  frustration: { rageClicks: 1, deadClicks: 1, errorClicks: 0, total: 2, sessions: 1 },
  frustratedElements: [
    {
      cssSelector: '#pay',
      tagName: 'BUTTON',
      rageClicks: 1,
      deadClicks: 1,
      errorClicks: 0,
      total: 2,
      sessions: 1,
      topPage: '/products',
    },
  ],
  frustratedPages: [
    { page: '/products', rageClicks: 1, deadClicks: 1, errorClicks: 0, total: 2, sessions: 1 },
  ],
} as const;

/**
 * A JS error group's histogram of the Errors tab: its 24 buckets, from the errors per bucket
 * (`{ [index]: count }`). Over the hour of `TIME_RANGE` a bucket is 2.5 minutes.
 */
export const errorHistogram = (counts: Record<number, number>): number[] =>
  Array.from({ length: 24 }, (_, index) => counts[index] ?? 0);

/** What the Errors tab's histograms are split by: `TIME_RANGE` as the route returns it. */
export const ERRORS_HISTOGRAM_RANGE = {
  start: TIME_RANGE.rangeFrom,
  end: TIME_RANGE.rangeTo,
};

/** The Errors tab of `OTEL_APPS.shop` inside `TIME_RANGE`. */
export const OTEL_SHOP_ERRORS = [
  {
    // SHA-256 of `TypeError|checkout@app.js`: the type and the frame, without its line and column.
    fingerprint: 'c49bfe714b7d2a3fbe8b61e02d68b13836d19ad99a886e571c79e6088e63ba96',
    type: 'TypeError',
    stacktrace: 'TypeError: x is undefined\n    at checkout (app.js:10:5)',
    message: 'x is undefined',
    count: 1,
    lastSeen: '2021-01-18T12:20:00.000Z',
    // 12:20, the ninth bucket
    histogram: errorHistogram({ 8: 1 }),
  },
] as const;

/** The Network tab of `OTEL_APPS.shop` inside `TIME_RANGE`. */
export const OTEL_SHOP_NETWORK = {
  httpRequests: [
    {
      method: 'GET',
      url: 'https://otel-shop.example.com/api',
      count: 4,
      p95Ms: 12.5,
      failedCount: 0,
      failedRatio: 0,
    },
    {
      method: 'POST',
      url: 'https://otel-shop.example.com/api/checkout',
      count: 1,
      p95Ms: 50,
      failedCount: 1,
      failedRatio: 1,
    },
  ],
  /**
   * The trace of the slowest request of `POST /api/checkout`, a group of one request, which a
   * backend service (`otel-shop-api`) has a span in. The four `GET /api` requests tie in duration,
   * so any of their traces may be its slowest, and none has a backend span. The span is an OTel
   * SDK's, with no `processor.event`, so APM has no transaction to open the trace by. Its
   * `traceIndices`, the indices of APM's settings, are left out as they depend on the deployment.
   */
  checkoutTrace: {
    traceId: '00000000000000000000000000000a05',
    startTime: '2021-01-18T12:32:30.000Z',
    durationMs: 50,
    backendSpanCount: 1,
    openableInApm: false,
  },
  getApiTraceIds: [
    '00000000000000000000000000000a01',
    '00000000000000000000000000000a02',
    '00000000000000000000000000000a03',
    '00000000000000000000000000000a04',
  ],
  slowestResources: [
    {
      url: 'https://otel-shop.example.com/static/app.js',
      initiatorType: 'script',
      renderBlocking: true,
      count: 1,
      p75Ms: 1800,
      transferSizeP75Bytes: 120000,
    },
    {
      url: 'https://otel-shop.example.com/static/style.css',
      initiatorType: 'link',
      renderBlocking: false,
      count: 1,
      p75Ms: 900,
      transferSizeP75Bytes: 20000,
    },
    {
      url: 'https://otel-shop.example.com/static/logo.svg',
      initiatorType: 'img',
      renderBlocking: false,
      count: 1,
      p75Ms: 300,
      transferSizeP75Bytes: 4096,
    },
  ],
} as const;

export const createRole = (feature: KibanaRole['kibana'][number]['feature']): KibanaRole => ({
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature, spaces: ['*'] }],
});

export const DIGITAL_EXPERIENCE_READ_ROLE = createRole({
  digital_experience: ['read'],
  apm: ['read'],
});

/** Digital Experience without APM, whose routes the app reads its data through. */
export const DIGITAL_EXPERIENCE_ONLY_ROLE = createRole({ digital_experience: ['read'] });

/** An existing APM user that was never granted Digital Experience. */
export const APM_ONLY_ROLE = createRole({ apm: ['read'] });

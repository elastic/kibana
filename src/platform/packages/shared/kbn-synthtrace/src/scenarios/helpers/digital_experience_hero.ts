/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  createSeededRandom,
  edotBrowser,
  type EdotBrowserDocument,
  type EdotBrowserEvent,
  type EdotBrowserPage,
  type EdotBrowserSessionDocument,
  type ReplayAnnotation,
  type EdotBrowserScriptedPage,
  type EdotBrowserSite,
  type EdotBrowserUser,
  type SynthtraceGenerator,
  type Timerange,
} from '@kbn/synthtrace-client';
import {
  DISTRO_VERSION_WITH_SESSIONS,
  PRODUCTION_ENVIRONMENT,
  type DigitalExperienceApp,
  type DigitalExperienceScenarioOpts,
} from './digital_experience_apps';

/**
 * The hero session: one scripted session of checkout-web that every demo of the Digital Experience
 * features uses, so that a click map, a funnel, a journey, an annotation or an alert always has the
 * same well-known session to point at. It is written once per run, with the `heroSession` scenario
 * option, and is the same session every time: only its date moves with the run.
 *
 * Ava Carter buys a pair of shoes: home, product, cart, address, payment and order result. The
 * product page has a poor LCP (a slow hero image), the cart request is slow, and on the payment
 * page she clicks the card logos (a dead click), applies a promo code that throws (an error
 * click), hammers Pay now while the gateway fails (a rage click, then an error click) and finally
 * pays on her second try (the conversion).
 */
export const HERO_SESSION_ID = 'c0ffee00-0000-4000-a000-000000000001';
export const HERO_TAB_ID = 'c0ffee00-0000-4000-a000-0000000000a1';
export const HERO_USER: EdotBrowserUser = {
  id: 'usr_hero0001',
  email: 'ava.carter@example.com',
  fullName: 'Ava Carter',
  account: 'Trail&Co',
};
const HERO_SERVICE_NAME = 'checkout-web';
/**
 * The hero session starts this long after the start of the run. Anchored to the run's start, the
 * one value every worker of a run agrees on, so exactly one of them writes the session.
 */
const HERO_OFFSET_FROM_START_MS = 60_000;

const PRODUCT_IMAGE = '/assets/img/products/trail-1.webp';

/**
 * The pages that only the hero session visits, on the origin of checkout-web. Their requests never
 * fail by chance: every failure of the hero session is part of the script.
 */
const heroPages = (origin: string): EdotBrowserPage[] => [
  {
    path: '/',
    resources: [
      { path: '/assets/img/home/hero.webp', initiatorType: 'img', sizeBytes: 140_000 },
    ],
    requests: [{ method: 'GET', url: `${origin}/api/promotions`, failureRate: 0 }],
    clickTargets: [
      { tagName: 'A', cssSelector: 'section.hero > a.cta' },
      { tagName: 'A', cssSelector: 'nav.main-nav > a:nth-child(1)' },
    ],
  },
  {
    path: '/products/trail-running-shoes',
    route: '/products/{name}',
    resources: [
      // The hero image is what makes the page slow: it is large and its CDN is cold
      {
        path: PRODUCT_IMAGE,
        initiatorType: 'img',
        sizeBytes: 640_000,
        durationFactor: 14,
      },
    ],
    requests: [
      { method: 'GET', url: `${origin}/api/products/trail-running-shoes`, failureRate: 0 },
    ],
    clickTargets: [
      {
        tagName: 'BUTTON',
        cssSelector: '#add-to-cart',
        otelAttributes: { action: 'add-to-cart' },
        request: { method: 'POST', url: `${origin}/api/cart/items` },
      },
      { tagName: 'IMG', cssSelector: 'div.gallery > img:nth-child(1)' },
    ],
  },
  {
    path: '/cart',
    requests: [
      // The cart summary takes seconds to load
      { method: 'GET', url: `${origin}/api/cart`, failureRate: 0, latencyFactor: 14 },
    ],
    clickTargets: [{ tagName: 'A', cssSelector: 'a.checkout-button' }],
  },
];

/** The pages of checkout-web that the hero session visits, without chance failures. */
const withoutChanceFailures = (page: EdotBrowserPage): EdotBrowserPage => ({
  ...page,
  requests: page.requests?.map((request) => ({ ...request, failureRate: 0 })),
});

/** What the hero does, page by page, in the order of the story. */
export const HERO_SCRIPT: readonly EdotBrowserScriptedPage[] = [
  {
    path: '/',
    dwellMs: 7_000,
    load: { lcp: 1_800 },
    clicks: [{ selector: 'section.hero > a.cta', atMs: 4_000, reaction: 'works' }],
  },
  {
    path: '/products/trail-running-shoes',
    dwellMs: 14_000,
    // A poor LCP: over the 4 s threshold
    load: { fcp: 1_500, lcp: 4_900 },
    clicks: [{ selector: '#add-to-cart', atMs: 9_000, reaction: 'works' }],
  },
  {
    path: '/cart',
    dwellMs: 9_000,
    load: { lcp: 2_200 },
    clicks: [{ selector: 'a.checkout-button', atMs: 6_000, reaction: 'works' }],
  },
  {
    path: '/checkout/shipping',
    dwellMs: 16_000,
    load: { lcp: 1_700 },
    clicks: [
      { selector: '#address-line-1', atMs: 2_000, reaction: 'works' },
      { selector: '#continue-to-payment', atMs: 12_500, reaction: 'works' },
    ],
  },
  {
    path: '/checkout/payment',
    dwellMs: 62_000,
    load: { lcp: 2_000 },
    clicks: [
      { selector: 'div.accepted-cards > img:nth-child(1)', atMs: 7_000, reaction: 'nothing' },
      { selector: '#apply-promo', atMs: 15_000, reaction: 'fails' },
      // The gateway fails: five clicks in a row, then a retry that goes through
      { selector: '#pay-now', atMs: 34_000, burst: 5, reaction: 'fails' },
      { selector: '#pay-now', atMs: 52_000, reaction: 'works' },
    ],
  },
  {
    path: '/checkout/confirmation',
    dwellMs: 12_000,
    load: { lcp: 1_600 },
    clicks: [{ selector: 'a.continue-shopping', atMs: 8_000, reaction: 'works' }],
  },
];

const PAYMENT_PATH = '/checkout/payment';
const PAYMENT_ENDPOINT_SUFFIX = '/api/payment';
/** How long the caption about the failed payment stays over the recording. */
const PAYMENT_CAPTION_DURATION_MS = 5_000;

/**
 * What the recorder flags in the hero's replay, for the demo of in-session annotations: a timeline
 * marker on the rage click burst on Pay now, a caption at the failed payment request and a marker
 * on the payment that goes through. The times come from what the session did, so they stay on the
 * story whatever the run's date: the burst is the first click of the repeated ones, the failed
 * request is the first payment answered with a 5xx, the success the last click on the page.
 */
export const getHeroAnnotations = (
  documents: readonly EdotBrowserSessionDocument[],
  events: readonly EdotBrowserEvent[]
): ReplayAnnotation[] => {
  const payment = documents.find(({ path }) => path === PAYMENT_PATH);
  if (!payment) {
    return [];
  }
  const clickTimes = [...payment.clickTimes].sort((a, b) => a - b);
  const repeated = new Set(payment.repeatedClickTimes ?? []);
  const firstRepeated = clickTimes.findIndex((time) => repeated.has(time));
  const burstStart = firstRepeated > 0 ? clickTimes[firstRepeated - 1] : undefined;
  const succeededAt = clickTimes[clickTimes.length - 1];
  const failedRequest = events
    .flatMap((event) => event.serialize())
    .flatMap((doc) =>
      'name' in doc &&
      String(doc.attributes?.['url.full']).endsWith(PAYMENT_ENDPOINT_SUFFIX) &&
      Number(doc.attributes?.['http.response.status_code']) >= 500
        ? [
            {
              time: Number(doc['@timestamp']),
              status: Number(doc.attributes?.['http.response.status_code']),
            },
          ]
        : []
    )
    .sort((a, b) => a.time - b.time)[0];

  return [
    ...(burstStart === undefined
      ? []
      : [
          {
            time: burstStart,
            data: { type: 'timelineMarker', text: 'Rage click on Pay now' },
          } satisfies ReplayAnnotation,
        ]),
    ...(failedRequest === undefined
      ? []
      : [
          {
            time: failedRequest.time,
            data: { type: 'caption', text: `Payment API returned ${failedRequest.status}` },
          } satisfies ReplayAnnotation,
          {
            time: failedRequest.time + PAYMENT_CAPTION_DURATION_MS,
            data: { type: 'caption', text: null },
          } satisfies ReplayAnnotation,
        ]),
    ...(succeededAt === undefined || succeededAt === burstStart
      ? []
      : [
          {
            time: succeededAt,
            data: { type: 'timelineMarker', text: 'Payment succeeded' },
          } satisfies ReplayAnnotation,
        ]),
  ];
};

export const getHeroApp = (apps: readonly DigitalExperienceApp[]): DigitalExperienceApp => {
  const app = apps.find(({ serviceName }) => serviceName === HERO_SERVICE_NAME);
  if (!app) {
    throw new Error(`The hero session needs ${HERO_SERVICE_NAME} in the catalogue`);
  }
  return app;
};

/** When the hero session starts in a run. */
export const getHeroStart = (from: number): number => from + HERO_OFFSET_FROM_START_MS;

/** The events of the hero session, with its replay. */
export const buildHeroEvents = (
  start: number,
  opts: Pick<
    DigitalExperienceScenarioOpts,
    'withPageRoute' | 'backendSpans' | 'includeRawAttribution' | 'environments' | 'replaySize'
  > & { environment: string },
  app: DigitalExperienceApp
): EdotBrowserEvent[] => {
  const random = createSeededRandom(`hero-session:${HERO_SESSION_ID}`);
  const { origin } = app.site;
  const heroOnlyPaths = new Set(heroPages(origin).map(({ path }) => path));
  const site: EdotBrowserSite = {
    ...app.site,
    pages: [
      ...app.site.pages
        .filter(({ path }) => !heroOnlyPaths.has(path))
        .map(withoutChanceFailures),
      ...heroPages(origin),
    ],
  };
  const environment = opts.environments ? PRODUCTION_ENVIRONMENT : opts.environment;
  const client = edotBrowser
    .app({
      serviceName: app.serviceName,
      serviceVersion: app.versions[0].version,
      environment,
      distroVersion: DISTRO_VERSION_WITH_SESSIONS,
    })
    .client(edotBrowser.browserProfiles.chromeMacos, {
      sessionId: HERO_SESSION_ID,
      tabId: HERO_TAB_ID,
      user: HERO_USER,
      includeRawAttribution: opts.includeRawAttribution,
    });
  const { events, documents } = edotBrowser.sessionWithDocuments({
    start,
    client,
    site,
    health: edotBrowser.healthProfiles.healthy,
    random,
    pageViews: HERO_SCRIPT.length,
    script: HERO_SCRIPT,
    frustrationRandom: createSeededRandom(`hero-session:${HERO_SESSION_ID}:frustration`),
    reportPageRoutes: opts.withPageRoute,
    backendSpans: opts.backendSpans,
  });
  const replay = edotBrowser.replaySession({
    visits: [{ client, documents }],
    trigger: 'sampled',
    size: opts.replaySize,
    random: createSeededRandom(`hero-session:${HERO_SESSION_ID}:replay`),
    annotations: getHeroAnnotations(documents, events),
  });
  return [...events, ...replay];
};

/** The generator of the hero session: all its events, in the window of the run that holds its start. */
export const generateHeroSession = (
  range: Timerange,
  opts: DigitalExperienceScenarioOpts & { environment: string; from: number },
  app: DigitalExperienceApp
): SynthtraceGenerator<EdotBrowserDocument> => {
  const start = getHeroStart(opts.from);
  // A run can be split in windows, each generated on its own: only the one that holds the start
  // writes the session.
  const events =
    start >= range.from.getTime() && start < range.to.getTime()
      ? buildHeroEvents(start, opts, app)
      : [];
  return range
    .interval('1m')
    .generator<EdotBrowserDocument>((_timestamp, index) => (index === 0 ? events : []));
};

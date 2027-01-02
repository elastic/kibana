/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EdotLog } from '../edot_shared/edot_log';
import type { FeatureFlagEvaluation } from '../edot_shared/feature_flags';
import type { OtelLogDocument } from '../otel_logs';
import type { Serializable } from '../serializable';
import type {
  EdotBrowserClient,
  EdotBrowserUser,
  HttpInstrumentation,
  NavigationTimingType,
  ResourceTimingValues,
} from './edot_browser_client';
import type { EdotBackendSpanDocument } from './edot_backend_span';
import type { EdotBrowserSpanDocument } from './edot_browser_span';
import { sample, type Distribution, type HealthProfile } from './health_profiles';
import { between, pick, pickWeighted, randomHex } from '../edot_shared/random';
import { inferPageRoute, RESOURCE_TIMING_EVENT, URL_TEMPLATE } from './page_route';
import { resourceTimings } from './resource_timings';
import { createSeededRandom } from '../utils/seeded_random';

export interface EdotBrowserResource {
  /** Path on the site origin, or an absolute URL for third-party resources. */
  path: string;
  initiatorType: 'script' | 'link' | 'img' | 'css' | 'other';
  sizeBytes: number;
  renderBlocking?: boolean;
  /** Multiplies the health profile's resource duration, e.g. for large images. */
  durationFactor?: number;
  /**
   * Share of page loads that load the resource, e.g. for lazy-loaded chunks and images below the
   * fold. Loaded by every page load when unset.
   */
  probability?: number;
}

export interface EdotBrowserOutage {
  start: number;
  end: number;
  failureRate: number;
  /** The endpoint's status codes when unset. */
  failureStatusCodes?: readonly number[];
}

/**
 * A time when the network is slower than usual for the visitor, like a CDN edge or a carrier with a
 * bad hour: page loads and requests that happen during it take `networkFactor` times as long.
 */
export interface EdotBrowserNetworkSlowdown {
  start: number;
  end: number;
  networkFactor: number;
}

export interface EdotBrowserRequest {
  method: string;
  /**
   * Path on the site origin, or an absolute URL for cross-origin requests. `{id}` is replaced by
   * one of `ids` on every request, and the two come together: one without the other throws.
   */
  url: string;
  /** The values `{id}` takes in `url`, one picked per request: a family of URLs like `/api/orders/{id}`. */
  ids?: readonly string[];
  instrumentation?: HttpInstrumentation;
  /** Overrides the health profile's failure rate for this endpoint. */
  failureRate?: number;
  /** Status codes to pick from when the request fails. */
  failureStatusCodes?: readonly number[];
  /**
   * Times when the endpoint is down, from `start` up to `end`. A request sent then fails at the
   * outage's rate instead of the endpoint's.
   */
  outages?: readonly EdotBrowserOutage[];
  /** Multiplies the health profile's HTTP latency. */
  latencyFactor?: number;
  /**
   * A share of the requests, `rate`, that take `factor` times longer than the others, e.g. on a
   * cold cache. Their p95 is then far above the median.
   */
  slowTail?: { rate: number; factor: number };
  /** Size of the request body in bytes. Fetch only: XHR doesn't report it. Sampled for POSTs when unset. */
  bodySizeBytes?: number;
}

export interface EdotBrowserClickTarget {
  tagName: string;
  /**
   * In the format of the user-action instrumentation: ids and `:nth-child`, no `:nth-of-type`.
   * Unset for an element the instrumentation can't build a selector for.
   */
  cssSelector?: string;
  /** The element's `data-otel-*` attributes, without the prefix. */
  otelAttributes?: Record<string, string>;
  /**
   * The `aria-label` of a button or link. EDOT Browser names a click after it when the element
   * has no `data-otel-action`.
   */
  label?: string;
  /**
   * The visible text of a button or link, which names a click that has neither a
   * `data-otel-action` nor a label. EDOT Browser never reads the text of other elements, so it is
   * unset for an image, a field or a plain container, and their clicks are named by selector.
   */
  text?: string;
  /** Request fired by clicking the element. */
  request?: EdotBrowserRequest;
  /** How often users click the element compared to the other ones of the page, 1 when unset. */
  weight?: number;
  /**
   * Share of the clicks that get no reaction from the page, like a price label, an image or a
   * disabled button. 0 for an element that fires a request or that reacts by itself (a link or a
   * form field), the health profile's dead click rate otherwise, when unset.
   */
  deadClickRate?: number;
  /** Uncaught exceptions that clicking the element throws. */
  exceptions?: readonly EdotBrowserRatedException[];
  /**
   * How much longer than the page's usual interaction the element's handler takes to paint, 1 when
   * unset: an element with a heavy handler (a rich text editor, a filter that re-renders a long
   * list) makes the INP of the documents it is clicked in that many times worse.
   */
  inpFactor?: number;
  /**
   * How the element's interactions split their time between input delay, processing and
   * presentation delay, as relative weights. A share of the default split when unset.
   */
  inpPhases?: { inputDelay: number; processing: number; presentation: number };
  /**
   * Share of the sessions (0 to 1) that leave the site when clicking the element failed and the user
   * gave up retrying, like a shopper whose add to cart keeps failing. Needs `abandonRandom`.
   */
  abandonRate?: number;
}

/**
 * A frame of a JavaScript stack trace. Every browser writes it its own way: `at function
 * (url:line:column)` in Chromium, `function@url:line:column` in Firefox and Safari.
 */
export interface EdotBrowserStackFrame {
  /**
   * An `async ` prefix marks the frames that continue after an await. Empty for an anonymous
   * function, which has no name to show.
   */
  functionName: string;
  /** Path on the site origin, or an absolute URL. The site's main script when unset. */
  file?: string;
  /** Minified bundles are a single line, so 1 when unset. */
  line?: number;
  /** Stable for a file and function when unset, so the same frame always reads the same. */
  column?: number;
}

export interface EdotBrowserExceptionTemplate {
  /** Unset for what isn't an error, like a promise rejected with a string. */
  type?: string;
  message: string;
  /** How often the exception happens compared to the other ones of the site, 1 when unset. */
  weight?: number;
  /**
   * The engines of the browsers that throw it, for what only one of them does: a message that
   * JavaScriptCore words, or the URL of an extension. Every engine when unset.
   */
  engines?: ReadonlyArray<EdotBrowserClient['browserEngine']>;
  /**
   * The call stacks the exception is thrown from, innermost frame first. Every occurrence reports
   * the stack of one of them, always with the same frames and positions, so each stack is a group
   * of occurrences. One generic stack in the main script when unset.
   */
  stacks?: ReadonlyArray<readonly EdotBrowserStackFrame[]>;
  /**
   * The stack trace exactly as it is written, for what doesn't follow the usual format. `null`
   * leaves it out, as for a cross-origin "Script error." that has no stack. Overrides `stacks`.
   */
  rawStacktrace?: string | null;
}

/** An uncaught exception that happens on a share of the clicks of an element or views of a page. */
export type EdotBrowserRatedException = EdotBrowserExceptionTemplate & {
  /** Share of the clicks or page views that throw it, from 0 to 1. */
  rate: number;
  /**
   * Throws on every click in the sessions it hits, a share `rate` of them, instead of on a share
   * of the clicks: a bug that depends on the user's state, which retrying doesn't get past.
   */
  persistent?: boolean;
};

/** The element that web-vitals reports as the largest contentful paint of a page. */
export interface EdotBrowserLcpElement {
  /** The element, as web-vitals writes its `target`. */
  selector: string;
  /**
   * The image the element paints: the path of one of the page's resources, as `resources` writes
   * it. A text element when unset. On a page load that doesn't load the image, the largest paint is
   * the page's heading.
   */
  resource?: string;
  /**
   * When the browser finds the image: `early` when the HTML names it (an `<img>` or a preload), right
   * after the document arrives, or `late` when only the page's script or a stylesheet does (a
   * client-rendered image or a CSS background), once the scripts have run. A late image shows as a
   * long resource load delay, the first thing to fix in an LCP breakdown. `early` when unset.
   */
  discovery?: 'early' | 'late';
}

export interface EdotBrowserPage {
  path: string;
  /**
   * The route the app tells EDOT Browser about with `setPageRoute()` or the `pageRoute` option,
   * like `/products/{name}`, written as `url.template`. Without it the route is inferred from the
   * path, which only replaces ID-like segments with `{id}`.
   */
  route?: string;
  /** How often users visit the page compared to the other ones of the site, 1 when unset. */
  weight?: number;
  resources?: readonly EdotBrowserResource[];
  /** Requests fired when the page is shown. */
  requests?: readonly EdotBrowserRequest[];
  clickTargets?: readonly EdotBrowserClickTarget[];
  /** Uncaught exceptions of the page itself, on top of the site's, each on a share of its views. */
  exceptions?: readonly EdotBrowserRatedException[];
  /**
   * The largest contentful paint of the page. Without it, the first image of the page's own
   * resources, or the heading of a page without one.
   */
  lcpElement?: EdotBrowserLcpElement;
  /** The element that shifts the most, written as CLS attribution's `largestShiftTarget`. */
  layoutShiftTarget?: string;
  /**
   * On a step of the site's `journey`: the CSS selector of the click target that moves on to the
   * next step. The user clicks it before leaving the page, and stops there when it keeps failing.
   */
  exitTarget?: string;
}

export interface EdotBrowserSite {
  origin: string;
  pages: readonly EdotBrowserPage[];
  /** Resources loaded by every full page load. */
  resources?: readonly EdotBrowserResource[];
  /** Uncaught exceptions specific to this app, on top of common ones. */
  exceptions?: readonly EdotBrowserExceptionTemplate[];
  /**
   * The paths of the pages of a flow that users go through in order, like the steps of a checkout:
   * a session shows them one after the other and ends on the last one, unless it stops on a step
   * whose `exitTarget` fails. Sessions of a site without one pick their pages by weight.
   */
  journey?: readonly string[];
}

/** When the session takes place: from `start` on, or ending at `end`. */
type SessionAnchor = { start: number; end?: undefined } | { end: number; start?: undefined };

export type EdotBrowserSessionOptions = SessionAnchor & {
  client: EdotBrowserClient;
  site: EdotBrowserSite;
  health: HealthProfile;
  pageViews: number;
  /** How long the user stays on a page once it is usable, in milliseconds. */
  dwell?: Distribution;
  /** Probability that a page view after the first is a full document load, not an SPA route change. */
  hardNavigationRate?: number;
  /** The user comes back to a session that is already running, which doesn't start a new one. */
  resumed?: boolean;
  /**
   * Whether the app reports uncaught exceptions, true when unset. Turn it off to simulate an
   * environment where the error instrumentation is disabled.
   */
  reportExceptions?: boolean;
  /**
   * Whether the app reports resource timings, true when unset. Turn it off to simulate an
   * environment where the resource timing instrumentation is disabled. The pages still load their
   * resources, so they take as long: only the timing entries are left out.
   */
  reportResourceTimings?: boolean;
  /**
   * Whether the app has a backend that continues the trace of its own requests, false when unset:
   * most requests to the app's origin then get a server span of `<app>-api` in their trace, and a
   * few don't, as when the browser did not send the trace context to the service (see
   * `BACKEND_PROPAGATION_RATE`). Requests to other origins never do, and neither do failures
   * without a response.
   */
  backendSpans?: boolean;
  /**
   * Whether the logs carry the route of the page as `url.template`, true when unset. Turn it off to
   * simulate an SDK that doesn't add page routes, or an app that sets `pageRoute: false`.
   */
  reportPageRoutes?: boolean;
  /**
   * The user signs in during the session: page loads from `atDocument` on (counted from 0) carry
   * the user, like an app that calls `setUser()` after its login page. A session with fewer page
   * loads signs in on its last one.
   */
  signIn?: { user: EdotBrowserUser; atDocument: number };
  /**
   * Reports rage, dead and error clicks, like EDOT Browser's frustration detection, drawing from
   * this source of its own so that the rest of the session stays as it is. None when unset.
   */
  frustrationRandom?: () => number;
  /**
   * Times when the network is slower for this visitor, applied at the time of every page load and
   * request. A session that ends at `end` is planned twice when one may overlap it, to find where it
   * starts first, drawing as many random numbers as it would once.
   */
  networkSlowdowns?: readonly EdotBrowserNetworkSlowdown[];
  /**
   * The feature flags the app evaluates when a page loads, written as `feature_flag.evaluation`
   * events of every full page load once its scripts have run. None when unset.
   */
  featureFlags?: readonly FeatureFlagEvaluation[];
  /**
   * Decides whether a user leaves after a click failed, for click targets with an `abandonRate`,
   * drawing from this source of its own so that sessions that don't leave stay as they are. Nobody
   * leaves early when unset.
   */
  abandonRandom?: () => number;
  /** Whether the visitor clicks, true when unset. Crawlers don't. */
  clicks?: boolean;
  random?: () => number;
};

export type EdotBrowserDocument =
  | OtelLogDocument
  | EdotBrowserSpanDocument
  // The server side of a browser request's trace, when the app has a backend
  | EdotBackendSpanDocument;
export type EdotBrowserEvent = Serializable<EdotBrowserDocument>;

const MIN_RESOURCES = 3;
// Pages with fewer resources of their own are padded with common ones up to 3-8 entries
const MAX_RESOURCES = 8;
// Real pages load many more resources than that, so a page can bring up to this many of its own
const MAX_OWN_RESOURCES = 40;
const MOBILE_SLOWDOWN = 1.4;
const DEFAULT_FAILURE_STATUS_CODES = [500, 502, 503, 504] as const;

const ID_PLACEHOLDER = '{id}';
const RELOAD_RATE = 0.1;
// From a third of the rage clicks of the average user to three times as many, for a few of them
const MIN_IMPATIENCE = 0.3;
const IMPATIENCE_SPREAD = 2.8;
// Many short bounces, most views in the tens of seconds and a long tail of minutes-long reads
const DEFAULT_DWELL: Distribution = { median: 10_000, sigma: 1 };
const MIN_DWELL_MS = 500;

const FILLER_RESOURCES: readonly EdotBrowserResource[] = [
  { path: '/static/js/vendor.4f1c2a.js', initiatorType: 'script', sizeBytes: 420_000 },
  { path: '/static/media/inter-latin.woff2', initiatorType: 'css', sizeBytes: 48_000 },
  { path: '/static/js/runtime.9b3e1d.js', initiatorType: 'script', sizeBytes: 6_000 },
  { path: '/favicon.ico', initiatorType: 'other', sizeBytes: 4_000 },
  { path: '/static/media/logo.svg', initiatorType: 'img', sizeBytes: 9_000 },
  { path: 'https://www.googletagmanager.com/gtag/js', initiatorType: 'script', sizeBytes: 140_000 },
];

// UI framework internals, which live in a shared chunk of the page: what a render error passes
// through before it reaches the component that threw it
const FRAMEWORK_SCRIPT = '/static/js/vendor.4f1c2a.js';
const FRAMEWORK_FRAMES: readonly EdotBrowserStackFrame[] = [
  'renderWithHooks',
  'updateFunctionComponent',
  'beginWork',
  'performUnitOfWork',
  'workLoopSync',
  'renderRootSync',
  'performConcurrentWorkOnRoot',
  'workLoop',
  'flushWork',
  'MessagePort.performWorkUntilDeadline',
].map((functionName) => ({ functionName, file: FRAMEWORK_SCRIPT }));

const DEFAULT_STACK: readonly EdotBrowserStackFrame[] = [
  { functionName: 'render' },
  { functionName: 'commitRoot', file: FRAMEWORK_SCRIPT },
  { functionName: 'performWork', file: FRAMEWORK_SCRIPT },
];

const FETCH_FAILURE_STACK: readonly EdotBrowserStackFrame[] = [
  { functionName: 'fetchJson' },
  { functionName: 'async loadData' },
];

const REQUEST_FAILURE_STACK: readonly EdotBrowserStackFrame[] = [
  { functionName: 'handleResponse' },
  { functionName: 'async fetchJson' },
  { functionName: 'async loadData' },
];

/**
 * The TypeError of reading `property` of `variable` when it is `undefined` or `null`, once per
 * engine as each words it, so that every browser reports the message it really shows.
 */
export const readPropertyErrors = <T extends Omit<EdotBrowserExceptionTemplate, 'message'>>(
  {
    variable,
    property,
    value = 'undefined',
  }: { variable: string; property: string; value?: 'undefined' | 'null' },
  template: T
): Array<T & EdotBrowserExceptionTemplate> => [
  {
    ...template,
    type: 'TypeError',
    message: `Cannot read properties of ${value} (reading '${property}')`,
    engines: ['chromium'],
  },
  {
    ...template,
    type: 'TypeError',
    message: `can't access property "${property}", ${variable} is ${value}`,
    engines: ['firefox'],
  },
  {
    ...template,
    type: 'TypeError',
    message: `${value} is not an object (evaluating '${variable}.${property}')`,
    engines: ['webkit'],
  },
];

// What every app throws now and then, the harmless ResizeObserver loop the most often
const COMMON_EXCEPTIONS: readonly EdotBrowserExceptionTemplate[] = [
  {
    type: 'Error',
    message: 'ResizeObserver loop completed with undelivered notifications.',
    weight: 4,
    stacks: [[{ functionName: 'ResizeObserver.<anonymous>' }]],
  },
  ...readPropertyErrors(
    { variable: 'items', property: 'map' },
    {
      weight: 3,
      stacks: [
        // The same error from two call paths: two groups
        [{ functionName: 'renderItems' }, { functionName: 'List' }, ...FRAMEWORK_FRAMES],
        [{ functionName: 'renderRows' }, { functionName: 'DataTable' }, ...FRAMEWORK_FRAMES],
      ],
    }
  ),
  ...readPropertyErrors(
    { variable: 'element', property: 'addEventListener', value: 'null' },
    {
      stacks: [
        [
          { functionName: 'attachListeners' },
          { functionName: 'useEffect' },
          { functionName: 'commitHookEffectListMount', file: FRAMEWORK_SCRIPT },
        ],
      ],
    }
  ),
  ...[
    { message: 'gtag is not defined', engines: ['chromium', 'firefox'] as const },
    { message: "Can't find variable: gtag", engines: ['webkit'] as const },
  ].map(({ message, engines }) => ({
    type: 'ReferenceError',
    message,
    engines,
    stacks: [[{ functionName: 'trackEvent' }, { functionName: 'HTMLButtonElement.onclick' }]],
  })),
  {
    type: 'ChunkLoadError',
    message: 'Loading chunk 742 failed.',
    stacks: [
      [
        { functionName: 'onerror', file: FRAMEWORK_SCRIPT },
        { functionName: 'HTMLScriptElement.onerror', file: FRAMEWORK_SCRIPT },
      ],
    ],
  },
];

// How a fetch that gets no response rejects in each engine
const FETCH_FAILURE_MESSAGES: Readonly<Record<BrowserEngine, string>> = {
  chromium: 'Failed to fetch',
  firefox: 'NetworkError when attempting to fetch resource.',
  webkit: 'Load failed',
};

const DEFAULT_CLICK_TARGETS: readonly EdotBrowserClickTarget[] = [
  { tagName: 'A', cssSelector: 'nav.main-nav > a:nth-child(2)' },
  {
    tagName: 'BUTTON',
    cssSelector: 'button.menu-toggle',
  },
  { tagName: 'INPUT', cssSelector: '#search' },
  { tagName: 'DIV', cssSelector: '#main > div.card:nth-child(3)' },
];

/*
 * How a session is built
 *
 * A session is generated in two phases, planning and simulation.
 *
 * Planning (`planDocuments`) decides the session's structure and timing, without emitting anything:
 * - The session is a sequence of page views (`PageView`), back to back. Each page view shows one
 *   page of the site from `start` to `end`. The user interacts with it from `from` on, which is
 *   when the page is usable: right away for an SPA route change, or once a full page load is done.
 *   After that, the user stays on the page for a sampled dwell time.
 * - Page views are grouped into documents (`DocumentPlan`), the way a browser sees them. A
 *   document starts with a full page load, followed by any number of SPA route changes on the
 *   same document, and is hidden right before the next full page load or at the session end.
 * - Each document carries its `PageLoadPlan`: all timings of the page load, sampled up front.
 *   That makes the length of every page view, and so of the session, known before simulating.
 * - Plans start at time 0. `session()` then moves them to the requested `start`, or so that the
 *   session ends at `end`.
 *
 * Simulation (`simulateDocument`) turns each planned document into events, from load to hide:
 * - `loadDocument` emits the page load (navigation, resource and navigation timing, TTFB, FCP
 *   and LCP) from the load plan, and derives the `DocumentState` the later steps share.
 * - `interactWithPage` emits what the user does on each page view: requests fired by the page,
 *   clicks, the requests they fire, uncaught exceptions, retries of clicks that failed or did
 *   nothing and, with `frustrationRandom`, the rage, dead and error clicks among them. Signals
 *   follow their causes: slow responses get rage clicks, failures error clicks, and elements that
 *   don't react dead clicks. `routeChange` emits the soft navigation of each SPA route change.
 * - `hideDocument` emits CLS and INP, which web-vitals reports once the document is hidden.
 *
 * Planning and simulation draw from the same `random` source, planning first. A seed therefore
 * reproduces a session exactly, but any change to the order of draws changes seeded output.
 */

interface SessionContext {
  client: EdotBrowserClient;
  site: EdotBrowserSite;
  health: HealthProfile;
  random: () => number;
  /** Mobile devices are slower at everything. */
  slowdown: number;
  networkSlowdowns: readonly EdotBrowserNetworkSlowdown[];
  reportExceptions: boolean;
  reportResourceTimings: boolean;
  reportPageRoutes: boolean;
  backendSpans: boolean;
  frustrationRandom?: () => number;
  /**
   * Multiplies how often the user rage-clicks, drawn from `frustrationRandom` once per session:
   * most users are patient, a few lose it quickly.
   */
  impatience: number;
  /** Whether each persistent exception hits the session, drawn the first time it could. */
  persistentHits: Map<EdotBrowserRatedException, boolean>;
  featureFlags: readonly FeatureFlagEvaluation[];
  abandonRandom?: () => number;
  clicks: boolean;
}

/** One page shown during the session. Its events stay within `[start, end]`. */
interface PageView {
  page: EdotBrowserPage;
  start: number;
  /** When the page is usable and the user starts interacting with it. */
  from: number;
  end: number;
}

/** Timings of a full page load, in milliseconds relative to the navigation start. */
interface PageLoadPlan {
  fetchStart: number;
  documentTimings: ResourceTimingValues;
  responseStart: number;
  responseEnd: number;
  fcp: number;
  lcp: number;
  resources: Array<{
    resource: EdotBrowserResource;
    timings: ResourceTimingValues;
    nextHopProtocol: string;
  }>;
  domInteractive: number;
  domContentLoadedEventStart: number;
  domContentLoadedEventEnd: number;
  domComplete: number;
  loadEventEnd: number;
  /** The resource timing instrumentation collects the entries after the load event, when idle. */
  resourcesReportedAt: number;
  clsValue: number;
  /** Unset when nothing shifted. */
  largestShiftTime?: number;
  inpValue: number;
  /** The image of the largest contentful paint, when the page load loaded it. */
  lcpResource?: { path: string; timings: ResourceTimingValues };
}

/** A full page load and its SPA route changes, until the next full load or the session end. */
export interface DocumentPlan {
  navigationType: NavigationTimingType;
  load: PageLoadPlan;
  /** The first page view loads the document, the others are route changes. */
  pageViews: [PageView, ...PageView[]];
  hiddenAt: number;
}

/** A loaded document, and the CLS and INP values reported for it once it is hidden. */
interface DocumentState {
  /** Resource timings are relative to the time origin of the document. */
  timeOrigin: number;
  navigationType: string;
  clsValue: number;
  /** Time of the largest layout shift, unset when nothing shifted. */
  largestShiftTime?: number;
  inpValue: number;
  /** The page the document loaded, route changes aside. */
  page: EdotBrowserPage;
  /** When DOMContentLoaded and the load event ended, for the load state of the vitals. */
  domContentLoadedAt: number;
  loadedAt: number;
}

/** A click of the document, which web-vitals may report as its interaction to next paint. */
interface Interaction {
  time: number;
  target: Pick<EdotBrowserClickTarget, 'tagName' | 'cssSelector' | 'inpFactor' | 'inpPhases'>;
}

/** Any scheme, not only http(s): an extension script is `chrome-extension://` on no site's origin. */
const isAbsoluteUrl = (path: string) => /^[a-z][a-z\d+.-]*:\/\//i.test(path);

const toUrl = ({ origin }: EdotBrowserSite, path: string) =>
  isAbsoluteUrl(path) ? path : `${origin}${path}`;

// A frame at 60 Hz: the earliest an image that has arrived can be painted
const FRAME_MS = 16;
const TEXT_LCP_ELEMENT: EdotBrowserLcpElement = { selector: 'main > h1' };

/** The page's largest contentful paint: its own, or its first image, or its heading. */
const lcpElementOf = (page: EdotBrowserPage): EdotBrowserLcpElement => {
  if (page.lcpElement) {
    return page.lcpElement;
  }
  const image = page.resources?.find(({ initiatorType }) => initiatorType === 'img');
  return image ? { selector: 'main img', resource: image.path } : TEXT_LCP_ELEMENT;
};

/**
 * The LCP attribution of web-vitals: the time to first byte, how long the image waited to be
 * requested and took to load, and how long it took to render once it had arrived. The four add up
 * to the LCP. A page load that didn't load the image paints its heading instead, as text.
 */
const lcpAttribution = (
  site: EdotBrowserSite,
  page: EdotBrowserPage,
  { responseStart, lcp, lcpResource }: Pick<PageLoadPlan, 'responseStart' | 'lcp' | 'lcpResource'>
): Record<string, unknown> => {
  const element = lcpElementOf(page);
  if (!lcpResource) {
    return {
      target: element.resource ? TEXT_LCP_ELEMENT.selector : element.selector,
      timeToFirstByte: responseStart,
      resourceLoadDelay: 0,
      resourceLoadDuration: 0,
      elementRenderDelay: lcp - responseStart,
    };
  }
  const { timings } = lcpResource;
  const loadStart = Math.max(responseStart, timings.requestStart || timings.fetchStart);
  const loadEnd = Math.min(Math.max(timings.responseEnd, loadStart), lcp);
  return {
    target: element.selector,
    url: toUrl(site, lcpResource.path),
    timeToFirstByte: responseStart,
    resourceLoadDelay: loadStart - responseStart,
    resourceLoadDuration: loadEnd - loadStart,
    elementRenderDelay: lcp - loadEnd,
  };
};

/** Where the document was in its load when something happened, as web-vitals reports it. */
const loadStateAt = (
  { domContentLoadedAt, loadedAt }: Pick<DocumentState, 'domContentLoadedAt' | 'loadedAt'>,
  time: number
): string =>
  time < domContentLoadedAt
    ? 'dom-interactive'
    : time < loadedAt
      ? 'dom-content-loaded'
      : 'complete';

// How an interaction usually splits its time, by input: event handlers dominate clicks, while
// typing waits longer for a busy main thread
const DEFAULT_INP_PHASES = {
  pointer: { inputDelay: 0.2, processing: 0.5, presentation: 0.3 },
  keyboard: { inputDelay: 0.35, processing: 0.35, presentation: 0.3 },
} as const;
const KEYBOARD_TAGS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
// What is left of the INP before the element's heavy handler multiplies it
const FACTOR_FREE_INP_SHARE = 0.5;

/**
 * The INP attribution of web-vitals for the interaction, with its phases split by the element's
 * weights. The split varies a little between interactions, from a source of its own derived from
 * the interaction, so that it draws nothing from the session's.
 */
const inpAttribution = (
  document: DocumentState,
  { time, target }: Interaction,
  value: number
): Record<string, unknown> => {
  const interactionType = KEYBOARD_TAGS.has(target.tagName) ? 'keyboard' : 'pointer';
  const weights = target.inpPhases ?? DEFAULT_INP_PHASES[interactionType];
  const jitter = createSeededRandom(`${time}:${target.cssSelector ?? target.tagName}:inp`);
  const [inputDelay, processing, presentation] = [
    weights.inputDelay,
    weights.processing,
    weights.presentation,
  ].map((weight) => weight * between(jitter, 0.7, 1.3));
  const total = inputDelay + processing + presentation;
  return {
    interactionTarget: target.cssSelector ?? target.tagName.toLowerCase(),
    interactionType,
    interactionTime: time - document.timeOrigin,
    nextPaintTime: time - document.timeOrigin + value,
    inputDelay: (value * inputDelay) / total,
    processingDuration: (value * processing) / total,
    presentationDelay: (value * presentation) / total,
    loadState: loadStateAt(document, time),
  };
};

const vitalId = (random: () => number, time: number) =>
  `v5-${time}-${Math.floor(between(random, 1e12, 1e13 - 1))}`;

/** The script with the application code of the site, where its exceptions are thrown. */
const mainScript = ({ resources = [] }: EdotBrowserSite): string =>
  resources.find(({ initiatorType }) => initiatorType === 'script')?.path ?? '/static/js/main.js';

/** Derived from the file and function alone, so the same frame always has the same position. */
const stableColumn = (url: string, functionName: string): number =>
  1000 + Math.floor(createSeededRandom(`${url}:${functionName}`)() * 89_000);

type BrowserEngine = EdotBrowserClient['browserEngine'];

const formatFrame = (
  site: EdotBrowserSite,
  engine: BrowserEngine,
  { functionName, file = mainScript(site), line = 1, column }: EdotBrowserStackFrame
): string => {
  const url = toUrl(site, file);
  const position = `${url}:${line}:${column ?? stableColumn(url, functionName)}`;
  if (engine === 'chromium') {
    return functionName ? `    at ${functionName} (${position})` : `    at ${position}`;
  }
  // Firefox marks the frames after an await with `async*`, Safari doesn't know async frames
  const name = functionName.replace(/^async /, '');
  const asyncMark = engine === 'firefox' && name !== functionName ? 'async*' : '';
  return `${asyncMark}${name}@${position}`;
};

/**
 * The stack trace of an occurrence of an exception, written the way the browser's engine does. It
 * only depends on the stack the occurrence is thrown from, never on chance, so that occurrences of
 * one stack in one engine are one group of errors.
 */
const stacktrace = (
  { site, random, client }: SessionContext,
  { type, message, stacks = [DEFAULT_STACK], rawStacktrace }: EdotBrowserExceptionTemplate
): string | undefined => {
  if (rawStacktrace !== undefined) {
    return rawStacktrace ?? undefined;
  }
  const [first = DEFAULT_STACK] = stacks;
  const frames = stacks.length > 1 ? pick(random, stacks) : first;
  const engine = client.browserEngine;
  const lines = frames.map((frame) => formatFrame(site, engine, frame));

  switch (engine) {
    case 'chromium':
      // V8 starts the stack with the error as `toString()` writes it, which Firefox and Safari don't
      return [[type, message].filter(Boolean).join(': '), ...lines].join('\n');
    case 'firefox':
      return lines.map((line) => `${line}\n`).join('');
    default:
      return lines.join('\n');
  }
};

const exceptionEvent = (ctx: SessionContext, template: EdotBrowserExceptionTemplate) =>
  ctx.client.exception({
    type: template.type,
    message: template.message,
    stacktrace: stacktrace(ctx, template),
  });

/**
 * CLS, and INP if the user interacted, which web-vitals reports when the document is hidden. Like
 * the instrumentation, they are timestamped with the largest shift and the interaction, if any.
 */
const hideDocument = (
  { client, random }: SessionContext,
  document: DocumentState,
  /** The clicks on the document; INP is reported for one of them. */
  interactions: Interaction[],
  time: number
): EdotBrowserEvent[] => {
  const { timeOrigin, navigationType, clsValue, largestShiftTime, inpValue, page } = document;
  // The largest shift is one of the shifts that add up to the CLS, most of it on most pages
  const largestShare = between(createSeededRandom(`${timeOrigin}:cls`), 0.45, 1);
  const events: EdotBrowserEvent[] = [
    client
      .webVital({
        name: 'cls',
        value: clsValue,
        id: vitalId(random, time),
        navigationType,
        attribution: {
          largestShiftTarget:
            largestShiftTime !== undefined
              ? (page.layoutShiftTarget ?? 'main > div.banner')
              : undefined,
          largestShiftTime:
            largestShiftTime !== undefined ? largestShiftTime - timeOrigin : undefined,
          largestShiftValue: clsValue * largestShare,
          loadState:
            largestShiftTime !== undefined ? loadStateAt(document, largestShiftTime) : 'complete',
        },
      })
      .timestamp(largestShiftTime ?? time),
  ];
  if (interactions.length > 0) {
    // INP is the slowest interaction: one with a heavy handler when the user clicked one
    const picked = pick(random, interactions);
    const factorOf = ({ target }: Interaction) => target.inpFactor ?? 1;
    const interaction = interactions.reduce(
      (slowest, candidate) => (factorOf(candidate) > factorOf(slowest) ? candidate : slowest),
      picked
    );
    // The handler's own time is what the factor multiplies, not the input delay
    const value =
      inpValue * (FACTOR_FREE_INP_SHARE + (1 - FACTOR_FREE_INP_SHARE) * factorOf(interaction));
    events.push(
      client
        .webVital({
          name: 'inp',
          value,
          id: vitalId(random, time),
          navigationType,
          attribution: inpAttribution(document, interaction, value),
        })
        .timestamp(interaction.time)
    );
  }
  return events;
};

/** The path of a request, with one of its `ids` in place of every `{id}`. */
const requestPath = ({ url, ids }: EdotBrowserRequest, random: () => number): string => {
  const hasPlaceholder = url.includes(ID_PLACEHOLDER);
  const hasIds = ids !== undefined && ids.length > 0;
  // A placeholder with nothing to fill it would end up in the URL, and ids with no placeholder
  // would be ignored, so both are mistakes of the scenario
  if (hasPlaceholder !== hasIds) {
    throw new Error(
      `Request ${url}: ${ID_PLACEHOLDER} in the URL and ids go together, but only one of them is set`
    );
  }
  return hasIds ? url.split(ID_PLACEHOLDER).join(pick(random, ids)) : url;
};

interface SentRequest {
  events: EdotBrowserEvent[];
  duration: number;
  /** No response, or an error status. */
  failed: boolean;
}

/** How much slower the network is at `time`, 1 when it is as usual. */
const networkFactorAt = (
  { networkSlowdowns }: Pick<SessionContext, 'networkSlowdowns'>,
  time: number
): number =>
  networkSlowdowns.reduce(
    (factor, { start, end, networkFactor }) =>
      time >= start && time < end ? factor * networkFactor : factor,
    1
  );

/**
 * The share of the requests to the app's own origin that carry the trace context to its backend. The
 * rest, as when a proxy or a CORS policy drops the `traceparent` header, leave a trace with no
 * backend span.
 */
export const BACKEND_PROPAGATION_RATE = 0.8;

/** The latency the backend adds to the first part of a request, as shares of the request's duration. */
const BACKEND_START_SHARE = 0.1;
const BACKEND_DURATION_SHARE = 0.6;

/**
 * Whether the backend of the app continues the trace of a request: the request is to the app's own
 * origin and the browser sent it the trace context. Decided by the trace ID, which is random, so
 * that a seed gives the same traces with and without backend spans, and no draw is added.
 */
const hasBackendSpan = (url: string, site: EdotBrowserSite, traceId: string): boolean =>
  new URL(url).origin === new URL(site.origin).origin &&
  Number.parseInt(traceId.slice(0, 8), 16) / 0x1_0000_0000 < BACKEND_PROPAGATION_RATE;

/**
 * A fetch/XHR span, its resource timing entry, which the instrumentation links to the span, and,
 * for some failures, an uncaught exception.
 */
const sendRequest = (
  ctx: SessionContext,
  { timeOrigin }: Pick<DocumentState, 'timeOrigin'>,
  request: EdotBrowserRequest,
  requestedTime: number,
  latestEnd: number,
  /** Called with the uncaught exception that a failure throws, if it throws one. */
  onException?: (time: number, exception: EdotBrowserExceptionTemplate) => void
): SentRequest => {
  // The request, and with it its 1ms minimum duration, must end within the page view
  const time = Math.min(requestedTime, latestEnd - 1);
  const {
    client,
    site,
    health,
    random,
    slowdown,
    reportExceptions,
    reportResourceTimings,
    backendSpans,
  } = ctx;
  const {
    method,
    instrumentation = 'fetch',
    latencyFactor = 1,
    slowTail,
    bodySizeBytes,
    outages = [],
  } = request;
  const outage = outages.find(({ start, end }) => time >= start && time < end);
  const failureRate = outage?.failureRate ?? request.failureRate ?? health.httpFailureRate;
  const failureStatusCodes =
    outage?.failureStatusCodes ?? request.failureStatusCodes ?? DEFAULT_FAILURE_STATUS_CODES;
  const url = toUrl(site, requestPath(request, random));
  const tailFactor = slowTail && random() < slowTail.rate ? slowTail.factor : 1;
  const duration = Math.min(
    sample(health.httpLatency, random) *
      latencyFactor *
      tailFactor *
      slowdown *
      networkFactorAt(ctx, time),
    latestEnd - time
  );
  const isNetworkError = random() < health.networkErrorRate;
  const statusCode = isNetworkError
    ? undefined
    : random() < failureRate
      ? pick(random, failureStatusCodes)
      : method === 'POST'
        ? 201
        : 200;
  const traceContext = { traceId: randomHex(random, 32), spanId: randomHex(random, 16) };

  const events: EdotBrowserEvent[] = [
    client
      .httpRequest({
        method,
        url,
        statusCode,
        // A failed fetch rejects with a TypeError, a failed XHR fires an `error` event
        errorType: isNetworkError ? (instrumentation === 'xhr' ? 'Error' : 'TypeError') : undefined,
        // XHR doesn't report the size of the body it sends
        requestBodySize:
          instrumentation === 'fetch' && (bodySizeBytes !== undefined || method === 'POST')
            ? (bodySizeBytes ?? Math.round(between(random, 120, 2_000)))
            : undefined,
        instrumentation,
        ...traceContext,
      })
      .timestamp(time)
      .duration(duration),
  ];

  if (backendSpans && statusCode !== undefined && hasBackendSpan(url, site, traceContext.traceId)) {
    events.push(
      client
        .backendSpan({
          method,
          route: request.url.startsWith('/') ? request.url.split('?')[0] : new URL(url).pathname,
          statusCode,
          traceId: traceContext.traceId,
          parentSpanId: traceContext.spanId,
        })
        .timestamp(time + duration * BACKEND_START_SHARE)
        .duration(duration * BACKEND_DURATION_SHARE)
    );
  }

  const endTime = Math.floor(time + duration);
  if (statusCode !== undefined) {
    // Sampled even when not reported, so that the flag leaves the rest of the session as it is
    const timings = resourceTimings(random, time - timeOrigin, duration, 2_000);
    // fetch/XHR requests also show up as resource timing entries
    if (reportResourceTimings) {
      events.push(
        client
          .resourceTiming({
            url,
            initiatorType: instrumentation === 'xhr' ? 'xmlhttprequest' : 'fetch',
            timings,
            nextHopProtocol: 'h2',
          })
          .traceContext(traceContext)
          .timestamp(endTime)
      );
    }
  }

  // Unlike fetch, XHR doesn't throw on network errors
  const isFailure = statusCode === undefined ? instrumentation === 'fetch' : statusCode >= 400;
  if (isFailure && random() < 0.5 && reportExceptions) {
    const exception: EdotBrowserExceptionTemplate = isNetworkError
      ? {
          type: 'TypeError',
          message: FETCH_FAILURE_MESSAGES[client.browserEngine],
          stacks: [FETCH_FAILURE_STACK],
        }
      : {
          type: 'Error',
          message: `Request failed with status code ${statusCode}`,
          stacks: [REQUEST_FAILURE_STACK],
        };
    events.push(exceptionEvent(ctx, exception).timestamp(endTime));
    onException?.(endTime, exception);
  }
  return { events, duration, failed: statusCode === undefined || statusCode >= 400 };
};

/** Samples the timings of a full page load. */
const planPageLoad = (
  { site, health, random, slowdown: deviceSlowdown }: SessionContext,
  page: EdotBrowserPage,
  networkFactor = 1
): PageLoadPlan => {
  // The device slows everything down, the network what is loaded through it
  const slowdown = deviceSlowdown * networkFactor;
  // Document request
  const fetchStart = between(random, 1, 5);
  const documentTimings = resourceTimings(random, fetchStart, 0, 30_000, { newConnection: true });
  const responseStart = Math.max(
    sample(health.ttfb, random) * slowdown,
    documentTimings.connectEnd + 1
  );
  const responseEnd = responseStart + between(random, 5, 40);
  const fcp = Math.max(
    sample(health.fcp, random) * slowdown,
    responseEnd + between(random, 30, 100)
  );
  const sampledLcp = Math.max(sample(health.lcp, random) * slowdown, fcp);
  const lcpElement = lcpElementOf(page);
  // Scripts run once the document is parsed, and only then find a late image
  const scriptsRunAt = responseEnd + (fcp - responseEnd) * 0.8;

  // Sub-resources: the site's and page's own, padded with common filler up to 3-8 entries
  const ownResources = [...(site.resources ?? []), ...(page.resources ?? [])].filter(
    ({ probability }) => probability === undefined || random() < probability
  );
  const resourceCount = Math.max(
    Math.min(ownResources.length, MAX_OWN_RESOURCES),
    Math.floor(between(random, MIN_RESOURCES, MAX_RESOURCES + 1))
  );
  const resources = [...ownResources, ...FILLER_RESOURCES]
    .slice(0, resourceCount)
    .map((resource) => {
      const { path, sizeBytes, renderBlocking, durationFactor = 1 } = resource;
      const isLcpImage = path === lcpElement.resource;
      // One draw for the start, whatever the resource, so the LCP image changes no other draw
      const resourceStart = renderBlocking
        ? responseEnd + between(random, 1, 20)
        : isLcpImage
          ? lcpElement.discovery === 'late'
            ? scriptsRunAt + between(random, 20, 250)
            : responseEnd + between(random, 1, 30)
          : responseEnd + between(random, 0, Math.max(sampledLcp - responseEnd, 1) * 0.8);
      const duration = sample(health.resourceDuration, random) * durationFactor * slowdown;
      const cached = random() < 0.3;
      const timings = resourceTimings(random, resourceStart, duration, sizeBytes, {
        cached,
        newConnection: !cached && isAbsoluteUrl(path),
      });
      return { resource, timings, nextHopProtocol: random() < 0.7 ? 'h2' : 'h3' };
    });
  const lastResourceEnd = Math.max(
    responseEnd,
    ...resources.map(({ timings }) => timings.responseEnd)
  );
  // The image is painted once it has arrived, at the next frame at the earliest
  const lcpLoad = resources.find(({ resource }) => resource.path === lcpElement.resource);
  const lcp = lcpLoad ? Math.max(sampledLcp, lcpLoad.timings.responseEnd + FRAME_MS) : sampledLcp;

  const domInteractive = responseEnd + (fcp - responseEnd) * 0.8;
  const domContentLoadedEventStart = domInteractive + between(random, 1, 10);
  const domContentLoadedEventEnd = domContentLoadedEventStart + between(random, 0.1, 15);
  const domComplete = Math.max(lastResourceEnd, lcp * 0.9, domContentLoadedEventEnd);
  const loadEventEnd = domComplete + between(random, 0.1, 5);
  const clsValue = random() < health.clsZeroRate ? 0 : sample(health.cls, random);

  return {
    fetchStart,
    documentTimings,
    responseStart,
    responseEnd,
    fcp,
    lcp,
    resources,
    domInteractive,
    domContentLoadedEventStart,
    domContentLoadedEventEnd,
    domComplete,
    loadEventEnd,
    resourcesReportedAt: loadEventEnd + between(random, 1, 50),
    clsValue,
    // Layout shifts happen while the page renders
    largestShiftTime: clsValue > 0 ? between(random, fcp, Math.max(lcp, loadEventEnd)) : undefined,
    inpValue: sample(health.inp, random) * deviceSlowdown,
    ...(lcpLoad ? { lcpResource: { path: lcpLoad.resource.path, timings: lcpLoad.timings } } : {}),
  };
};

/** The events of a full page load: navigation, sub-resources, navigation timing and web vitals. */
const loadDocument = (
  { client, site, random, reportResourceTimings, featureFlags }: SessionContext,
  { page, start: pageStart, end }: PageView,
  navigationType: NavigationTimingType,
  plan: PageLoadPlan
): { events: EdotBrowserEvent[]; document: DocumentState } => {
  const {
    fetchStart,
    documentTimings,
    responseStart,
    responseEnd,
    fcp,
    lcp,
    resources,
    domInteractive,
    domContentLoadedEventStart,
    domContentLoadedEventEnd,
    domComplete,
    loadEventEnd,
    resourcesReportedAt,
    clsValue,
    largestShiftTime,
    inpValue,
  } = plan;
  const url = toUrl(site, page.path);
  const at = (offset: number) => Math.min(Math.floor(pageStart + offset), end);
  const vitalNavigationType = navigationType === 'back_forward' ? 'back-forward' : navigationType;

  const events: EdotBrowserEvent[] = [
    // The navigation instrumentation reports hard navigations on DOMContentLoaded
    client.navigation({ url, sameDocument: false }).timestamp(at(domContentLoadedEventStart)),
    ...(reportResourceTimings
      ? resources.map(
          ({ resource: { path, initiatorType, renderBlocking }, timings, nextHopProtocol }) =>
            client
              .resourceTiming({
                url: toUrl(site, path),
                initiatorType,
                timings,
                nextHopProtocol,
                renderBlockingStatus: renderBlocking ? 'blocking' : 'non-blocking',
              })
              .timestamp(at(resourcesReportedAt))
        )
      : []),
    client
      .navigationTiming({
        url,
        type: navigationType,
        timings: {
          domInteractive,
          domContentLoadedEventStart,
          domContentLoadedEventEnd,
          domComplete,
          loadEventStart: domComplete,
          loadEventEnd,
          unloadEventStart: 0,
          unloadEventEnd: 0,
          redirectCount: 0,
        },
        resourceTimings: {
          ...documentTimings,
          // The navigation entry lasts until the end of the load event
          duration: loadEventEnd,
          requestStart: documentTimings.connectEnd + 0.5,
          responseStart,
          responseEnd,
        },
      })
      .timestamp(at(loadEventEnd)),
    client
      .webVital({
        name: 'ttfb',
        value: responseStart,
        id: vitalId(random, pageStart),
        navigationType: vitalNavigationType,
        attribution: {
          waitingDuration: fetchStart,
          dnsDuration: documentTimings.domainLookupEnd - documentTimings.domainLookupStart,
          connectionDuration: documentTimings.connectEnd - documentTimings.connectStart,
          requestDuration: responseStart - documentTimings.connectEnd,
        },
      })
      .timestamp(at(responseStart)),
    client
      .webVital({
        name: 'fcp',
        value: fcp,
        id: vitalId(random, pageStart),
        navigationType: vitalNavigationType,
        attribution: { timeToFirstByte: responseStart, firstByteToFCP: fcp - responseStart },
      })
      .timestamp(at(fcp)),
    client
      .webVital({
        name: 'lcp',
        value: lcp,
        id: vitalId(random, pageStart),
        navigationType: vitalNavigationType,
        attribution: lcpAttribution(site, page, plan),
      })
      .timestamp(at(lcp)),
    // The app evaluates its flags once its scripts run, on every full page load
    ...featureFlags.map((evaluation) =>
      client.featureFlagEvaluation(evaluation).timestamp(at(domInteractive))
    ),
  ];

  return {
    events,
    document: {
      timeOrigin: pageStart,
      navigationType: vitalNavigationType,
      clsValue,
      largestShiftTime: largestShiftTime !== undefined ? at(largestShiftTime) : undefined,
      inpValue,
      page,
      domContentLoadedAt: at(domContentLoadedEventEnd),
      loadedAt: at(loadEventEnd),
    },
  };
};

/** What the user does on a page view: requests fired by the page, clicks and uncaught exceptions. */
const interactWithPage = (
  ctx: SessionContext,
  document: DocumentState,
  { page, from, end: slotEnd }: PageView,
  /** Whether the session goes on to another page view after this one. */
  continues: boolean
): {
  events: EdotBrowserEvent[];
  clickTimes: number[];
  interactions: Interaction[];
  repeatedClickTimes: number[];
  exceptionTimes: number[];
  /** The user left the site after a click failed, or a step of the journey kept failing. */
  leaves: boolean;
} => {
  const { client, site, health, random, reportExceptions, frustrationRandom, abandonRandom } = ctx;
  const events: EdotBrowserEvent[] = [];
  const clickTimes: number[] = [];
  const interactions: Interaction[] = [];
  const repeatedClickTimes: number[] = [];
  // Uncaught exceptions come from failed requests and clicks as well as from the page itself
  const exceptions: PageException[] = [];
  const onException =
    (clickTime?: number) => (time: number, exception: EdotBrowserExceptionTemplate) =>
      exceptions.push({ time, exception, clickTime });
  const throwException = (
    exception: EdotBrowserExceptionTemplate,
    time: number,
    clickTime?: number
  ) => {
    if (reportExceptions) {
      exceptions.push({ time, exception, clickTime });
      events.push(exceptionEvent(ctx, exception).timestamp(time));
    }
  };
  const inEngine = ({ engines }: EdotBrowserExceptionTemplate) =>
    !engines || engines.includes(client.browserEngine);

  (page.requests ?? []).forEach((request) => {
    const time = Math.min(from + Math.floor(between(random, 5, 50)), slotEnd);
    events.push(...sendRequest(ctx, document, request, time, slotEnd, onException()).events);
  });

  (page.exceptions ?? []).filter(inEngine).forEach((exception) => {
    if (random() < exception.rate) {
      throwException(exception, Math.floor(between(random, from, slotEnd)));
    }
  });

  const clicks: PageClick[] = [];
  /** One click on the element, with what it fires, and whether the user got what they wanted. */
  const clickOn = (
    { request, exceptions: clickExceptions = [], deadClickRate, ...target }: EdotBrowserClickTarget,
    clickTime: number,
    pageX: number,
    pageY: number
  ): { settledAt: number; outcome: 'worked' | 'failed' | 'nothing' } => {
    let settledAt = clickTime;
    let failed = false;
    let slow = false;
    if (request) {
      const time = Math.min(clickTime + Math.floor(between(random, 1, 20)), slotEnd);
      const sent = sendRequest(ctx, document, request, time, slotEnd, onException(clickTime));
      events.push(...sent.events);
      ({ failed } = sent);
      slow = sent.duration >= SLOW_RESPONSE_MS;
      settledAt = time + sent.duration;
    }
    const thrown = clickExceptions
      .filter(inEngine)
      .find((exception) => throwsOnClick(ctx, exception));
    if (thrown) {
      throwException(
        thrown,
        Math.min(clickTime + Math.floor(between(random, 2, 40)), slotEnd),
        clickTime
      );
    }
    const reacts = request !== undefined || REACTIVE_TAGS.has(target.tagName);
    const deadRate = deadClickRate ?? (reacts ? 0 : health.deadClickRate);
    // A request is a reaction of the page. Small screens get more taps next to what reacts.
    const dead = !request && random() < deadRate * (client.isMobile ? MOBILE_DEAD_CLICK_FACTOR : 1);

    const rageRate = slow
      ? SLOW_RESPONSE_RAGE_RATE
      : failed || thrown
        ? FAILURE_RAGE_RATE
        : dead
          ? DEAD_CLICK_RAGE_RATE
          : health.rageClickRate;
    const burst = frustrationRandom
      ? rageBurst(frustrationRandom, rageRate * ctx.impatience, clickTime, slotEnd)
      : [clickTime];
    clickTimes.push(...burst);
    interactions.push(...burst.map((time) => ({ time, target })));
    repeatedClickTimes.push(...burst.slice(1));
    events.push(...burst.map((time) => client.click({ ...target, pageX, pageY }).timestamp(time)));
    clicks.push({ time: clickTime, target, pageX, pageY, count: burst.length, dead });
    const actionName = target.otelAttributes?.action;
    if (client.recordsActions && actionName && !failed && !thrown && !dead) {
      // The app records what the click did once it worked: after its response, if it sent one.
      events.push(
        client
          .action({ name: actionName, url: toUrl(site, page.path) })
          .timestamp(Math.min(Math.max(settledAt, clickTime + 1), slotEnd))
      );
    }
    // A slow response that arrives still worked: retrying would send the same request again, and
    // the wait already shows as rage clicks.
    return {
      settledAt: Math.max(settledAt, burst[burst.length - 1]),
      outcome: failed || thrown ? 'failed' : dead ? 'nothing' : 'worked',
    };
  };

  /** Clicks the element until it works or the user gives up, and tells how it ended. */
  const clickUntilDone = (
    target: EdotBrowserClickTarget,
    firstClickTime: number
  ): 'worked' | 'failed' | 'nothing' => {
    let clickTime = firstClickTime;
    const pageX = between(random, 0, client.isMobile ? 390 : 1440);
    const pageY = between(random, 0, 2400);
    // A user who didn't get what they clicked for tries again a few times, until they give up
    for (let attempt = 1; ; attempt++) {
      const { settledAt, outcome } = clickOn(target, clickTime, pageX, pageY);
      const retryRate = outcome === 'failed' ? RETRY_AFTER_FAILURE_RATE : RETRY_AFTER_NOTHING_RATE;
      if (outcome === 'worked' || attempt >= MAX_CLICK_ATTEMPTS || random() >= retryRate) {
        return outcome;
      }
      clickTime = Math.floor(settledAt + between(random, 600, 2_500));
      if (clickTime >= slotEnd) {
        return outcome;
      }
    }
  };
  /** Whether the user leaves the site after giving up on a click that failed. */
  const abandons = (target: EdotBrowserClickTarget, outcome: string): boolean =>
    outcome === 'failed' &&
    abandonRandom !== undefined &&
    abandonRandom() < (target.abandonRate ?? 0);

  let leaves = false;
  // Drawn even for a visitor who doesn't click, so that the rest of the session stays the same
  const drawnClickCount = Math.floor(between(random, 0, 4));
  const clickCount = ctx.clicks ? drawnClickCount : 0;
  const clickTargets = page.clickTargets?.length ? page.clickTargets : DEFAULT_CLICK_TARGETS;
  for (let c = 0; c < clickCount && !leaves; c++) {
    const clickTime = Math.floor(between(random, from, slotEnd));
    const target = pickWeighted(random, clickTargets, ({ weight = 1 }) => weight);
    leaves = abandons(target, clickUntilDone(target, clickTime));
  }

  // A step of a journey ends with a click on what leads to the next step, which only moves on once
  // it works
  const exitTarget =
    page.exitTarget !== undefined
      ? page.clickTargets?.find(({ cssSelector }) => cssSelector === page.exitTarget)
      : undefined;
  if (page.exitTarget !== undefined && !exitTarget) {
    throw new Error(
      `Page ${page.path}: exitTarget ${page.exitTarget} is not one of its click targets`
    );
  }
  if (exitTarget && continues && !leaves && ctx.clicks) {
    const clickTime = Math.max(from, slotEnd - Math.floor(between(random, 300, 3_000)));
    const outcome = clickUntilDone(exitTarget, clickTime);
    leaves = outcome !== 'worked' || abandons(exitTarget, outcome);
  }

  if (random() < health.jsErrorRate && reportExceptions) {
    const exception = pickWeighted(
      random,
      [...COMMON_EXCEPTIONS, ...(site.exceptions ?? [])].filter(inEngine),
      ({ weight = 1 }) => weight
    );
    const exceptionTime = Math.floor(between(random, from, slotEnd));
    exceptions.push({ time: exceptionTime, exception });
    events.push(exceptionEvent(ctx, exception).timestamp(exceptionTime));
  }

  if (frustrationRandom) {
    events.push(...frustrationEvents(ctx, toUrl(site, page.path), clicks, exceptions));
  }

  return {
    events,
    clickTimes,
    interactions,
    repeatedClickTimes,
    exceptionTimes: exceptions.map(({ time }) => time),
    leaves,
  };
};

interface PageClick {
  time: number;
  target: Pick<EdotBrowserClickTarget, 'tagName' | 'cssSelector' | 'otelAttributes'>;
  pageX: number;
  pageY: number;
  /** Clicks in the burst, more than 1 for a rage click. */
  count: number;
  dead: boolean;
}

interface PageException {
  time: number;
  exception: EdotBrowserExceptionTemplate;
  /** The click that fired the request that threw it, if any. */
  clickTime?: number;
}

// EDOT Browser's frustration detection: a burst of 3 clicks or more on the same element, each
// within a second of the previous one, is a rage click, and an uncaught exception within a second
// of a click, or of the response to a request it fired up to 10 seconds after it, an error click.
const FRUSTRATION_WINDOW_MS = 1_000;
const MAX_ERROR_CLICK_WINDOW_MS = 10_000;

// A response this slow leaves the user clicking again and again, the others less so
const SLOW_RESPONSE_MS = 1_500;
const SLOW_RESPONSE_RAGE_RATE = 0.45;
const FAILURE_RAGE_RATE = 0.12;
const DEAD_CLICK_RAGE_RATE = 0.1;
const MOBILE_DEAD_CLICK_FACTOR = 1.5;
// Elements that react to a click by themselves, without a request: navigation and focus
const REACTIVE_TAGS: ReadonlySet<string> = new Set(['A', 'INPUT', 'TEXTAREA', 'SELECT']);
// A user tries again after a click that didn't work, harder after an error than after nothing
// happened, up to this many clicks in all
const RETRY_AFTER_FAILURE_RATE = 0.7;
const RETRY_AFTER_NOTHING_RATE = 0.4;
const MAX_CLICK_ATTEMPTS = 8;

const throwsOnClick = (
  { random, persistentHits }: SessionContext,
  exception: EdotBrowserRatedException
): boolean => {
  if (!exception.persistent) {
    return random() < exception.rate;
  }
  const hit = persistentHits.get(exception) ?? random() < exception.rate;
  persistentHits.set(exception, hit);
  return hit;
};

/** The times of a click and, for a rage click, of the ones that the user repeats it with. */
const rageBurst = (
  random: () => number,
  rageRate: number,
  clickTime: number,
  slotEnd: number
): number[] => {
  const [rageDraw, countDraw] = [random(), random()];
  if (rageDraw >= rageRate) {
    return [clickTime];
  }
  const times = [clickTime];
  const count = 3 + Math.floor(countDraw * 5);
  while (times.length < count) {
    const time = times[times.length - 1] + Math.floor(between(random, 80, 300));
    // The user navigated away before repeating the click
    if (time > slotEnd) {
      break;
    }
    times.push(time);
  }
  return times.length >= 3 ? times : [clickTime];
};

const frustrationEvents = (
  { client }: SessionContext,
  url: string,
  clicks: PageClick[],
  exceptions: PageException[]
): EdotBrowserEvent[] =>
  clicks.flatMap(({ time, target, pageX, pageY, count, dead }) => {
    const signal = { ...target, pageX, pageY, url };
    const [error] = exceptions
      .filter(
        (exception) =>
          exception.time >= time &&
          (exception.time <= time + FRUSTRATION_WINDOW_MS ||
            (exception.clickTime === time && exception.time <= time + MAX_ERROR_CLICK_WINDOW_MS))
      )
      .sort((a, b) => a.time - b.time);
    return [
      ...(count > 1
        ? [client.frustration({ kind: 'rage_click', clickCount: count, ...signal })]
        : []),
      ...(dead ? [client.frustration({ kind: 'dead_click', ...signal })] : []),
      ...(error
        ? [
            client.frustration({
              kind: 'error_click',
              exception: { type: error.exception.type, message: error.exception.message },
              ...signal,
            }),
          ]
        : []),
    ].map((event) => event.timestamp(time));
  });

/**
 * Adds the route of the page to the logs, like EDOT Browser's log processor does when a record is
 * emitted. Client spans don't get it, since on them `url.template` would be the template of the
 * request, and neither do the resource timings, which describe a request as well.
 */
const withPageRoute = (
  { reportPageRoutes }: SessionContext,
  { path, route = inferPageRoute(path) }: EdotBrowserPage,
  events: EdotBrowserEvent[]
): EdotBrowserEvent[] =>
  reportPageRoutes
    ? events.map((event) =>
        event instanceof EdotLog && event.fields.event_name !== RESOURCE_TIMING_EVENT
          ? event.addAttributes({ [URL_TEMPLATE]: route })
          : event
      )
    : events;

/** An SPA route change, which the navigation instrumentation reports as a soft navigation. */
const routeChange = (
  { client, site }: SessionContext,
  { page, start }: PageView
): EdotBrowserEvent =>
  client
    .navigation({ url: toUrl(site, page.path), sameDocument: true, type: 'push' })
    .timestamp(start);

/**
 * Plans a session's page views, back to back from time 0, and groups them into documents: the
 * first page view and a share of the later ones are full page loads, the others are SPA route
 * changes. A page view lasts until the page is usable, then as long as the user stays on it.
 */
export const planDocuments = (
  ctx: SessionContext,
  {
    pageViews,
    dwell,
    hardNavigationRate,
  }: { pageViews: number; dwell: Distribution; hardNavigationRate: number },
  /** Where time 0 is, to apply the network slowdowns when each page loads. */
  origin?: number
): DocumentPlan[] => {
  const { site, random } = ctx;
  const documents: Array<Omit<DocumentPlan, 'hiddenAt'>> = [];
  let time = 0;
  const pageView = (page: EdotBrowserPage, from: number): PageView => {
    const view = {
      page,
      start: time,
      from,
      end: from + Math.max(Math.round(sample(dwell, random)), MIN_DWELL_MS),
    };
    time = view.end + 1;
    return view;
  };

  const { journey } = site;
  for (let i = 0; i < pageViews; i++) {
    // Drawn on a journey too, where the step decides the page
    const picked = pickWeighted(random, site.pages, ({ weight = 1 }) => weight);
    if (journey && i >= journey.length) {
      // The journey ends on its last step
      break;
    }
    const page = journey ? journeyPage(site, journey[i]) : picked;
    const current = documents[documents.length - 1];
    if (current && random() >= hardNavigationRate) {
      current.pageViews.push(pageView(page, time));
    } else {
      const navigationType = current && random() < RELOAD_RATE ? 'reload' : 'navigate';
      const load = planPageLoad(
        ctx,
        page,
        origin === undefined ? 1 : networkFactorAt(ctx, origin + time)
      );
      documents.push({
        navigationType,
        load,
        pageViews: [pageView(page, time + Math.floor(load.loadEventEnd))],
      });
    }
  }

  // A document is hidden right before the next one loads
  return documents.map((document, index) => ({
    ...document,
    hiddenAt: index + 1 < documents.length ? documents[index + 1].pageViews[0].start - 1 : time - 1,
  }));
};

const journeyPage = (site: EdotBrowserSite, path: string): EdotBrowserPage => {
  const page = site.pages.find((candidate) => candidate.path === path);
  if (!page) {
    throw new Error(`Site ${site.origin}: the journey step ${path} is not one of its pages`);
  }
  return page;
};

const shiftPageView = (view: PageView, offset: number): PageView => ({
  ...view,
  start: view.start + offset,
  from: view.from + offset,
  end: view.end + offset,
});

/** Moves a planned document from time 0 to the session's actual time. */
const shiftDocument = (
  { pageViews: [first, ...rest], hiddenAt, ...document }: DocumentPlan,
  offset: number
): DocumentPlan => ({
  ...document,
  pageViews: [shiftPageView(first, offset), ...rest.map((view) => shiftPageView(view, offset))],
  hiddenAt: hiddenAt + offset,
});

/** Everything that happens to one document, from its load until it is hidden. */
const simulateDocument = (
  ctx: SessionContext,
  { navigationType, load, pageViews: plannedViews, hiddenAt: plannedHiddenAt }: DocumentPlan,
  /** Whether another document follows this one in the session. */
  followed: boolean
): { events: EdotBrowserEvent[]; info: EdotBrowserSessionDocument; leaves: boolean } => {
  const [loadView] = plannedViews;
  const { events, document } = loadDocument(ctx, loadView, navigationType, load);
  // Page views one after the other, until the user leaves the site
  const visits: Array<ReturnType<typeof interactWithPage>> = [];
  for (const [index, view] of plannedViews.entries()) {
    const visit = interactWithPage(
      ctx,
      document,
      view,
      followed || index < plannedViews.length - 1
    );
    visits.push(visit);
    if (visit.leaves) {
      break;
    }
  }
  const pageViews = plannedViews.slice(0, visits.length);
  const leaves = visits[visits.length - 1].leaves;
  // A user who leaves closes the tab once done with the page they left on
  const hiddenAt = leaves ? pageViews[pageViews.length - 1].end : plannedHiddenAt;
  const clickTimes = visits.flatMap((visit) => visit.clickTimes);
  const interactions = visits.flatMap((visit) => visit.interactions);

  // The document is hidden on the page the user left it on
  const { page: lastPage } = pageViews[pageViews.length - 1];

  return {
    events: [
      ...withPageRoute(ctx, loadView.page, events),
      ...pageViews
        .slice(1)
        .flatMap((view) => withPageRoute(ctx, view.page, [routeChange(ctx, view)])),
      ...visits.flatMap((visit, index) => withPageRoute(ctx, pageViews[index].page, visit.events)),
      ...withPageRoute(ctx, lastPage, hideDocument(ctx, document, interactions, hiddenAt)),
    ],
    leaves,
    info: {
      url: toUrl(ctx.site, loadView.page.path),
      path: loadView.page.path,
      start: loadView.start,
      end: hiddenAt,
      clickTimes,
      repeatedClickTimes: visits.flatMap((visit) => visit.repeatedClickTimes),
      exceptionTimes: visits.flatMap((visit) => visit.exceptionTimes),
    },
  };
};

/**
 * A document of a session as it ran in the browser: the span of a page load, which is also the span
 * of a replay segment, with the times of the clicks and uncaught exceptions that happened in it.
 */
export interface EdotBrowserSessionDocument {
  url: string;
  /** Path of the page the document loaded, route changes aside. */
  path: string;
  /** When the navigation started. */
  start: number;
  /** When the document was hidden, right before the next one loaded. */
  end: number;
  clickTimes: number[];
  /** The clicks of `clickTimes` that repeat the previous click on the same element, in rage clicks. */
  repeatedClickTimes?: number[];
  exceptionTimes: number[];
}

/** Builds a realistic EDOT Browser session: page loads, SPA navigations, interactions and requests. */
export const session = (options: EdotBrowserSessionOptions): EdotBrowserEvent[] =>
  sessionWithDocuments(options).events;

/** Like {@link session}, and tells which documents the session loaded, for what runs in them. */
export const sessionWithDocuments = (
  options: EdotBrowserSessionOptions
): { events: EdotBrowserEvent[]; documents: EdotBrowserSessionDocument[] } => {
  const {
    client,
    site,
    health,
    pageViews,
    dwell = DEFAULT_DWELL,
    hardNavigationRate = 0.2,
    resumed = false,
    reportExceptions = true,
    reportResourceTimings = true,
    reportPageRoutes = true,
    backendSpans = false,
    signIn,
    frustrationRandom,
    networkSlowdowns = [],
    featureFlags = [],
    abandonRandom,
    clicks = true,
    random = Math.random,
  } = options;
  if (site.pages.length === 0) {
    throw new Error(`Site ${site.origin} must have at least one page to simulate a session`);
  }
  const ctx: SessionContext = {
    client,
    site,
    health,
    random,
    slowdown: client.isMobile ? MOBILE_SLOWDOWN : 1,
    networkSlowdowns,
    reportExceptions,
    reportResourceTimings,
    reportPageRoutes,
    backendSpans,
    frustrationRandom,
    impatience: frustrationRandom
      ? MIN_IMPATIENCE + IMPATIENCE_SPREAD * frustrationRandom() ** 3
      : 1,
    persistentHits: new Map(),
    featureFlags,
    abandonRandom,
    clicks,
  };
  const planning = { pageViews, dwell, hardNavigationRate };
  const durationOf = (plan: DocumentPlan[]) => (plan.length ? plan[plan.length - 1].hiddenAt : 0);
  let documents: DocumentPlan[];
  let start: number;
  if (options.start !== undefined || networkSlowdowns.length === 0) {
    documents = planDocuments(ctx, planning, options.start);
    start = options.start !== undefined ? options.start : options.end - durationOf(documents);
  } else {
    // The session ends at `end`, so where it starts is only known once it is planned: plan it
    // without the slowdowns, recording what it draws, and plan it again from where it starts
    // only if a slowdown may reach it. Both plans draw the same numbers, one after the other.
    const recorded: number[] = [];
    const recording = () => {
      const value = random();
      recorded.push(value);
      return value;
    };
    documents = planDocuments({ ...ctx, random: recording, networkSlowdowns: [] }, planning);
    start = options.end - durationOf(documents);
    if (networkSlowdowns.some((slowdown) => slowdown.start < options.end && slowdown.end > start)) {
      let replayed = 0;
      const replay = () => (replayed < recorded.length ? recorded[replayed++] : random());
      documents = planDocuments({ ...ctx, random: replay }, planning, start);
      // The page loads are slower, so the session starts a little earlier than it was planned from:
      // seconds, against slowdowns of minutes
      start = options.end - durationOf(documents);
    }
  }

  const signedIn: SessionContext | undefined = signIn && {
    ...ctx,
    client: client.withUser(signIn.user),
  };
  const signInDocument = signIn ? Math.min(signIn.atDocument, documents.length - 1) : Infinity;
  // Documents one after the other, until the user leaves the site
  const simulated: Array<ReturnType<typeof simulateDocument>> = [];
  for (const [index, plan] of documents.entries()) {
    const document = simulateDocument(
      signedIn && index >= signInDocument ? signedIn : ctx,
      shiftDocument(plan, start),
      index < documents.length - 1
    );
    simulated.push(document);
    if (document.leaves) {
      break;
    }
  }

  const events = [
    // The distro announces a new session when the page loads
    ...(client.hasSession && !resumed && documents.length > 0
      ? withPageRoute(ctx, documents[0].pageViews[0].page, [client.sessionStart().timestamp(start)])
      : []),
    ...simulated.flatMap(({ events: documentEvents }) => documentEvents),
  ];
  // A user who leaves early ends the session before the end it was planned to, from the same start,
  // so that what comes before it in the tab stays where it was
  return { events, documents: simulated.map(({ info }) => info) };
};

const IDLE_REQUEST_INTERVAL_MS = 30_000;

/**
 * Background requests of a tab that stays open after its session expired. They carry the tab ID
 * but no session ID, until the user interacts with the page again. Use a client without `sessionId`.
 */
export const idleTab = ({
  client,
  site,
  health,
  start,
  requestCount,
  intervalMs = IDLE_REQUEST_INTERVAL_MS,
  reportExceptions = true,
  reportResourceTimings = true,
  networkSlowdowns = [],
  random = Math.random,
}: {
  client: EdotBrowserClient;
  site: EdotBrowserSite;
  health: HealthProfile;
  start: number;
  requestCount: number;
  /** Time between two requests, in milliseconds. */
  intervalMs?: number;
  reportExceptions?: boolean;
  reportResourceTimings?: boolean;
  networkSlowdowns?: readonly EdotBrowserNetworkSlowdown[];
  random?: () => number;
}): EdotBrowserEvent[] => {
  // Background requests are polls and prefetches, never what the user does
  const requests = site.pages.flatMap(({ requests: pageRequests = [] }) =>
    pageRequests.filter(({ method }) => method === 'GET')
  );
  if (requests.length === 0) {
    return [];
  }
  const ctx: SessionContext = {
    client,
    site,
    health,
    random,
    slowdown: client.isMobile ? MOBILE_SLOWDOWN : 1,
    networkSlowdowns,
    reportExceptions,
    reportResourceTimings,
    // The page the tab shows is not known
    reportPageRoutes: false,
    backendSpans: false,
    impatience: 1,
    persistentHits: new Map(),
    featureFlags: [],
    clicks: false,
  };
  return Array.from({ length: requestCount }, (_, i) => {
    const time = start + i * intervalMs;
    return sendRequest(ctx, { timeOrigin: start }, pick(random, requests), time, time + intervalMs)
      .events;
  }).flat();
};

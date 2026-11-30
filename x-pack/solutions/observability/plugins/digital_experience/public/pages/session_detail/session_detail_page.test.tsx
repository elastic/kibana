/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ComponentProps } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { EuiProvider } from '@elastic/eui';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import { I18nProvider } from '@kbn/i18n-react';
import { RouterProvider } from '@kbn/typed-react-router-config';
import { emptyFrustration } from '../../../common/frustration';
import {
  emptyWebVitals,
  type SessionDetailResponse,
  type SessionRequest,
  type SessionTimelineEvent,
} from '../../../common/sessions';
import { useRouteBreadcrumb } from '../../breadcrumbs/use_route_breadcrumb';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { useDigitalExperienceParams } from '../../hooks/use_digital_experience_params';
import { useDigitalExperienceRouter } from '../../hooks/use_digital_experience_router';
import { digitalExperienceRouter } from '../../routes';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import { SessionDetailPage } from './session_detail_page';

jest.mock('../../breadcrumbs/use_route_breadcrumb');
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_time_range');
jest.mock('../../hooks/use_digital_experience_router');
// The player is tested in its package; it needs a browser to play.
jest.mock('@kbn/session-replay-player', () => ({ SessionReplayPlayer: () => null }));

const mockFetch = jest.fn();
const mockDetail = jest.fn();
const mockList = jest.fn();
const DETAIL_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}';
jest.mock('@kbn/server-route-repository-client', () => ({
  createRepositoryClient: jest.fn(() => ({ fetch: (...args: unknown[]) => mockFetch(...args) })),
}));

const START = '2026-10-20T10:00:00.000Z';
const at = (offsetMs: number) => new Date(Date.parse(START) + offsetMs).toISOString();
const TIME_QUERY = 'rangeFrom=now-15m&rangeTo=now';

const event = (
  kind: SessionTimelineEvent['kind'],
  offsetMs: number,
  name: string,
  detail: string | null = null,
  stacktrace: string | null = null
): SessionTimelineEvent => ({
  kind,
  name,
  timestamp: at(offsetMs),
  offsetMs,
  page: null,
  detail,
  clickCount: null,
  stacktrace,
  traceId: null,
  spanId: null,
});

const frustrationEvent = (
  name: string,
  offsetMs: number,
  selector: string,
  clickCount: number | null = null
): SessionTimelineEvent => ({
  ...event('frustration', offsetMs, name, selector),
  page: '/cart',
  clickCount,
});

const withFrustration = (): SessionDetailResponse => {
  const base = detail();
  return {
    ...base,
    session: {
      ...base.session,
      frustration: { rageClicks: 1, deadClicks: 1, errorClicks: 0, total: 2 },
    },
    timeline: [
      ...base.timeline,
      frustrationEvent('elastic.frustration.rage_click', 40_000, '#pay', 5),
      frustrationEvent('elastic.frustration.dead_click', 42_000, 'a.help'),
    ],
    pageVisits: [base.pageVisits[0], { ...base.pageVisits[1], frustrationCount: 2 }],
  };
};

const request = (
  url: string,
  offsetMs: number,
  visitIndex: number,
  overrides: Partial<SessionRequest> = {}
): SessionRequest => ({
  url,
  initiatorType: 'script',
  method: null,
  statusCode: null,
  failed: false,
  startTime: at(offsetMs),
  durationMs: 120,
  phases: { queued: 2, dns: 10, connect: 30, tls: 20, waiting: 60, download: 18 },
  timingWithheld: false,
  cached: false,
  transferSize: 2048,
  decodedBodySize: 8192,
  renderBlocking: false,
  protocol: 'h2',
  traceId: null,
  spanId: null,
  visitIndex,
  ...overrides,
});

const detail = (overrides: Partial<SessionDetailResponse> = {}): SessionDetailResponse => ({
  session: {
    sessionId: 'abcdef123456',
    serviceName: 'shop',
    startTime: START,
    endTime: at(60_000),
    durationMs: 60_000,
    eventCount: 12,
    pageViewCount: 2,
    pageLoadCount: 1,
    clickCount: 3,
    jsErrorCount: 1,
    httpRequestCount: 8,
    failedRequestCount: 2,
    frustration: emptyFrustration(),
    bounced: false,
    hasReplay: null,
    entryPage: '/',
    exitPage: '/cart',
    journey: ['/', '/cart'],
    environment: 'production',
    user: 'jane@example.com',
    userAgent: { browser: 'Firefox', browserVersion: '131', os: 'Linux', device: null },
    geo: { countryIso: 'NL', region: 'North Holland', city: 'Amsterdam' },
    webVitals: { ...emptyWebVitals(), lcp: 1800, cls: 0.3 },
  },
  timeline: [
    event('page_view', 0, 'browser.navigation', 'https://shop.example.com/'),
    event('click', 5_000, 'click', 'button#add'),
    event('page_view', 30_000, 'navigation', 'https://shop.example.com/cart'),
    event(
      'error',
      45_000,
      'TypeError',
      'cart is undefined',
      'TypeError: cart is undefined\n    at render (cart.js:12:3)'
    ),
    event('web_vital', 50_000, 'INP', '120'),
  ],
  timelineTruncated: false,
  pageVisits: [
    {
      page: '/',
      url: 'https://shop.example.com/',
      startTime: START,
      endTime: at(30_000),
      durationMs: 30_000,
      clickCount: 1,
      errorCount: 0,
      frustrationCount: 0,
      webVitals: { ...emptyWebVitals(), lcp: 1800 },
      load: {
        navigationStart: START,
        responseStartMs: 150,
        domContentLoadedMs: 700,
        loadMs: 1_200,
      },
    },
    {
      page: '/cart',
      url: 'https://shop.example.com/cart',
      startTime: at(30_000),
      endTime: at(60_000),
      durationMs: 30_000,
      clickCount: 0,
      errorCount: 1,
      frustrationCount: 0,
      webVitals: { ...emptyWebVitals(), cls: 0.3 },
      load: null,
    },
  ],
  requests: [
    request('https://shop.example.com/', 2, 0, { initiatorType: 'navigation', durationMs: 300 }),
    request('https://shop.example.com/app.js', 320, 0, { renderBlocking: true }),
    request('https://cdn.example.net/font.woff2', 400, 0, {
      initiatorType: 'css',
      phases: null,
      timingWithheld: true,
      transferSize: null,
      decodedBodySize: null,
    }),
    request('https://shop.example.com/api/cart', 5_010, 0, {
      initiatorType: 'fetch',
      method: 'POST',
      statusCode: 201,
      traceId: 'trace-1',
      spanId: 'span-1',
    }),
    request('https://shop.example.com/api/recommendations', 40_000, 1, {
      initiatorType: 'fetch',
      method: 'GET',
      statusCode: 503,
      failed: true,
    }),
  ],
  requestsTruncated: false,
  ...overrides,
});

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { response: { status } });

const mockAddSuccess = jest.fn();
const mockGetRedirectUrl = jest.fn(() => '/app/discover#/?esql');

/** Presses the header's Sessions list button, which may sit in the menu's overflow. */
const toggleSessionsList = async () => {
  if (!screen.queryByTestId('digitalExperienceSessionsListToggle')) {
    await openAppMenuOverflow();
  }
  fireEvent.click(screen.getByTestId('digitalExperienceSessionsListToggle'));
};

/** The page as its route renders it, with the session from the URL. */
function SessionRoute() {
  const {
    path: { sessionId },
  } = useDigitalExperienceParams('/{serviceName}/sessions/{sessionId}');
  return <SessionDetailPage serviceName="shop" sessionId={sessionId} />;
}

const renderPage = (extraSearch = '') => {
  jest.mocked(useKibanaServices).mockReturnValue({
    notifications: { toasts: { addSuccess: mockAddSuccess } },
    share: {
      url: {
        locators: {
          get: (id: string) =>
            id === 'DISCOVER_APP_LOCATOR' ? { getRedirectUrl: mockGetRedirectUrl } : undefined,
        },
      },
    },
    application: {
      capabilities: { apm: { show: true }, discover_v2: { show: true } },
      getUrlForApp: (appId: string, { path }: { path: string }) => `/app/${appId}${path}`,
    },
    http: {},
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
  const history = createMemoryHistory({
    initialEntries: [
      `/shop/sessions/abcdef123456?${TIME_QUERY}&source=otel&withJsErrors=true&page=2${extraSearch}`,
    ],
  });
  render(
    <RouterProvider
      history={history}
      router={digitalExperienceRouter as unknown as ComponentProps<typeof RouterProvider>['router']}
    >
      <SessionRoute />
    </RouterProvider>,
    {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>
            <MockAppHeaderProvider>{children}</MockAppHeaderProvider>
          </EuiProvider>
        </I18nProvider>
      ),
    }
  );
  return history;
};

const SESSIONS_HREF = `/app/digital_experience/shop/sessions?page=2&${TIME_QUERY}&source=otel&withJsErrors=true`;

const listedSession = (sessionId: string, user: string | null, jsErrorCount = 0) => ({
  ...detail().session,
  sessionId,
  user,
  jsErrorCount,
});

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  // The session, and the sessions list beside it.
  mockFetch.mockImplementation((endpoint: string, options: unknown) =>
    endpoint === DETAIL_ENDPOINT ? mockDetail(endpoint, options) : mockList(endpoint, options)
  );
  mockList.mockResolvedValue({
    sessions: [
      listedSession('first111', 'sam@example.com', 2),
      listedSession('abcdef123456', 'jane@example.com', 1),
    ],
    total: 2,
    page: 0,
    perPage: 25,
  });
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom: 'now-15m', rangeTo: 'now' },
    isTimeRangeInUrl: true,
    setTimeRange: jest.fn(),
  });
  jest.mocked(useDigitalExperienceRouter).mockReturnValue(digitalExperienceRouter);
});

describe('SessionDetailPage', () => {
  describe('session replay', () => {
    const withReplay = (hasReplay: boolean | null) => {
      const base = detail();
      return { ...base, session: { ...base.session, hasReplay } };
    };

    it('plays the replay above the timeline when the session has one', async () => {
      mockDetail.mockResolvedValue(withReplay(true));
      renderPage();

      const replay = await screen.findByTestId('digitalExperienceSessionReplay');
      expect(screen.getByRole('heading', { name: 'Replay' })).toBeInTheDocument();
      const timeline = screen.getByRole('heading', { name: 'Timeline' });
      expect(replay.compareDocumentPosition(timeline)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it.each([false, null])(
      'leaves the replay out when the session has none (%s)',
      async (hasReplay) => {
        mockDetail.mockResolvedValue(withReplay(hasReplay));
        renderPage();

        await screen.findByTestId('digitalExperienceSessionSummary');
        expect(screen.queryByTestId('digitalExperienceSessionReplay')).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Replay' })).not.toBeInTheDocument();
      }
    );
  });

  it('leads back to the sessions list it was opened from', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    await screen.findByTestId('digitalExperienceSessionSummary');
    expect(useRouteBreadcrumb).toHaveBeenLastCalledWith([
      { text: 'shop', href: `/app/digital_experience/shop?${TIME_QUERY}&source=otel` },
      { text: 'Sessions', href: SESSIONS_HREF },
      { text: 'abcdef12' },
    ]);
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.back)).toHaveAttribute(
      'href',
      SESSIONS_HREF
    );
    expect(mockFetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}',
      {
        signal: expect.any(AbortSignal),
        params: { path: { serviceName: 'shop', sessionId: 'abcdef123456' } },
      }
    );
  });

  it('copies the session ID from the header', async () => {
    mockDetail.mockResolvedValue(detail());
    document.execCommand = jest.fn().mockReturnValue(true);
    renderPage();

    // The header swaps its items once the session loads, so copy from the loaded header.
    await screen.findByTestId('digitalExperienceSessionUser');
    fireEvent.click(screen.getByTestId('digitalExperienceSessionIdCopy'));
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(mockAddSuccess).toHaveBeenCalledWith('Session ID copied');
  });

  it('summarizes the session', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('Session');
    // Who and when are in the header once the session loads, its ID in the summary.
    expect(await screen.findByTestId('digitalExperienceSessionUser')).toHaveTextContent(
      'jane@example.com'
    );
    expect(screen.getByTestId('digitalExperienceSessionStarted')).toHaveTextContent('1 min 0 s');
    expect(screen.getByTestId('digitalExperienceSessionStat-duration')).toHaveTextContent(
      '1 min 0 s'
    );
    const stat = (id: string) => within(screen.getByTestId(`digitalExperienceSessionStat-${id}`));
    // Page views count in-app navigations too, page loads only full loads.
    expect(stat('pages').getByText('Page views')).toBeInTheDocument();
    expect(stat('pages').getByText('2')).toBeInTheDocument();
    expect(stat('pageLoads').getByText('Page loads')).toBeInTheDocument();
    expect(stat('pageLoads').getByText('1')).toBeInTheDocument();
    expect(stat('jsErrors').getByText('JS errors')).toBeInTheDocument();
    expect(stat('jsErrors').getByText('1')).toBeInTheDocument();
    expect(stat('failedRequests').getByText('Failed requests of 8')).toBeInTheDocument();
    expect(stat('failedRequests').getByText('2')).toBeInTheDocument();
    const metadata = screen.getByTestId('digitalExperienceSessionMetadata');
    expect(metadata).toHaveTextContent('Session IDabcdef123456');
    expect(metadata).toHaveTextContent('Firefox 131 · Linux');
    expect(metadata).toHaveTextContent('Amsterdam, North Holland, NL');
    expect(metadata).toHaveTextContent('/ → /cart');
    const vitals = screen.getByTestId('digitalExperienceSessionVitals');
    expect(within(vitals).getByTestId('digitalExperienceWebVital-lcp')).toHaveTextContent(
      'LCP 1.80 s'
    );
    expect(within(vitals).getByTestId('digitalExperienceWebVital-cls')).toHaveTextContent(
      'CLS 0.300'
    );
  });

  it('shows the outcome of the session in the header, and opens its raw events in Discover', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    expect(await screen.findByTestId('digitalExperienceSessionBadge-jsErrors')).toHaveTextContent(
      '1 JS error'
    );
    expect(screen.getByTestId('digitalExperienceSessionBadge-failedRequests')).toHaveTextContent(
      '2 failed requests'
    );
    expect(screen.getByTestId('digitalExperienceSessionBadge-environment')).toHaveTextContent(
      'production'
    );
    expect(screen.queryByTestId('digitalExperienceSessionBadge-bounced')).not.toBeInTheDocument();

    expect(mockGetRedirectUrl).toHaveBeenLastCalledWith({
      query: {
        esql: [
          'FROM traces-*.otel-*, logs-*.otel-*',
          '  | WHERE session.id == "abcdef123456" AND service.name == "shop"',
          '  | SORT @timestamp ASC',
        ].join('\n'),
      },
      timeRange: { from: '2026-10-20T09:59:00.000Z', to: '2026-10-20T10:06:00.000Z' },
    });
    await openAppMenuOverflow();
    expect(screen.getByTestId('digitalExperienceSessionOpenInDiscover')).toHaveAttribute(
      'href',
      '/app/discover#/?esql'
    );
  });

  it('draws a waterfall segment per page visit with error markers', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    const waterfall = await screen.findByTestId('digitalExperienceSessionWaterfall');
    const segments = within(waterfall).getAllByTestId('digitalExperienceSessionWaterfallSegment');
    // Positioned through their tooltip anchors, so the tooltips point at them.
    expect(
      segments.map(({ parentElement }) => [parentElement?.style.left, parentElement?.style.width])
    ).toEqual([
      ['0%', '50%'],
      ['50%', '50%'],
    ]);
    expect(segments[1]).toHaveAccessibleName('/cart: 30 s, 0 clicks, 1 error');
    const marker = within(waterfall).getByTestId('digitalExperienceSessionWaterfallError');
    // Focusable, with the error in its name, as its tooltip shows it.
    expect(marker).toHaveAttribute('tabindex', '0');
    expect(marker).toHaveAccessibleName('0:45 TypeError: cart is undefined');
    // At the error's offset, shifted back by the same share of its width so it stays in the bar.
    expect(marker.parentElement).toHaveStyle({ left: '75%', transform: 'translateX(-75%)' });
  });

  it('marks frustration on the waterfall, apart from errors', async () => {
    mockDetail.mockResolvedValue(withFrustration());
    renderPage();

    const waterfall = await screen.findByTestId('digitalExperienceSessionWaterfall');
    const markers = within(waterfall).getAllByTestId(
      'digitalExperienceSessionWaterfallFrustration'
    );
    expect(markers.map((marker) => marker.getAttribute('aria-label'))).toEqual([
      'Rage click (5 clicks) on #pay',
      'Dead click on a.help',
    ]);
    expect(markers[0]).toHaveAttribute('tabindex', '0');
    expect(within(waterfall).getAllByTestId('digitalExperienceSessionWaterfallError')).toHaveLength(
      1
    );
  });

  it('lists frustration on its page, with the number of clicks of a rage click', async () => {
    mockDetail.mockResolvedValue(withFrustration());
    renderPage();

    const [home, cart] = await screen.findAllByTestId('digitalExperiencePageVisit');
    expect(within(home).queryByTestId('digitalExperienceSessionEvent-frustration')).toBeNull();
    const [rage, dead] = within(cart).getAllByTestId('digitalExperienceSessionEvent-frustration');
    expect(rage).toHaveTextContent('Rage click (5 clicks)');
    expect(rage).toHaveTextContent('#pay');
    expect(rage).not.toHaveTextContent('elastic.frustration');
    expect(dead).toHaveTextContent('Dead click');
    expect(dead).not.toHaveTextContent('clicks');
    expect(within(cart).getByTestId('digitalExperienceVisitFrustration')).toHaveTextContent(
      '2 frustration signals'
    );
    expect(within(home).queryByTestId('digitalExperienceVisitFrustration')).toBeNull();
  });

  it('breaks the frustration of the session down by type in its summary', async () => {
    mockDetail.mockResolvedValue(withFrustration());
    renderPage();

    const stat = await screen.findByTestId('digitalExperienceSessionStat-frustration');
    expect(stat).toHaveTextContent('Frustration signals');
    expect(stat).toHaveTextContent('2');
    expect(
      screen.getByTestId('digitalExperienceSessionStatBreakdown-frustration')
    ).toHaveTextContent('1 rage, 1 dead, 0 error clicks');
    expect(
      screen.getByTestId('digitalExperienceSessionStatBreakdown-frustration')
    ).not.toHaveTextContent('Needs EDOT Browser');
  });

  it('counts the frustration signals of the session, not clicks, in its header and the rail', async () => {
    const base = withFrustration();
    // The header shows two badges at most, and the others collapse.
    const frustrated = {
      ...base,
      session: { ...base.session, jsErrorCount: 0, failedRequestCount: 0 },
    };
    mockDetail.mockResolvedValue(frustrated);
    mockList.mockResolvedValue({
      sessions: [
        {
          ...listedSession('abcdef123456', 'jane@example.com'),
          frustration: frustrated.session.frustration,
        },
        {
          ...listedSession('first111', 'sam@example.com'),
          frustration: { rageClicks: 1, deadClicks: 0, errorClicks: 0, total: 1 },
        },
      ],
      total: 2,
      page: 0,
      perPage: 25,
    });
    renderPage();

    expect(
      await screen.findByTestId('digitalExperienceSessionBadge-frustration')
    ).toHaveTextContent('2 frustration signals');
    const rail = await screen.findByTestId('digitalExperienceSessionsRail');
    expect(
      await within(rail).findByTestId('digitalExperienceSessionsRailItem-abcdef123456')
    ).toHaveTextContent('2 frustration signals');
    expect(
      within(rail).getByTestId('digitalExperienceSessionsRailItem-first111')
    ).toHaveTextContent('1 frustration signal');
  });

  it('says a session without frustration signals was reported by EDOT Browser with detection', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    await screen.findByTestId('digitalExperienceSessionStat-frustration');
    const hint = screen.getByTestId('digitalExperienceSessionStatBreakdown-frustration');
    expect(hint).toHaveTextContent('None. Reported by EDOT Browser with frustration detection.');
    expect(hint).not.toHaveTextContent('rage');
  });

  it('filters the journey to frustration', async () => {
    mockDetail.mockResolvedValue(withFrustration());
    renderPage();

    await screen.findAllByTestId('digitalExperiencePageVisit');
    const chip = screen.getByTestId('digitalExperienceActivityFilter-frustration');
    expect(chip).toHaveTextContent('Frustration');
    expect(chip).toHaveTextContent('2');
    expect(screen.getAllByTestId('digitalExperienceSessionEvent-frustration')).toHaveLength(2);
    expect(screen.getAllByTestId('digitalExperienceSessionEvent-click').length).toBeGreaterThan(0);
    fireEvent.click(chip);
    expect(screen.queryAllByTestId('digitalExperienceSessionEvent-frustration')).toHaveLength(0);
    expect(screen.getAllByTestId('digitalExperienceSessionEvent-click').length).toBeGreaterThan(0);
  });

  it('lists what happened on each page', async () => {
    mockDetail.mockResolvedValue(detail());
    const scrollIntoView = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
    renderPage();

    const visits = await screen.findAllByTestId('digitalExperiencePageVisit');
    expect(visits).toHaveLength(2);
    expect(visits[0]).toHaveTextContent('/');
    expect(within(visits[0]).getByTestId('digitalExperienceVisitLoad')).toHaveTextContent(
      'Loaded in 1.20 s'
    );
    expect(within(visits[0]).getByTestId('digitalExperienceVisitRequests')).toHaveTextContent(
      '4 requests · 6 KB'
    );
    expect(visits[1]).toHaveTextContent('In-app navigation');
    expect(visits[1]).toHaveTextContent('1 failed');
    // Page views and clicks read by kind, not by their raw event names.
    const click = within(visits[0]).getByTestId('digitalExperienceSessionEvent-click');
    expect(click).toHaveTextContent('Click');
    expect(click).toHaveTextContent('button#add');
    expect(
      within(visits[0]).getByTestId('digitalExperienceSessionEvent-page_view')
    ).toHaveTextContent('Page view');
    expect(visits[0]).not.toHaveTextContent('browser.navigation');
    const error = within(visits[1]).getByTestId('digitalExperienceSessionEvent-error');
    // From the start of the page, to a hundredth of a second.
    expect(error).toHaveTextContent('15.00 s');
    expect(error).toHaveTextContent('TypeError');
    expect(error).toHaveTextContent('cart is undefined');
    expect(visits[1]).toHaveTextContent('1 error');
    expect(within(visits[1]).getByTestId('digitalExperienceWebVital-cls')).toBeInTheDocument();
    // A web vital event is a rated badge, like the visit's own vitals.
    expect(
      within(within(visits[1]).getByTestId('digitalExperienceSessionEvent-web_vital')).getByTestId(
        'digitalExperienceWebVital-inp'
      )
    ).toHaveAttribute('data-rating', 'good');
    // No scroll box of its own: the page scrolls as a whole.
    expect(within(visits[1]).getByRole('region', { name: 'Events on /cart' })).not.toHaveAttribute(
      'tabindex'
    );

    // The sessions list scrolls its current session into view too.
    scrollIntoView.mockClear();
    fireEvent.click(screen.getAllByTestId('digitalExperienceSessionWaterfallSegment')[1]);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
  });

  it('draws the requests of each page as a waterfall, with the click that fired one before it', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    const [home, cart] = await screen.findAllByTestId('digitalExperiencePageVisit');
    const rows = within(home).getAllByTestId(/^digitalExperience(ActivityRequest|SessionEvent-)/);
    expect(rows.map((row) => row.getAttribute('data-test-subj'))).toEqual([
      'digitalExperienceSessionEvent-page_view',
      'digitalExperienceActivityRequest',
      'digitalExperienceActivityRequest',
      'digitalExperienceActivityRequest',
      'digitalExperienceSessionEvent-click',
      'digitalExperienceActivityRequest',
    ]);
    // Paths on the page's own origin, the host for other origins.
    expect(rows[2]).toHaveTextContent('JS/app.js');
    expect(rows[2]).toHaveTextContent('blocking');
    expect(rows[3]).toHaveTextContent('cdn.example.net/font.woff2');
    expect(rows[5]).toHaveTextContent('POST /api/cart');
    expect(within(home).getByTestId('digitalExperienceMilestone-load')).toHaveTextContent(
      'Load 1.20 s'
    );
    expect(within(cart).getByTestId('digitalExperienceActivityRequest')).toHaveTextContent(
      '503 · 120 ms'
    );

    fireEvent.click(within(rows[5]).getByRole('button'));
    const details = within(home).getByTestId('digitalExperienceRequestDetails');
    expect(details).toHaveTextContent('Waiting for the server 60 ms');
    // Around the request, so that APM's fallback to its traces page isn't left on a recent window.
    const traceUrl = new URL(
      within(details).getByTestId('digitalExperienceRequestTraceLink').getAttribute('href') ?? '',
      'http://localhost'
    );
    expect(traceUrl.pathname).toBe('/app/apm/link-to/trace/trace-1');
    expect(Object.fromEntries(traceUrl.searchParams)).toEqual({
      rangeFrom: new Date(Date.parse(at(5_010)) - 5 * 60_000).toISOString(),
      rangeTo: new Date(Date.parse(at(5_010)) + 120 + 5 * 60_000).toISOString(),
    });

    fireEvent.click(within(rows[3]).getByRole('button'));
    expect(within(home).getByTestId('digitalExperienceRequestDetails')).toHaveTextContent(
      'Timing-Allow-Origin'
    );
  });

  it('shows the stack trace of an error on demand', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    const error = await screen.findByTestId('digitalExperienceSessionEvent-error');
    fireEvent.click(within(error).getByRole('button'));
    expect(within(error).getByTestId('digitalExperienceErrorStacktrace')).toHaveTextContent(
      'at render (cart.js:12:3)'
    );
  });

  it('shows the exception behind an error click, and its trace, on demand', async () => {
    const base = withFrustration();
    mockDetail.mockResolvedValue({
      ...base,
      timeline: [
        ...base.timeline,
        {
          ...frustrationEvent('elastic.frustration.error_click', 44_000, '#checkout'),
          exception: {
            type: 'TypeError',
            message: 'cart is undefined',
            stacktrace: 'TypeError: cart is undefined\n    at pay (cart.js:3:1)',
          },
          traceId: 'trace-2',
          spanId: 'span-2',
        },
      ],
    });
    renderPage();

    const [, cart] = await screen.findAllByTestId('digitalExperiencePageVisit');
    const [rage, dead, errorClick] = within(cart).getAllByTestId(
      'digitalExperienceSessionEvent-frustration'
    );
    // Nothing to show for a rage or dead click without an exception or a trace.
    expect(within(rage).queryByRole('button')).toBeNull();
    expect(within(dead).queryByRole('button')).toBeNull();
    expect(errorClick).toHaveTextContent('Error click');

    fireEvent.click(within(errorClick).getByRole('button'));
    expect(
      within(errorClick).getByTestId('digitalExperienceFrustrationException')
    ).toHaveTextContent('Uncaught errorTypeError: cart is undefined');
    expect(within(errorClick).getByTestId('digitalExperienceErrorStacktrace')).toHaveTextContent(
      'at pay (cart.js:3:1)'
    );
    expect(
      new URL(
        within(errorClick).getByTestId('digitalExperienceEventTraceLink').getAttribute('href') ??
          '',
        'http://localhost'
      ).pathname
    ).toBe('/app/apm/link-to/trace/trace-2');
  });

  it('expands an error click without a stack trace to its exception alone', async () => {
    const base = withFrustration();
    mockDetail.mockResolvedValue({
      ...base,
      timeline: [
        ...base.timeline,
        {
          ...frustrationEvent('elastic.frustration.error_click', 44_000, '#checkout'),
          exception: { type: null, message: 'out of stock', stacktrace: null },
        },
      ],
    });
    renderPage();

    const [, cart] = await screen.findAllByTestId('digitalExperiencePageVisit');
    const errorClick = within(cart).getAllByTestId('digitalExperienceSessionEvent-frustration')[2];
    fireEvent.click(within(errorClick).getByRole('button'));
    expect(
      within(errorClick).getByTestId('digitalExperienceFrustrationException')
    ).toHaveTextContent('out of stock');
    expect(within(errorClick).queryByTestId('digitalExperienceErrorStacktrace')).toBeNull();
    expect(within(errorClick).queryByTestId('digitalExperienceErrorNoStacktrace')).toBeNull();
    expect(within(errorClick).queryByTestId('digitalExperienceEventTraceLink')).toBeNull();
  });

  it('filters the journey by kind and by text', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    await screen.findAllByTestId('digitalExperiencePageVisit');
    expect(screen.getByTestId('digitalExperienceActivityFilter-request')).toHaveTextContent('5');
    fireEvent.click(screen.getByTestId('digitalExperienceActivityFilter-request'));
    expect(screen.queryAllByTestId('digitalExperienceActivityRequest')).toHaveLength(0);
    expect(screen.getByTestId('digitalExperienceSessionEvent-click')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceActivityFilter-request'));
    const requestRows = () => screen.queryAllByTestId('digitalExperienceActivityRequest');
    const before = requestRows().length;
    fireEvent.change(screen.getByTestId('digitalExperienceActivitySearch'), {
      target: { value: 'api/cart' },
    });
    // The pages' waterfalls aren't rebuilt for each key: the search waits for a pause in typing.
    expect(requestRows()).toHaveLength(before);
    expect(screen.getByTestId('digitalExperienceActivitySearch')).toHaveValue('api/cart');

    await waitFor(() => expect(requestRows()).toHaveLength(1));
    expect(screen.queryByTestId('digitalExperienceSessionEvent-click')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('digitalExperienceActivityEmpty')).toHaveLength(1);
  });

  it('shows the first rows of a busy page, and all of them on demand', async () => {
    const polls = Array.from({ length: 20 }, (_, index) =>
      request(`https://shop.example.com/img/${index}.png`, 31_000 + index * 100, 1, {
        initiatorType: 'img',
      })
    );
    mockDetail.mockResolvedValue(detail({ requests: polls }));
    renderPage();

    const [, cart] = await screen.findAllByTestId('digitalExperiencePageVisit');
    expect(within(cart).getAllByTestId('digitalExperienceActivityRequest')).toHaveLength(14);
    const showAll = within(cart).getByTestId('digitalExperienceActivityShowAll');
    expect(showAll).toHaveTextContent('Show all 23 rows (8 more)');

    fireEvent.click(showAll);
    expect(within(cart).getAllByTestId('digitalExperienceActivityRequest')).toHaveLength(20);
    expect(showAll).toHaveTextContent('Show the first 15 rows');
  });

  it('lays the requests of a folded run out as wide as the rest of the page, on its axis', async () => {
    const polls = Array.from({ length: 5 }, (_, index) =>
      request(`https://shop.example.com/api/stock?n=${index}`, 1_000 + index * 500, 0, {
        initiatorType: 'fetch',
        method: 'GET',
        statusCode: 200,
      })
    );
    mockDetail.mockResolvedValue(detail({ requests: polls }));
    renderPage();

    const [home] = await screen.findAllByTestId('digitalExperiencePageVisit');
    const run = within(home).getByTestId('digitalExperienceActivityRepeatedRequests');
    expect(run).toHaveTextContent('×5');

    fireEvent.click(within(run).getByRole('button'));
    const list = within(home).getByTestId('digitalExperienceActivityRepeatedRequestsList');
    // Not inside the folded row, whose indent would narrow the grid and shift every bar.
    expect(run).not.toContainElement(list);
    expect(within(list).getAllByTestId('digitalExperienceActivityRequest')).toHaveLength(5);
  });

  it('calls a visit an in-app navigation only when it has no page load', async () => {
    const { pageVisits } = detail();
    mockDetail.mockResolvedValue(
      detail({
        pageVisits: [
          {
            ...pageVisits[0],
            // The user left before the load event: neither a load time nor an in-app navigation.
            load: {
              navigationStart: START,
              responseStartMs: 150,
              domContentLoadedMs: null,
              loadMs: null,
            },
          },
          pageVisits[1],
        ],
      })
    );
    renderPage();

    const [home, cart] = await screen.findAllByTestId('digitalExperiencePageVisit');
    expect(home).not.toHaveTextContent('In-app navigation');
    expect(within(home).queryByTestId('digitalExperienceVisitLoad')).not.toBeInTheDocument();
    expect(cart).toHaveTextContent('In-app navigation');
  });

  it('keeps the full text of a click readable when its row cuts it short', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    const click = await screen.findByTestId('digitalExperienceSessionEvent-click');
    expect(within(click).getByTitle('button#add')).toBeInTheDocument();
  });

  it('says a request that never got a response failed, not that it answered 0', async () => {
    mockDetail.mockResolvedValue(
      detail({
        requests: [
          request('https://shop.example.com/api/offline', 6_000, 0, {
            initiatorType: 'fetch',
            method: 'GET',
            failed: true,
            statusCode: 0,
          }),
        ],
      })
    );
    renderPage();

    const [home] = await screen.findAllByTestId('digitalExperiencePageVisit');
    const row = within(home).getByTestId('digitalExperienceActivityRequest');
    expect(row).toHaveTextContent('failed · 120 ms');
    expect(row).not.toHaveTextContent('0 · 120 ms');
  });

  it('lists the sessions beside it, with the same list query, the current one marked', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    const rail = await screen.findByTestId('digitalExperienceSessionsRail');
    const current = await within(rail).findByTestId(
      'digitalExperienceSessionsRailItem-abcdef123456'
    );
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current).toHaveTextContent('jane@example.com');
    // Links keep the list's query, so the next session's Back leads to the same list.
    expect(within(rail).getByTestId('digitalExperienceSessionsRailItem-first111')).toHaveAttribute(
      'href',
      `/app/digital_experience/shop/sessions/first111?page=2&${TIME_QUERY}&source=otel&withJsErrors=true`
    );
    expect(mockList).toHaveBeenCalledWith(
      'GET /internal/digital_experience/applications/{serviceName}/sessions',
      expect.objectContaining({
        params: expect.objectContaining({
          query: expect.objectContaining({ withJsErrors: 'true', page: 2 }),
        }),
      })
    );
    expect(within(rail).getByTestId('digitalExperienceSessionsRailEditFilters')).toHaveAttribute(
      'href',
      SESSIONS_HREF
    );
  });

  it('keeps the frustration filters of the list in the rail and its links', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage('&withFrustration=true&frustrationTarget=%23pay&frustrationPage=%2Fcheckout');

    const rail = await screen.findByTestId('digitalExperienceSessionsRail');
    const paramsOf = (testId: string) =>
      Object.fromEntries(
        new URL(within(rail).getByTestId(testId).getAttribute('href') ?? '', 'http://localhost')
          .searchParams
      );
    const frustrationParams = {
      withFrustration: 'true',
      frustrationTarget: '#pay',
      frustrationPage: '/checkout',
    };
    await within(rail).findByTestId('digitalExperienceSessionsRailItem-first111');
    expect(paramsOf('digitalExperienceSessionsRailItem-first111')).toEqual(
      expect.objectContaining(frustrationParams)
    );
    expect(paramsOf('digitalExperienceSessionsRailEditFilters')).toEqual(
      expect.objectContaining(frustrationParams)
    );
    expect(mockList).toHaveBeenCalledWith(
      'GET /internal/digital_experience/applications/{serviceName}/sessions',
      expect.objectContaining({
        params: expect.objectContaining({
          query: expect.objectContaining(frustrationParams),
        }),
      })
    );
  });

  it('titles a session in the list by its user, else by the pages it went through', async () => {
    mockList.mockResolvedValue({
      sessions: [
        listedSession('abcdef123456', 'jane@example.com', 1),
        { ...listedSession('feed0000beef', null), journey: ['/', '/cart', '/checkout', '/pay'] },
      ],
      total: 2,
      page: 0,
      perPage: 25,
    });
    mockDetail.mockResolvedValue(detail());
    renderPage();

    const known = await screen.findByTestId('digitalExperienceSessionsRailItem-abcdef123456');
    expect(within(known).getByTestId('digitalExperienceSessionsRailItemTitle')).toHaveTextContent(
      'jane@example.com'
    );
    expect(within(known).getByTestId('digitalExperienceSessionsRailItemId')).toHaveTextContent(
      'abcdef12'
    );

    const anonymous = screen.getByTestId('digitalExperienceSessionsRailItem-feed0000beef');
    expect(
      within(anonymous).getByTestId('digitalExperienceSessionsRailItemTitle')
    ).toHaveTextContent('/ → /cart → /checkout +1');
    expect(anonymous).toHaveTextContent('Anonymous');
    expect(within(anonymous).getByTestId('digitalExperienceSessionsRailItemId')).toHaveTextContent(
      'feed0000'
    );
  });

  it('searches the sessions list as the user types, once they pause', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();
    await screen.findByTestId('digitalExperienceSessionsRailItem-abcdef123456');
    expect(mockList).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByTestId('digitalExperienceSessionsRailSearch'), {
      target: { value: 'jane' },
    });

    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
    expect(mockList).toHaveBeenLastCalledWith(
      'GET /internal/digital_experience/applications/{serviceName}/sessions',
      expect.objectContaining({
        params: expect.objectContaining({
          // A new search starts on the first page.
          query: expect.objectContaining({ query: 'jane', page: 0 }),
        }),
      })
    );
    expect(mockList).toHaveBeenCalledTimes(2);
  });

  it('shows the sessions list in a flyout', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    const flyout = await screen.findByTestId('digitalExperienceSessionsFlyout');
    expect(within(flyout).getByTestId('digitalExperienceSessionsRail')).toBeInTheDocument();
  });

  it('hides the sessions list, and shows it again from the header', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    fireEvent.click(await screen.findByTestId('digitalExperienceSessionsRailHide'));
    expect(screen.queryByTestId('digitalExperienceSessionsFlyout')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('digitalExperience.sessionDetail.rail')).toBe('"hidden"');
    // The session stays, without loading again.
    expect(screen.getByTestId('digitalExperienceSessionSummary')).toBeInTheDocument();
    expect(mockDetail).toHaveBeenCalledTimes(1);

    await toggleSessionsList();
    expect(await screen.findByTestId('digitalExperienceSessionsFlyout')).toBeInTheDocument();
    expect(window.localStorage.getItem('digitalExperience.sessionDetail.rail')).toBe('"flyout"');
  });

  it('shows the list for a choice stored before it was a flyout', async () => {
    window.localStorage.setItem('digitalExperience.sessionDetail.rail', '"left"');
    mockDetail.mockResolvedValue(detail());
    renderPage();

    expect(await screen.findByTestId('digitalExperienceSessionsFlyout')).toBeInTheDocument();
  });

  it('moves to another session without loading the list again, keeping the previous one until it loads', async () => {
    let resolveNext: (value: SessionDetailResponse) => void = () => {};
    mockDetail
      .mockResolvedValueOnce(detail())
      .mockReturnValueOnce(new Promise((resolve) => (resolveNext = resolve)));
    const history = renderPage();
    await screen.findByTestId('digitalExperienceSessionsRailItem-abcdef123456');

    act(() => {
      history.push(`/shop/sessions/first111?${TIME_QUERY}&source=otel&withJsErrors=true&page=2`);
    });

    expect(mockList).toHaveBeenCalledTimes(1);
    expect(mockDetail).toHaveBeenCalledTimes(2);
    // The previous session stays, with a progress bar, instead of a blank loading page.
    expect(screen.getByTestId('digitalExperienceSessionSummary')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceSessionLoadingNext')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceSessionLoading')).not.toBeInTheDocument();
    // The header no longer describes the previous session, whose ID the breadcrumb has left.
    expect(screen.queryByTestId('digitalExperienceSessionUser')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceSessionId')).toHaveTextContent('first111');

    await act(async () => {
      resolveNext(
        detail({ session: { ...detail().session, sessionId: 'first111', user: 'sam@example.com' } })
      );
    });
    expect(await screen.findByTestId('digitalExperienceSessionUser')).toHaveTextContent(
      'sam@example.com'
    );
    expect(screen.queryByTestId('digitalExperienceSessionLoadingNext')).not.toBeInTheDocument();
    expect(mockList).toHaveBeenCalledTimes(1);
  });

  it('says when the requests are cut short', async () => {
    mockDetail.mockResolvedValue(detail({ requestsTruncated: true }));
    renderPage();

    expect(
      await screen.findByTestId('digitalExperienceSessionRequestsTruncated')
    ).toBeInTheDocument();
  });

  it('says when the timeline is cut short', async () => {
    mockDetail.mockResolvedValue(detail({ timelineTruncated: true }));
    renderPage();

    expect(
      await screen.findByTestId('digitalExperienceSessionTimelineTruncated')
    ).toBeInTheDocument();
  });

  it('explains a session without page views', async () => {
    mockDetail.mockResolvedValue(detail({ pageVisits: [], timeline: [] }));
    renderPage();

    expect(await screen.findByTestId('digitalExperienceSessionNoPageVisits')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceSessionWaterfall')).not.toBeInTheDocument();
  });

  it('leads back to the list when the session does not exist', async () => {
    mockDetail.mockRejectedValue(httpError(404, 'Session [abcdef123456] not found'));
    renderPage();

    expect(await screen.findByTestId('digitalExperienceSessionNotFoundBack')).toHaveAttribute(
      'href',
      SESSIONS_HREF
    );
  });

  it('retries a failed load', async () => {
    mockDetail.mockRejectedValueOnce(httpError(500, 'Could not load the sessions.'));
    renderPage();

    expect(await screen.findByTestId('digitalExperienceSessionError')).toHaveTextContent(
      'Could not load the sessions.'
    );
    mockDetail.mockResolvedValue(detail());
    fireEvent.click(screen.getByTestId('digitalExperienceSessionRetry'));

    expect(await screen.findByTestId('digitalExperienceSessionSummary')).toBeInTheDocument();
  });
});

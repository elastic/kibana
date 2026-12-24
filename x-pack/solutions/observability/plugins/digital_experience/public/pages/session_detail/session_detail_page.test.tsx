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
import type { ReplayMarker } from '@kbn/session-replay-player';
import { RouterProvider } from '@kbn/typed-react-router-config';
import { emptyFrustration } from '../../../common/frustration';
import {
  emptyWebVitals,
  type SessionActivityCounts,
  type SessionActivityKind,
  type SessionDetailResponse,
  type SessionPageVisit,
  type SessionRequest,
  type SessionSummary,
  type SessionTimelineEvent,
  type SessionVisitMatchesResponse,
  type SessionVisitsResponse,
} from '../../../common/sessions';
import { useRouteBreadcrumb } from '../../breadcrumbs/use_route_breadcrumb';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { useDigitalExperienceParams } from '../../hooks/use_digital_experience_params';
import { useDigitalExperienceRouter } from '../../hooks/use_digital_experience_router';
import { digitalExperienceLinkRouter as digitalExperienceRouter } from '../../route_definitions';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import { remoteSessionHref, SessionDetailPage } from './session_detail_page';
import {
  AUTO_OPEN_ISSUE_VISITS,
  AUTO_OPEN_ISSUES_UP_TO_VISITS,
  VIRTUALIZE_ABOVE_VISITS,
} from './utils/journey_navigation';
import { useIndices } from '../../hooks/use_indices';
import { LOCAL_INDICES, resolveIndices } from '../../../common/indices';

jest.mock('../../hooks/use_indices');
jest.mock('../../breadcrumbs/use_route_breadcrumb');
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_time_range');
jest.mock('../../hooks/use_digital_experience_router');
// The player is tested in its package; it needs a browser to play.
const mockReplayPlayer = jest.fn<void, [{ markers: ReplayMarker[] }]>();
jest.mock('@kbn/session-replay-player', () => ({
  SessionReplayPlayer: (props: { markers: ReplayMarker[] }) => {
    mockReplayPlayer(props);
    return null;
  },
}));

const mockFetch = jest.fn();
const mockDetail = jest.fn();
const mockList = jest.fn();
const DETAIL_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}';
const VISITS_ENDPOINT =
  'POST /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/visits';
const MATCHES_ENDPOINT =
  'POST /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/visit_matches';
jest.mock('@kbn/server-route-repository-client', () => ({
  createRepositoryClient: jest.fn(() => ({ fetch: (...args: unknown[]) => mockFetch(...args) })),
}));

const START = '2026-10-20T10:00:00.000Z';
const at = (offsetMs: number) => new Date(Date.parse(START) + offsetMs).toISOString();
const TIME_QUERY = 'rangeFrom=now-15m&rangeTo=now';

/**
 * A session as the tests describe it, all in one place: the API serves it in two parts, the
 * visits with their counts and then what happened in the visits that are opened.
 */
interface Fixture {
  session: SessionSummary;
  timeline: SessionTimelineEvent[];
  timelineTruncated: boolean;
  pageVisits: Array<Omit<SessionPageVisit, 'requestCount' | 'failedRequestCount' | 'transferSize'>>;
  requests: SessionRequest[];
  requestsTruncated: boolean;
  /** What the session-level search for the replay's clicks returns, if the test sets it. */
  clickMarkers?: SessionTimelineEvent[];
  clickMarkersTruncated?: boolean;
}

/** The visit an event happened in: the last one that started at or before it. */
const visitIndexOf = (fixture: Fixture, { timestamp }: SessionTimelineEvent): number =>
  Math.max(
    0,
    fixture.pageVisits.findLastIndex(
      ({ startTime }) => Date.parse(startTime) <= Date.parse(timestamp)
    )
  );

const toSkeleton = (fixture: Fixture): SessionDetailResponse => {
  const counts: SessionActivityCounts = {
    request: fixture.requests.length,
    click: 0,
    error: 0,
    frustration: 0,
    web_vital: 0,
  };
  fixture.timeline.forEach(({ kind }) => {
    if (kind === 'click' || kind === 'error' || kind === 'frustration' || kind === 'web_vital') {
      counts[kind] += 1;
    }
  });
  return {
    session: fixture.session,
    pageVisits: fixture.pageVisits.map((visit, index) => {
      const own = fixture.requests.filter(({ visitIndex }) => visitIndex === index);
      return {
        ...visit,
        requestCount: own.length,
        failedRequestCount: own.filter(({ failed }) => failed).length,
        transferSize: own.reduce((sum, { transferSize }) => sum + (transferSize ?? 0), 0),
      };
    }),
    pageVisitsTruncated: fixture.timelineTruncated,
    markers: fixture.timeline.filter(({ kind }) => kind === 'error' || kind === 'frustration'),
    markersTruncated: false,
    clickMarkers: fixture.clickMarkers ?? [],
    clickMarkersTruncated: fixture.clickMarkersTruncated ?? false,
    counts,
  };
};

const toVisits = (fixture: Fixture, startTimes: string[]): SessionVisitsResponse => ({
  visits: startTimes.flatMap((startTime) => {
    const index = fixture.pageVisits.findIndex((visit) => visit.startTime === startTime);
    if (index < 0) {
      return [];
    }
    return [
      {
        startTime,
        events: fixture.timeline.filter((event) => visitIndexOf(fixture, event) === index),
        eventsTruncated: false,
        requests: fixture.requests.filter(({ visitIndex }) => visitIndex === index),
        requestsTruncated: fixture.requestsTruncated,
      },
    ];
  }),
});

/** The visits with a request or an event of the kinds that holds the text, as the API searches them. */
const toMatches = (
  fixture: Fixture,
  search: string,
  kinds: SessionActivityKind[]
): SessionVisitMatchesResponse => {
  const text = search.toLowerCase();
  const holds = (...values: Array<string | null>) =>
    values.some((value) => value?.toLowerCase().includes(text));
  return {
    startTimes: fixture.pageVisits
      .filter(
        ({ startTime }, index) =>
          (kinds.includes('request') &&
            fixture.requests.some(
              (request) => request.visitIndex === index && holds(request.url, request.method)
            )) ||
          fixture.timeline.some(
            (item) =>
              visitIndexOf(fixture, item) === index &&
              item.kind !== 'page_view' &&
              kinds.includes(item.kind as SessionActivityKind) &&
              holds(item.name, item.detail)
          )
      )
      .map(({ startTime }) => startTime),
  };
};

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

const withFrustration = (): Fixture => {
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

const detail = (overrides: Partial<Fixture> = {}): Fixture => ({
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
    cluster: null,
    kibanaUrl: null,
    entryPage: '/',
    exitPage: '/cart',
    journey: ['/', '/cart'],
    jsErrorPages: [],
    failedRequestPages: [],
    frustrationPages: [],
    environment: 'production',
    release: null,
    user: 'jane@example.com',
    userAgent: { browser: 'Firefox', browserVersion: '131', os: 'Linux', device: null },
    geo: { countryIso: 'NL', region: 'North Holland', city: 'Amsterdam' },
    webVitals: { ...emptyWebVitals(), lcp: 1800, cls: 0.3 },
    experience: 'tolerating',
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

/** The page visit cards, once the details of the open ones have loaded. */
const findVisits = async () => {
  const visits = await screen.findAllByTestId('digitalExperiencePageVisit');
  await waitFor(() => expect(screen.queryByTestId('digitalExperienceVisitLoading')).toBeNull());
  return visits;
};

/** Makes the visits endpoint fail, while set. */
let visitsFail = false;
/** Makes the search of the visits fail, while set. */
let matchesFail = false;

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
  jest
    .mocked(useIndices)
    .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
  visitsFail = false;
  matchesFail = false;
  window.localStorage.clear();
  // The session, and the sessions list beside it.
  const fixtures = new Map<string, Fixture>();
  interface Options {
    params: {
      path: { sessionId: string };
      body: { startTimes: string[]; search: string; kinds: SessionActivityKind[] };
    };
  }
  mockFetch.mockImplementation(async (endpoint: string, options: Options) => {
    if (endpoint === DETAIL_ENDPOINT) {
      const fixture: Fixture = await mockDetail(endpoint, options);
      fixtures.set(options.params.path.sessionId, fixture);
      return toSkeleton(fixture);
    }
    if (endpoint === MATCHES_ENDPOINT) {
      if (matchesFail) {
        throw new Error('boom');
      }
      const fixture = fixtures.get(options.params.path.sessionId);
      const { search, kinds } = options.params.body;
      return fixture ? toMatches(fixture, search, kinds) : { startTimes: [] };
    }
    if (endpoint === VISITS_ENDPOINT) {
      if (visitsFail) {
        throw new Error('boom');
      }
      const fixture = fixtures.get(options.params.path.sessionId);
      return fixture ? toVisits(fixture, options.params.body.startTimes) : { visits: [] };
    }
    return mockList(endpoint, options);
  });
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

    describe('click markers', () => {
      const click = (offsetMs: number, label: string): SessionTimelineEvent => ({
        kind: 'click',
        name: 'browser.user_action.click',
        timestamp: new Date(
          Date.parse(withReplay(true).session.startTime) + offsetMs
        ).toISOString(),
        offsetMs,
        page: '/',
        detail: label,
        clickCount: null,
        stacktrace: null,
        traceId: null,
        spanId: null,
      });
      const lastMarkers = (): ReplayMarker[] =>
        mockReplayPlayer.mock.calls[mockReplayPlayer.mock.calls.length - 1][0].markers;

      beforeEach(() => mockReplayPlayer.mockClear());

      it('marks the clicks on the replay, labelled with what was clicked, next to the errors', async () => {
        mockDetail.mockResolvedValue({
          ...withReplay(true),
          clickMarkers: [click(2_000, 'button.add'), click(4_000, '#pay')],
        });
        renderPage();

        await screen.findByTestId('digitalExperienceSessionReplay');

        const clicks = lastMarkers().filter(({ kind }) => kind === 'click');
        expect(clicks.map(({ label }) => label)).toEqual(['button.add', '#pay']);
        expect(screen.queryByTestId('digitalExperienceSessionClickMarkersTruncated')).toBeNull();
      });

      it('says the replay marks only the first clicks when there are more', async () => {
        mockDetail.mockResolvedValue({
          ...withReplay(true),
          clickMarkers: [click(2_000, 'button.add')],
          clickMarkersTruncated: true,
        });
        renderPage();

        expect(
          await screen.findByTestId('digitalExperienceSessionClickMarkersTruncated')
        ).toHaveTextContent('more clicks than the replay can mark, so it marks only the first 1');
      });
    });

    describe('focus on the replay', () => {
      const scrollIntoView = jest.fn();
      beforeEach(() => {
        scrollIntoView.mockClear();
        window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
      });

      it('brings the replay into view and focuses it when the link asks for it', async () => {
        mockDetail.mockResolvedValue(withReplay(true));
        renderPage('&focus=replay');

        const section = await screen.findByTestId('digitalExperienceSessionReplaySection');

        await waitFor(() => expect(section).toHaveFocus());
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
      });

      it('leaves the page where it is without the focus', async () => {
        mockDetail.mockResolvedValue(withReplay(true));
        renderPage();

        const section = await screen.findByTestId('digitalExperienceSessionReplaySection');

        expect(scrollIntoView).not.toHaveBeenCalledWith({ block: 'start' });
        expect(section).not.toHaveFocus();
      });

      it('has nothing to focus when the session has no replay', async () => {
        mockDetail.mockResolvedValue(withReplay(false));
        renderPage('&focus=replay');

        await screen.findByTestId('digitalExperienceSessionSummary');

        expect(scrollIntoView).not.toHaveBeenCalledWith({ block: 'start' });
      });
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

    expect(mockGetRedirectUrl).toHaveBeenCalledWith({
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

  it('opens the Discover query of a session in the cluster it lives on alone, not in every cluster the space searches', async () => {
    jest.mocked(useIndices).mockReturnValue({
      indices: resolveIndices(['eu-west', 'us-east']),
      isLoading: false,
      isCrossProjectSearch: false,
    });
    const base = detail();
    mockDetail.mockResolvedValue({ ...base, session: { ...base.session, cluster: 'eu-west' } });
    renderPage();

    await screen.findByTestId('digitalExperienceSessionStarted');
    expect(mockGetRedirectUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          esql: expect.stringContaining('FROM eu-west:traces-*.otel-*, eu-west:logs-*.otel-*'),
        },
      })
    );
    expect(mockGetRedirectUrl).not.toHaveBeenCalledWith(
      expect.objectContaining({
        query: { esql: expect.stringContaining('us-east:') },
      })
    );
  });

  it('names the remote cluster a session lives on, and opens it in the Kibana of that cluster', async () => {
    const base = detail();
    mockDetail.mockResolvedValue({
      ...base,
      session: {
        ...base.session,
        cluster: 'eu-west',
        kibanaUrl: 'https://kibana.eu.example.com/',
      },
    });
    renderPage();

    expect(await screen.findByTestId('digitalExperienceSessionBadge-cluster')).toHaveTextContent(
      'eu-west'
    );
    await openAppMenuOverflow();
    expect(screen.getByTestId('digitalExperienceSessionOpenInRemoteKibana')).toHaveAttribute(
      'href',
      'https://kibana.eu.example.com/app/digital_experience/shop/sessions/abcdef123456?source=otel'
    );
  });

  it('shows the cluster of a remote session without a link when its Kibana is not known', async () => {
    const base = detail();
    mockDetail.mockResolvedValue({
      ...base,
      session: { ...base.session, cluster: 'eu-west', kibanaUrl: null },
    });
    renderPage();

    expect(await screen.findByTestId('digitalExperienceSessionBadge-cluster')).toBeInTheDocument();
    await openAppMenuOverflow();
    expect(
      screen.queryByTestId('digitalExperienceSessionOpenInRemoteKibana')
    ).not.toBeInTheDocument();
  });

  it("shows no cluster for a session of this cluster's own", async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    await screen.findByTestId('digitalExperienceSessionStarted');
    expect(screen.queryByTestId('digitalExperienceSessionBadge-cluster')).not.toBeInTheDocument();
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
    // With the error in its name, as its tooltip shows it, and out of the tab order.
    expect(marker).toHaveAttribute('tabindex', '-1');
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
    expect(markers[0]).toHaveAttribute('tabindex', '-1');
    expect(within(waterfall).getAllByTestId('digitalExperienceSessionWaterfallError')).toHaveLength(
      1
    );
  });

  it('lists frustration on its page, with the number of clicks of a rage click', async () => {
    mockDetail.mockResolvedValue(withFrustration());
    renderPage();

    const [home, cart] = await findVisits();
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

  it('gives the sessions of the list that have a replay a button that opens it with the player in focus', async () => {
    mockDetail.mockResolvedValue(detail());
    mockList.mockResolvedValue({
      sessions: [
        { ...listedSession('abcdef123456', 'jane@example.com'), hasReplay: true },
        { ...listedSession('first111', 'sam@example.com'), hasReplay: false },
      ],
      total: 2,
      page: 0,
      perPage: 25,
    });
    renderPage();

    const rail = await screen.findByTestId('digitalExperienceSessionsRail');
    await within(rail).findByTestId('digitalExperienceSessionsRailItem-first111');
    const buttons = within(rail).getAllByTestId('digitalExperienceSessionPlayReplay');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute('href')).toMatch(/\/sessions\/abcdef123456\?.*focus=replay/);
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

    await findVisits();
    const chip = screen.getByTestId('digitalExperienceActivityFilter-frustration');
    // The icon and the count are what shows; the name and the count are what it is called.
    expect(chip).toHaveAccessibleName('Frustration: 2');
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

    const visits = await findVisits();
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

    const [home, cart] = await findVisits();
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

    const [, cart] = await findVisits();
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

    const [, cart] = await findVisits();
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

    await findVisits();
    expect(screen.getByTestId('digitalExperienceActivityFilter-request')).toHaveTextContent('5');
    fireEvent.click(screen.getByTestId('digitalExperienceActivityFilter-request'));
    expect(screen.queryAllByTestId('digitalExperienceActivityRequest')).toHaveLength(0);
    expect(screen.getByTestId('digitalExperienceSessionEvent-click')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceActivityFilter-request'));
    const requestRows = () => screen.queryAllByTestId('digitalExperienceActivityRequest');
    const before = requestRows().length;
    fireEvent.click(screen.getByTestId('digitalExperienceActivitySearchToggle'));
    fireEvent.change(screen.getByTestId('digitalExperienceActivitySearch'), {
      target: { value: 'api/cart' },
    });
    // The pages' waterfalls aren't rebuilt for each key: the search waits for a pause in typing.
    expect(requestRows()).toHaveLength(before);
    expect(screen.getByTestId('digitalExperienceActivitySearch')).toHaveValue('api/cart');

    await waitFor(() => expect(requestRows()).toHaveLength(1));
    expect(screen.queryByTestId('digitalExperienceSessionEvent-click')).not.toBeInTheDocument();
    // The journey keeps the visits with a match, and so no page says it has none.
    expect(screen.getAllByTestId('digitalExperiencePageVisit')).toHaveLength(1);
    expect(screen.queryByTestId('digitalExperienceActivityEmpty')).not.toBeInTheDocument();
    // While the search is open the count sits in its field: the visits that match, of all.
    expect(screen.getByTestId('digitalExperienceExpandedCount')).toHaveTextContent('1 / 2');
  });

  it('shows the first rows of a busy page, and all of them on demand', async () => {
    const polls = Array.from({ length: 20 }, (_, index) =>
      request(`https://shop.example.com/img/${index}.png`, 31_000 + index * 100, 1, {
        initiatorType: 'img',
      })
    );
    mockDetail.mockResolvedValue(detail({ requests: polls }));
    renderPage();

    const [, cart] = await findVisits();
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

    const [home] = await findVisits();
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

    const [home, cart] = await findVisits();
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

  describe('the badges of a page lead to its issues', () => {
    const failedCall = (path: string, offsetMs: number, statusCode: number) =>
      request(`https://shop.example.com/api/${path}`, offsetMs, 1, {
        initiatorType: 'fetch',
        method: 'POST',
        failed: true,
        statusCode,
      });
    const rowOf = (page: HTMLElement, text: string) =>
      within(page)
        .getAllByTestId('digitalExperienceActivityRequest')
        .find((row) => row.textContent?.includes(text));
    const expectOnlyHighlighted = (page: HTMLElement, text: string) => {
      const highlighted = within(page)
        .getAllByTestId('digitalExperienceActivityRequest')
        .filter((row) => row.dataset.highlighted === 'true');
      expect(highlighted).toHaveLength(1);
      expect(highlighted[0]).toHaveTextContent(text);
      expect(within(highlighted[0]).getByRole('button', { expanded: true })).toBeInTheDocument();
    };

    it('shows each failed request in turn, with its details open, and wraps round', async () => {
      const scrollIntoView = jest.fn();
      window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
      mockDetail.mockResolvedValue(
        detail({
          requests: [
            request('https://shop.example.com/app.js', 31_000, 1),
            failedCall('pay', 33_000, 500),
            failedCall('retry', 36_000, 503),
          ],
        })
      );
      renderPage();

      const [, cart] = await findVisits();
      const badge = within(cart).getByTestId('digitalExperienceVisitFailed');
      expect(badge).toHaveTextContent('2 failed');
      expect(badge).toHaveAccessibleName('Show the next of 2 failed requests');
      expect(
        within(cart)
          .getAllByTestId('digitalExperienceActivityRequest')
          .filter((row) => row.dataset.highlighted === 'true')
      ).toHaveLength(0);

      fireEvent.click(badge);
      expectOnlyHighlighted(cart, '/api/pay');
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });

      fireEvent.click(badge);
      expectOnlyHighlighted(cart, '/api/retry');
      fireEvent.click(badge);
      expectOnlyHighlighted(cart, '/api/pay');
    });

    it('stops marking the row once the user opens another', async () => {
      mockDetail.mockResolvedValue(
        detail({
          requests: [
            request('https://shop.example.com/app.js', 31_000, 1),
            failedCall('pay', 33_000, 500),
          ],
        })
      );
      renderPage();

      const [, cart] = await findVisits();
      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitFailed'));
      expectOnlyHighlighted(cart, '/api/pay');

      fireEvent.click(within(rowOf(cart, 'app.js') as HTMLElement).getByRole('button'));
      expect(rowOf(cart, 'app.js')?.dataset.highlighted).toBeUndefined();
      expect(rowOf(cart, '/api/pay')?.dataset.highlighted).toBeUndefined();
    });

    it('opens a page that is closed, then shows the issue once its activity has loaded', async () => {
      mockDetail.mockResolvedValue(
        detail({
          requests: [
            request('https://shop.example.com/app.js', 31_000, 1),
            failedCall('pay', 33_000, 500),
          ],
        })
      );
      renderPage();

      const [, cart] = await findVisits();
      const toggle = within(cart).getByTestId('digitalExperienceVisitToggle');
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(within(cart).queryByTestId('digitalExperienceVisitActivity')).toBeNull();

      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitFailed'));
      await waitFor(() => expectOnlyHighlighted(cart, '/api/pay'));
      expect(toggle).toHaveAttribute('aria-expanded', 'true');

      // Closing the page and opening it again does not point at the issue again.
      fireEvent.click(toggle);
      fireEvent.click(toggle);
      await waitFor(() => expect(within(cart).getByTestId('digitalExperienceVisitActivity')));
      expect(rowOf(cart, '/api/pay')?.dataset.highlighted).toBeUndefined();
    });

    it('shows a frustration signal, and an error, from their badges', async () => {
      mockDetail.mockResolvedValue(withFrustration());
      renderPage();

      const [, cart] = await findVisits();
      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitFrustration'));
      const [rage, dead] = within(cart).getAllByTestId('digitalExperienceSessionEvent-frustration');
      expect(rage).toHaveAttribute('data-highlighted', 'true');
      expect(dead).not.toHaveAttribute('data-highlighted');
      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitFrustration'));
      expect(dead).toHaveAttribute('data-highlighted', 'true');

      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitErrors'));
      expect(within(cart).getByTestId('digitalExperienceSessionEvent-error')).toHaveAttribute(
        'data-highlighted',
        'true'
      );
    });

    it('clears the filters that hide the issue a badge leads to', async () => {
      mockDetail.mockResolvedValue(
        detail({
          requests: [
            request('https://shop.example.com/app.js', 31_000, 1),
            failedCall('pay', 33_000, 500),
          ],
        })
      );
      renderPage();

      const [, cart] = await findVisits();
      const requestFilter = screen.getByTestId('digitalExperienceActivityFilter-request');
      fireEvent.click(requestFilter);
      expect(screen.queryAllByTestId('digitalExperienceActivityRequest')).toHaveLength(0);

      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitFailed'));
      await waitFor(() => expectOnlyHighlighted(cart, '/api/pay'));
      expect(requestFilter).toHaveAttribute('aria-pressed', 'true');
    });

    it('leaves the filters the user sets after a click alone', async () => {
      mockDetail.mockResolvedValue(
        detail({
          requests: [
            request('https://shop.example.com/app.js', 31_000, 1),
            failedCall('pay', 33_000, 500),
          ],
        })
      );
      renderPage();

      const [, cart] = await findVisits();
      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitFailed'));
      expectOnlyHighlighted(cart, '/api/pay');

      // The issue was in view, so the badge has nothing to reveal: hiding requests is the user's.
      const requestFilter = screen.getByTestId('digitalExperienceActivityFilter-request');
      fireEvent.click(requestFilter);
      await waitFor(() =>
        expect(screen.queryAllByTestId('digitalExperienceActivityRequest')).toHaveLength(0)
      );
      expect(requestFilter).toHaveAttribute('aria-pressed', 'false');
    });

    it('clears the filters again for a click after the page was closed and opened', async () => {
      mockDetail.mockResolvedValue(
        detail({
          requests: [
            request('https://shop.example.com/app.js', 31_000, 1),
            failedCall('pay', 33_000, 500),
          ],
        })
      );
      renderPage();

      const [, cart] = await findVisits();
      const requestFilter = screen.getByTestId('digitalExperienceActivityFilter-request');
      fireEvent.click(requestFilter);
      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitFailed'));
      await waitFor(() => expectOnlyHighlighted(cart, '/api/pay'));
      expect(requestFilter).toHaveAttribute('aria-pressed', 'true');

      // Close the page, hide requests again, and click the badge of the closed page.
      const toggle = within(cart).getByTestId('digitalExperienceVisitToggle');
      fireEvent.click(toggle);
      fireEvent.click(requestFilter);
      expect(requestFilter).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitFailed'));

      await waitFor(() => expectOnlyHighlighted(cart, '/api/pay'));
      expect(requestFilter).toHaveAttribute('aria-pressed', 'true');
    });

    it('scrolls to the failed request of a run of repeated ones, not to the head of the run', async () => {
      const scrolled: Array<string | undefined> = [];
      window.HTMLElement.prototype.scrollIntoView = jest.fn(
        function scrollIntoView(this: HTMLElement) {
          scrolled.push(this.dataset.activityKey);
        }
      );
      mockDetail.mockResolvedValue(
        detail({
          requests: Array.from({ length: 6 }, (_, index) =>
            request('https://shop.example.com/api/poll', 31_000 + index * 200, 1, {
              initiatorType: 'fetch',
              method: 'GET',
              failed: index === 4,
              statusCode: index === 4 ? 500 : 200,
            })
          ),
        })
      );
      renderPage();

      const [, cart] = await findVisits();
      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitFailed'));

      // The rows scroll by their key, unlike the cards and the sessions list.
      const rows = scrolled.filter(Boolean);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatch(/:4$/);
      expectOnlyHighlighted(cart, '/api/poll');
    });

    it('shows a failed request past the first rows of a busy page', async () => {
      const images = Array.from({ length: 20 }, (_, index) =>
        request(`https://shop.example.com/img/${index}.png`, 31_000 + index * 100, 1, {
          initiatorType: 'img',
        })
      );
      mockDetail.mockResolvedValue(
        detail({ requests: [...images, failedCall('late', 40_000, 500)] })
      );
      renderPage();

      const [, cart] = await findVisits();
      expect(rowOf(cart, '/api/late')).toBeUndefined();
      fireEvent.click(within(cart).getByTestId('digitalExperienceVisitFailed'));
      expectOnlyHighlighted(cart, '/api/late');
    });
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

    const [home] = await findVisits();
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
    let resolveNext: (value: Fixture) => void = () => {};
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

  it('says on a page when its requests are cut short', async () => {
    mockDetail.mockResolvedValue(detail({ requestsTruncated: true }));
    renderPage();

    const visits = await findVisits();
    expect(within(visits[0]).getByTestId('digitalExperienceVisitTruncated')).toBeInTheDocument();
  });

  it('says when the page views are cut short, and how many are shown', async () => {
    mockDetail.mockResolvedValue(detail({ timelineTruncated: true }));
    renderPage();

    expect(
      await screen.findByTestId('digitalExperienceSessionTimelineTruncated')
    ).toHaveTextContent('showing the first 2 of 2');
  });

  describe('a session of many page visits', () => {
    const VISITS = 25;
    /** A visit in three, from the first, has an error. */
    const longSession = (count = VISITS): Fixture => {
      const base = detail();
      const pageVisits = Array.from({ length: count }, (_, index) => ({
        ...base.pageVisits[0],
        page: `/p${index}`,
        url: `https://shop.example.com/p${index}`,
        startTime: at(index * 1_000),
        endTime: at(index * 1_000 + 1_000),
        durationMs: 1_000,
        clickCount: 0,
        errorCount: index % 3 === 0 ? 1 : 0,
        load: null,
      }));
      return {
        ...base,
        session: { ...base.session, pageViewCount: count },
        pageVisits,
        timeline: pageVisits.flatMap((visit, index) => [
          event('page_view', index * 1_000, 'navigation', visit.url),
          ...(visit.errorCount > 0
            ? [event('error', index * 1_000 + 500, 'TypeError', 'boom')]
            : []),
        ]),
        requests: [],
      };
    };
    const visitsCalls = () =>
      mockFetch.mock.calls.filter(([endpoint]) => endpoint === VISITS_ENDPOINT);
    const expandedCount = () => screen.getByTestId('digitalExperienceExpandedCount');
    const activities = () => screen.queryAllByTestId('digitalExperienceVisitActivity');
    /** The journey as it is after Collapse all: a medium one starts with its issue visits open. */
    const renderClosed = async () => {
      renderPage();
      await screen.findByTestId('digitalExperienceJourneyToolbar');
      fireEvent.click(screen.getByTestId('digitalExperienceCollapseAllVisits'));
    };

    beforeEach(() => {
      window.HTMLElement.prototype.scrollIntoView = jest.fn();
      window.scrollTo = jest.fn();
      mockDetail.mockResolvedValue(longSession());
    });

    it('starts a medium journey with only its visits with issues open', async () => {
      renderPage();

      // Every third visit, from the first, has an error: nine of the twenty-five.
      await screen.findByTestId('digitalExperienceJourneyToolbar');
      expect(expandedCount()).toHaveTextContent('9 of 25 expanded');
      await waitFor(() => expect(activities()).toHaveLength(9));
      const toggles = screen.getAllByTestId('digitalExperienceVisitToggle');
      expect(toggles[0]).toHaveAttribute('aria-expanded', 'true');
      expect(toggles[1]).toHaveAttribute('aria-expanded', 'false');
      expect(toggles[3]).toHaveAttribute('aria-expanded', 'true');
    });

    it('opens no more than the first few visits with issues of a medium journey', async () => {
      const everyVisitFails = longSession();
      everyVisitFails.pageVisits = everyVisitFails.pageVisits.map((visit) => ({
        ...visit,
        errorCount: 1,
      }));
      mockDetail.mockResolvedValue(everyVisitFails);
      renderPage();

      await screen.findByTestId('digitalExperienceJourneyToolbar');
      expect(expandedCount()).toHaveTextContent(`${AUTO_OPEN_ISSUE_VISITS} of 25 expanded`);
    });

    it('starts a long journey with every visit closed', async () => {
      mockDetail.mockResolvedValue(longSession(AUTO_OPEN_ISSUES_UP_TO_VISITS + 10));
      renderPage();

      await screen.findByTestId('digitalExperienceJourneyToolbar');
      expect(expandedCount()).toHaveTextContent(
        `0 of ${AUTO_OPEN_ISSUES_UP_TO_VISITS + 10} expanded`
      );
      expect(activities()).toHaveLength(0);
    });

    it('loads what a visit did when it is opened', async () => {
      await renderClosed();

      expect(expandedCount()).toHaveTextContent('0 of 25 expanded');
      expect(screen.getAllByTestId('digitalExperiencePageVisit')).toHaveLength(VISITS);
      expect(activities()).toHaveLength(0);
      // The visits with issues that it started with are asked for in one request; the visit
      // opened now is the next.
      await waitFor(() => expect(visitsCalls()).toHaveLength(1));
      const before = visitsCalls().length;

      fireEvent.click(screen.getAllByTestId('digitalExperienceVisitToggle')[1]);

      await waitFor(() => expect(activities()).toHaveLength(1));
      expect(expandedCount()).toHaveTextContent('1 of 25 expanded');
      expect(visitsCalls()).toHaveLength(before + 1);
      expect(visitsCalls()[before][1].params.body.startTimes).toEqual([at(1_000)]);
      expect(screen.getAllByTestId('digitalExperienceVisitToggle')[1]).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    });

    it('loads the visits opened together in one request, and each only once', async () => {
      renderPage();
      await screen.findByTestId('digitalExperienceJourneyToolbar');
      // The visits with issues it started with are asked for first, in one request.
      await waitFor(() => expect(visitsCalls()).toHaveLength(1));
      const startedWith = visitsCalls()[0][1].params.body.startTimes.length;
      expect(startedWith).toBe(9);

      fireEvent.click(screen.getByTestId('digitalExperienceExpandAllVisits'));
      await waitFor(() => expect(activities()).toHaveLength(VISITS));

      expect(expandedCount()).toHaveTextContent('25 of 25 expanded');
      // The others, and none twice: the nine it already has are not asked for again.
      expect(visitsCalls()).toHaveLength(2);
      expect(visitsCalls()[1][1].params.body.startTimes).toHaveLength(VISITS - startedWith);

      // Closing and opening them again loads nothing more.
      fireEvent.click(screen.getByTestId('digitalExperienceCollapseAllVisits'));
      expect(expandedCount()).toHaveTextContent('0 of 25 expanded');
      expect(activities()).toHaveLength(0);
      fireEvent.click(screen.getByTestId('digitalExperienceExpandAllVisits'));
      await waitFor(() => expect(activities()).toHaveLength(VISITS));
      expect(visitsCalls()).toHaveLength(2);
    });

    it('expands every visit of a journey so long that it draws only those near the screen', async () => {
      const total = VIRTUALIZE_ABOVE_VISITS + 10;
      mockDetail.mockResolvedValue(longSession(total));
      renderPage();
      await screen.findByTestId('digitalExperienceJourneyToolbar');
      // Only what is near the screen is in the page.
      expect(cards().length).toBeGreaterThan(0);
      expect(cards().length).toBeLessThan(total);

      fireEvent.click(screen.getByTestId('digitalExperienceExpandAllVisits'));

      expect(expandedCount()).toHaveTextContent(`${total} of ${total} expanded`);
      // The cards drawn load what they hold, and the others when they are drawn.
      await waitFor(() => expect(activities().length).toBeGreaterThan(0));
      expect(activities().length).toBeLessThan(total);
    });

    it('brings a far visit of a windowed journey into range when the timeline is clicked on it', async () => {
      const total = VIRTUALIZE_ABOVE_VISITS + 10;
      mockDetail.mockResolvedValue(longSession(total));
      renderPage();
      const bar = await sizedBar();

      // Past the middle of the minute the session lasts, which no card drawn at the top is. Where
      // the page scrolls to is the browser's to lay out: here it is asked to, and the visit opens.
      fireEvent.click(bar, { clientX: 900 });

      expect(expandedCount()).toHaveTextContent(`1 of ${total} expanded`);
      expect(window.scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ top: expect.any(Number) })
      );
    });

    it('opens only the visits with issues', async () => {
      renderPage();
      await screen.findByTestId('digitalExperienceJourneyToolbar');

      fireEvent.click(screen.getByTestId('digitalExperienceExpandIssueVisits'));

      // Every third visit, from the first.
      await waitFor(() => expect(activities()).toHaveLength(9));
      expect(expandedCount()).toHaveTextContent('9 of 25 expanded');
    });

    it('steps through the visits with issues, opening each and scrolling to it', async () => {
      await renderClosed();
      const scrollIntoView = jest.mocked(window.HTMLElement.prototype.scrollIntoView);
      expect(screen.getByTestId('digitalExperienceIssuePosition')).toHaveTextContent('– / 9');

      fireEvent.click(screen.getByTestId('digitalExperienceNextIssue'));
      expect(screen.getByTestId('digitalExperienceIssuePosition')).toHaveTextContent('1 / 9');
      fireEvent.click(screen.getByTestId('digitalExperienceNextIssue'));
      expect(screen.getByTestId('digitalExperienceIssuePosition')).toHaveTextContent('2 / 9');
      // The second issue is the fourth visit.
      expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'start' });
      await waitFor(() => expect(activities()).toHaveLength(2));
      expect(screen.getAllByTestId('digitalExperienceVisitToggle')[3]).toHaveAttribute(
        'aria-expanded',
        'true'
      );

      // Back past the first goes round to the last.
      fireEvent.click(screen.getByTestId('digitalExperiencePreviousIssue'));
      fireEvent.click(screen.getByTestId('digitalExperiencePreviousIssue'));
      expect(screen.getByTestId('digitalExperienceIssuePosition')).toHaveTextContent('9 / 9');
    });

    it('opens the visit of a waterfall segment, and scrolls to it', async () => {
      await renderClosed();
      const waterfall = await screen.findByTestId('digitalExperienceSessionWaterfall');
      const scrollIntoView = jest.mocked(window.HTMLElement.prototype.scrollIntoView);

      fireEvent.click(
        within(waterfall).getAllByTestId('digitalExperienceSessionWaterfallSegment')[4]
      );

      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
      await waitFor(() => expect(activities()).toHaveLength(1));
      expect(screen.getAllByTestId('digitalExperienceVisitToggle')[4]).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    });

    /** The timeline bar, 1000 px wide, which a jsdom element has no layout to say. */
    const sizedBar = async () => {
      const bar = await screen.findByTestId('digitalExperienceSessionWaterfallBar');
      jest
        .spyOn(bar, 'getBoundingClientRect')
        .mockReturnValue({ left: 0, width: 1_000 } as DOMRect);
      return bar;
    };

    it('goes to the visit under a click on the timeline bar, wherever on it', async () => {
      await renderClosed();
      const bar = await sizedBar();
      const scrollIntoView = jest.mocked(window.HTMLElement.prototype.scrollIntoView);

      // A fifth of the minute the session lasts is 12 s, when the thirteenth visit began.
      fireEvent.click(bar, { clientX: 200 });

      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
      await waitFor(() => expect(activities()).toHaveLength(1));
      expect(screen.getAllByTestId('digitalExperienceVisitToggle')[12]).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    });

    it('is one stop in the tab order, and the arrow keys move between the visits', async () => {
      await renderClosed();
      const waterfall = await screen.findByTestId('digitalExperienceSessionWaterfall');
      const segments = () =>
        within(waterfall).getAllByTestId('digitalExperienceSessionWaterfallSegment');
      const tabbable = () => segments().filter((segment) => segment.tabIndex === 0);
      const markers = within(waterfall).getAllByTestId('digitalExperienceSessionWaterfallError');

      // One stop of the 25 segments, and none of the markers.
      expect(tabbable()).toEqual([segments()[0]]);
      markers.forEach((marker) => expect(marker).toHaveAttribute('tabindex', '-1'));

      act(() => segments()[0].focus());
      fireEvent.keyDown(segments()[0], { key: 'ArrowRight' });
      expect(segments()[1]).toHaveFocus();
      // The stop goes with the focus.
      expect(tabbable()).toEqual([segments()[1]]);
      fireEvent.keyDown(segments()[1], { key: 'ArrowLeft' });
      expect(segments()[0]).toHaveFocus();
      fireEvent.keyDown(segments()[0], { key: 'End' });
      expect(segments()[24]).toHaveFocus();
      // Not past either end.
      fireEvent.keyDown(segments()[24], { key: 'ArrowRight' });
      expect(segments()[24]).toHaveFocus();
      fireEvent.keyDown(segments()[24], { key: 'Home' });
      expect(segments()[0]).toHaveFocus();
    });

    it('goes to the visit of an error marker by where the marker is, not where the pointer is', async () => {
      await renderClosed();
      const waterfall = await screen.findByTestId('digitalExperienceSessionWaterfall');

      // The fourth error is in the tenth visit; the pointer of a click event is at the start of the bar.
      fireEvent.click(
        within(waterfall).getAllByTestId('digitalExperienceSessionWaterfallError')[3]
      );

      await waitFor(() => expect(activities()).toHaveLength(1));
      expect(screen.getAllByTestId('digitalExperienceVisitToggle')[9]).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    });

    it('says which visit a click would go to, as the pointer moves over the bar', async () => {
      renderPage();
      const bar = await sizedBar();

      fireEvent.mouseMove(bar, { clientX: 500 });

      // Half way is 0:30, past the last visit, which stays the one the click goes to.
      const tooltip = await screen.findByTestId('digitalExperienceWaterfallVisitTooltip');
      expect(tooltip).toHaveTextContent('/p24');
      expect(tooltip).toHaveTextContent('Visit 25 of 25 · 0:30 into the session');
      fireEvent.mouseLeave(bar);
      await waitFor(() =>
        expect(
          screen.queryByTestId('digitalExperienceWaterfallVisitTooltip')
        ).not.toBeInTheDocument()
      );
    });

    it('draws the timeline without times when the summary has no valid start', async () => {
      const base = detail();
      mockDetail.mockResolvedValue({ ...base, session: { ...base.session, startTime: '' } });
      renderPage();

      expect(await screen.findByTestId('digitalExperienceSessionWaterfall')).toBeInTheDocument();
      expect(screen.queryByTestId('digitalExperienceTimelineStart')).not.toBeInTheDocument();
      expect(screen.queryByTestId('digitalExperienceTimelineEnd')).not.toBeInTheDocument();
    });

    it('shows when the session started and ended, beside the timeline, with the day under each', async () => {
      renderPage();
      await screen.findByTestId('digitalExperienceSessionWaterfall');

      // The session starts at the fixture's START and lasts the minute that its summary says.
      const start = screen.getByTestId('digitalExperienceTimelineStart');
      const end = screen.getByTestId('digitalExperienceTimelineEnd');
      expect(start).toHaveTextContent('Oct 20');
      expect(end).toHaveTextContent('Oct 20');
      expect(start.textContent).not.toEqual(end.textContent);
      // Beside the bar, not under it.
      const waterfall = screen.getByTestId('digitalExperienceSessionWaterfall');
      expect(waterfall).toContainElement(start);
      expect(
        start.compareDocumentPosition(screen.getByTestId('digitalExperienceSessionWaterfallBar'))
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(
        end.compareDocumentPosition(screen.getByTestId('digitalExperienceSessionWaterfallBar'))
      ).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    });

    it('shows what the visit under the pointer did, and not for a marker, which has its own tooltip', async () => {
      renderPage();
      const bar = await sizedBar();

      fireEvent.mouseMove(bar, { clientX: 100 });

      // A tenth of the minute is 6 s, the seventh visit, which the first third have an error in.
      const tooltip = await screen.findByTestId('digitalExperienceWaterfallVisitTooltip');
      expect(tooltip).toHaveTextContent('/p6');
      expect(tooltip).toHaveTextContent('Visit 7 of 25');
      expect(tooltip).toHaveTextContent('Clicks');
      expect(tooltip).toHaveTextContent('Errors');
      expect(tooltip).toHaveTextContent('Click to go to this visit');
      expect(screen.getAllByTestId('digitalExperienceSessionWaterfallSegment').length).toBe(25);

      fireEvent.mouseLeave(bar);
      await waitFor(() =>
        expect(
          screen.queryByTestId('digitalExperienceWaterfallVisitTooltip')
        ).not.toBeInTheDocument()
      );
    });

    it('lets a click through the line that follows the pointer, to the bar under it', async () => {
      renderPage();
      const bar = await sizedBar();

      fireEvent.mouseMove(bar, { clientX: 200 });

      // The line is drawn in the bar, under the pointer: it must not be what a click lands on.
      const guide = await screen.findByTestId('digitalExperienceWaterfallGuide');
      expect(window.getComputedStyle(guide).pointerEvents).toBe('none');
    });

    it('keeps the timeline in a sticky block, and its legend out of it', async () => {
      renderPage();
      await screen.findByTestId('digitalExperienceJourneyToolbar');

      const sticky = screen.getByTestId('digitalExperienceStickyTimeline');
      expect(sticky).toContainElement(screen.getByTestId('digitalExperienceSessionWaterfall'));
      expect(sticky).not.toContainElement(screen.getByTestId('digitalExperienceTimelineLegend'));
      expect(window.getComputedStyle(sticky).position).toBe('sticky');
    });

    /** Searches the whole session for the text, as typed into the toolbar. */
    const search = async (text: string) => {
      await screen.findByTestId('digitalExperienceJourneyToolbar');
      fireEvent.click(screen.getByTestId('digitalExperienceActivitySearchToggle'));
      fireEvent.change(screen.getByTestId('digitalExperienceActivitySearch'), {
        target: { value: text },
      });
    };
    const cards = () => screen.queryAllByTestId('digitalExperiencePageVisit');

    it('narrows the journey to the visits with a match, though none is open', async () => {
      await renderClosed();

      // Every third visit, from the first, has the error.
      await search('boom');

      await waitFor(() => expect(cards()).toHaveLength(9));
      expect(expandedCount()).toHaveTextContent('9 / 25');
      expect(activities()).toHaveLength(0);
      expect(
        mockFetch.mock.calls.filter(([endpoint]) => endpoint === MATCHES_ENDPOINT)
      ).toHaveLength(1);
      expect(mockFetch).toHaveBeenCalledWith(
        MATCHES_ENDPOINT,
        expect.objectContaining({
          params: expect.objectContaining({
            body: {
              search: 'boom',
              kinds: ['request', 'click', 'error', 'frustration', 'web_vital'],
            },
          }),
        })
      );

      // The visits show again once the search is cleared.
      fireEvent.change(screen.getByTestId('digitalExperienceActivitySearch'), {
        target: { value: '' },
      });
      await waitFor(() => expect(cards()).toHaveLength(VISITS));
    });

    it('says when no visit matches', async () => {
      renderPage();

      await search('no such thing');

      expect(await screen.findByTestId('digitalExperienceNoVisitMatches')).toBeInTheDocument();
      expect(cards()).toHaveLength(0);
    });

    it('opens only the visits shown with expand all, and dims the others on the timeline', async () => {
      renderPage();
      await search('boom');
      await waitFor(() => expect(cards()).toHaveLength(9));

      fireEvent.click(screen.getByTestId('digitalExperienceExpandAllVisits'));

      await waitFor(() => expect(activities()).toHaveLength(9));
      expect(expandedCount()).toHaveTextContent('9 / 25');
      const segments = screen.getAllByTestId('digitalExperienceSessionWaterfallSegment');
      expect(segments[0]).not.toHaveStyle({ opacity: '0.2' });
      expect(segments[1]).toHaveStyle({ opacity: '0.2' });
    });

    it('goes to the nearest visit shown when the timeline is clicked on one the search left out', async () => {
      await renderClosed();
      await search('boom');
      await waitFor(() => expect(cards()).toHaveLength(9));
      const bar = await sizedBar();

      // 13% of the minute is 7.8 s, in the eighth visit, which has no match: the seventh does.
      fireEvent.click(bar, { clientX: 130 });

      await waitFor(() => expect(activities()).toHaveLength(1));
      expect(screen.getAllByTestId('digitalExperienceVisitToggle')[2]).toHaveAttribute(
        'aria-expanded',
        'true'
      );
      // The third card shown is the visit of the seventh page view, which is numbered 7.
      expect(cards()[2]).toHaveTextContent('/p6');
    });

    it('says the search failed, and searches again on request', async () => {
      matchesFail = true;
      renderPage();
      await search('boom');

      expect(await screen.findByTestId('digitalExperienceSearchError')).toBeInTheDocument();
      // The visits stay as they were while the search fails.
      expect(cards()).toHaveLength(VISITS);

      matchesFail = false;
      fireEvent.click(screen.getByTestId('digitalExperienceSearchRetry'));

      await waitFor(() => expect(cards()).toHaveLength(9));
      expect(screen.queryByTestId('digitalExperienceSearchError')).not.toBeInTheDocument();
    });

    it('jumps to the top and to the end of the page', async () => {
      renderPage();
      await screen.findByTestId('digitalExperienceJourneyToolbar');

      fireEvent.click(screen.getByTestId('digitalExperienceJumpToEnd'));
      expect(window.scrollTo).toHaveBeenLastCalledWith(
        expect.objectContaining({ behavior: 'smooth' })
      );
      fireEvent.click(screen.getByTestId('digitalExperienceJumpToTop'));
      expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'smooth' });
    });

    it('says a visit could not be loaded, and loads it again on request', async () => {
      visitsFail = true;
      await renderClosed();

      fireEvent.click(screen.getAllByTestId('digitalExperienceVisitToggle')[0]);
      expect(await screen.findByTestId('digitalExperienceVisitError')).toBeInTheDocument();

      visitsFail = false;
      fireEvent.click(screen.getByTestId('digitalExperienceVisitRetry'));

      await waitFor(() => expect(activities()).toHaveLength(1));
      expect(screen.queryByTestId('digitalExperienceVisitError')).not.toBeInTheDocument();
    });
  });

  it('starts a short session with its visits open', async () => {
    mockDetail.mockResolvedValue(detail());
    renderPage();

    await findVisits();
    expect(screen.getByTestId('digitalExperienceExpandedCount')).toHaveTextContent(
      '2 of 2 expanded'
    );
    expect(screen.getAllByTestId('digitalExperienceVisitActivity')).toHaveLength(2);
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

describe('remoteSessionHref', () => {
  const remote = (kibanaUrl: string | null) => ({
    ...detail().session,
    cluster: 'eu-west',
    kibanaUrl,
  });
  const SESSION_PAGE = 'app/digital_experience/shop/sessions/abcdef123456?source=otel';

  it('opens the session at the Kibana of its cluster, whatever slashes close the address', () => {
    expect(remoteSessionHref(remote('https://kibana.eu.example.com'))).toBe(
      `https://kibana.eu.example.com/${SESSION_PAGE}`
    );
    expect(remoteSessionHref(remote('https://kibana.eu.example.com///'))).toBe(
      `https://kibana.eu.example.com/${SESSION_PAGE}`
    );
  });

  it('keeps the base path of a Kibana served under one', () => {
    expect(remoteSessionHref(remote('https://example.com/kibana/'))).toBe(
      `https://example.com/kibana/${SESSION_PAGE}`
    );
  });

  it('has no link for a session of this cluster, or one whose Kibana is not a web address', () => {
    expect(remoteSessionHref(undefined)).toBeUndefined();
    expect(remoteSessionHref({ ...detail().session, kibanaUrl: 'https://a.example.com' })).toBe(
      undefined
    );
    expect(remoteSessionHref(remote(null))).toBeUndefined();
    expect(remoteSessionHref(remote('not a url'))).toBeUndefined();
    expect(remoteSessionHref(remote('ftp://kibana.eu.example.com'))).toBeUndefined();
  });

  it('is not slow on an address with many slashes', () => {
    const started = Date.now();
    remoteSessionHref(remote(`https://example.com/${'/'.repeat(50_000)}x`));
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

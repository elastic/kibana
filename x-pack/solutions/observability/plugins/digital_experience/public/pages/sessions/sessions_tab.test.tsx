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
import type { MemoryHistory } from 'history';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { RouterProvider } from '@kbn/typed-react-router-config';
import { emptyFrustration } from '../../../common/frustration';
import { encodeSessionFacets } from '../../../common/session_facets';
import {
  emptyWebVitals,
  type SessionListResponse,
  type SessionsStatus,
  type SessionSummary,
} from '../../../common/sessions';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { useDigitalExperienceRouter } from '../../hooks/use_digital_experience_router';
import { digitalExperienceLinkRouter as digitalExperienceRouter } from '../../route_definitions';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import { SessionsStatusProvider } from '../../application/sessions_status_provider';
import { STATUS_REFRESH_MS } from './hooks/use_sessions_status';
import { SessionsTab } from './sessions_tab';
import { RUN_FOLLOW_UP_MS } from './hooks/use_check_for_sessions';
import {
  EMPTY_LIST_CHECK_BUDGET_MS,
  EMPTY_LIST_CHECK_STEPS_MS,
} from './hooks/use_empty_list_check';

jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_time_range');
jest.mock('../../hooks/use_digital_experience_router');
jest.mock('../../components/time_range_picker', () => ({
  TimeRangePicker: ({ onRefresh }: { onRefresh: () => void }) =>
    jest.requireActual('react').createElement('button', {
      'data-test-subj': 'mockRefresh',
      onClick: onRefresh,
    }),
}));

const mockFetch = jest.fn();
jest.mock('@kbn/server-route-repository-client', () => ({
  createRepositoryClient: jest.fn(() => ({ fetch: (...args: unknown[]) => mockFetch(...args) })),
}));

const STATUS_ENDPOINT = 'GET /internal/digital_experience/sessions/status';
const ENABLE_ENDPOINT = 'POST /internal/digital_experience/sessions/enable';
const RUN_ENDPOINT = 'POST /internal/digital_experience/sessions/run';
const LIST_ENDPOINT = 'GET /internal/digital_experience/applications/{serviceName}/sessions';
const HISTOGRAM_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions_histogram';
const CLUSTERS_ENDPOINT = 'GET /internal/digital_experience/settings/clusters';
const SETTINGS_ENDPOINT = 'GET /internal/digital_experience/settings';

const status = (overrides: Partial<SessionsStatus> = {}): SessionsStatus => ({
  installed: true,
  disabled: false,
  health: 'healthy',
  installedVersion: 1,
  currentVersion: 1,
  rebuilding: false,
  apiKeyInvalid: false,
  lagSeconds: 30,
  summarizedUntil: '2026-10-20T10:05:00.000Z',
  lastRunAt: '2026-10-20T10:06:00.000Z',
  lastSuccessAt: '2026-10-20T10:06:00.000Z',
  lastWriteAt: null,
  lastError: null,
  enabledBy: 'elastic',
  retentionDays: 30,
  retentionError: null,
  canEnable: false,
  autoEnable: false,
  canManage: true,
  setUpBlocker: null,
  ...overrides,
});

const notSetUp = (): SessionsStatus =>
  status({
    installed: false,
    health: 'missing',
    installedVersion: null,
    lagSeconds: null,
    summarizedUntil: null,
    lastRunAt: null,
    lastSuccessAt: null,
    lastWriteAt: null,
    enabledBy: null,
  });

const session = (overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  sessionId: 'session-1',
  serviceName: 'shop',
  startTime: '2026-10-20T10:00:00.000Z',
  endTime: '2026-10-20T10:03:20.000Z',
  durationMs: 200_000,
  eventCount: 40,
  pageViewCount: 3,
  pageLoadCount: 1,
  clickCount: 7,
  jsErrorCount: 2,
  httpRequestCount: 12,
  failedRequestCount: 1,
  frustration: emptyFrustration(),
  bounced: false,
  hasReplay: null,
  cluster: null,
  kibanaUrl: null,
  entryPage: '/',
  exitPage: '/cart',
  journey: ['/', '/products', '/cart'],
  jsErrorPages: [],
  failedRequestPages: [],
  frustrationPages: [],
  environment: 'production',
  release: null,
  user: 'jane@example.com',
  userAgent: { browser: 'Chrome', browserVersion: '130', os: 'macOS', device: null },
  geo: { countryIso: 'NL', region: null, city: 'Amsterdam' },
  webVitals: emptyWebVitals(),
  experience: 'good',
  ...overrides,
});

const listResponse = (overrides: Partial<SessionListResponse> = {}): SessionListResponse => ({
  sessions: [session()],
  environments: ['production', 'staging'],
  total: 1,
  page: 0,
  perPage: 25,
  facets: {
    browsers: [{ key: 'Chrome', count: 8 }],
    os: [{ key: 'macOS', count: 5 }],
    devices: [{ key: 'Desktop', count: 6 }],
    countries: [{ key: 'NL', count: 3 }],
    appVersions: [{ key: '2.1.0', count: 4 }],
    entryPages: [{ key: '/', count: 9 }],
  },
  kpis: {
    totalSessions: 10,
    sessionsWithJsErrors: 4,
    sessionsWithFailedRequests: 2,
    sessionsWithFrustration: 3,
    previous: null,
  },
  apdexThreshold: { thresholdMs: 2500, isDefault: false },
  ...overrides,
});

const respondWith = ({
  sessionsStatus = status(),
  list = listResponse(),
  clusters = [],
  clustersPending = false,
  histogram,
}: {
  sessionsStatus?: SessionsStatus;
  list?: SessionListResponse | Error;
  /** The remote clusters the views search, with whether each is up and has session summaries. */
  clusters?: Array<{ name: string; isConnected: boolean; hasSessionSummaries: boolean | null }>;
  /** The remote clusters' status never answers. */
  clustersPending?: boolean;
  /** A failing chart; it reads as empty otherwise. */
  histogram?: Error;
} = {}) =>
  mockFetch.mockImplementation(async (endpoint: string) => {
    if (endpoint === STATUS_ENDPOINT) {
      return sessionsStatus;
    }
    if (endpoint === SETTINGS_ENDPOINT) {
      return {
        settings: {
          useAllRemoteClusters: false,
          selectedRemoteClusters: clusters.map(({ name }) => name),
        },
        remoteClusters: clusters.map(({ name }) => ({ name, isConnected: true })),
        isCrossProjectSearch: false,
      };
    }
    if (endpoint === CLUSTERS_ENDPOINT) {
      return clustersPending ? new Promise(() => {}) : { clusters };
    }
    if (endpoint === ENABLE_ENDPOINT) {
      return status();
    }
    if (endpoint === HISTOGRAM_ENDPOINT && histogram) {
      throw histogram;
    }
    if (endpoint === RUN_ENDPOINT) {
      return { started: true };
    }
    if (list instanceof Error) {
      throw list;
    }
    return list;
  });

/** As Kibana's HTTP client fails: the status text as the message, the route's in the body. */
const forbidden = (message: string) =>
  Object.assign(new Error('Forbidden'), { body: { statusCode: 403, message } });

const fetchesOf = (endpoint: string) =>
  mockFetch.mock.calls.filter(([calledEndpoint]) => calledEndpoint === endpoint);

const listRequests = () => fetchesOf(LIST_ENDPOINT).map(([, options]) => options);

const TIME_QUERY = 'rangeFrom=now-15m&rangeTo=now';

const renderTab = ({
  search = '',
  onOpenSettings,
}: { search?: string; onOpenSettings?: () => void } = {}): MemoryHistory => {
  jest.mocked(useKibanaServices).mockReturnValue({
    application: {
      capabilities: { digital_experience: { show: true } },
      getUrlForApp: (appId: string, { path }: { path: string }) => `/app/${appId}${path}`,
    },
    http: {},
    notifications: { toasts: { addWarning: jest.fn() } },
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
  const history = createMemoryHistory({
    initialEntries: [`/shop/sessions?${TIME_QUERY}&source=otel${search}`],
  });
  render(
    <RouterProvider
      history={history}
      router={digitalExperienceRouter as unknown as ComponentProps<typeof RouterProvider>['router']}
    >
      <SessionsStatusProvider>
        <SessionsTab serviceName="shop" source="otel" onOpenSettings={onOpenSettings} />
      </SessionsStatusProvider>
    </RouterProvider>,
    {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>{children}</EuiProvider>
        </I18nProvider>
      ),
    }
  );
  return history;
};

const searchParams = (history: MemoryHistory) =>
  Object.fromEntries(new URLSearchParams(history.location.search));

const mockTimeRange = (rangeFrom: string, rangeTo = 'now') =>
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom, rangeTo },
    isTimeRangeInUrl: true,
    setTimeRange: jest.fn(),
  });

const STATUS_CALLOUTS = [
  'digitalExperienceSessionsApiKeyInvalid',
  'digitalExperienceSessionsDegraded',
  'digitalExperienceSessionsLagging',
  'digitalExperienceSessionsEnableError',
];

beforeEach(() => {
  jest.clearAllMocks();
  // The hidden columns are kept in local storage.
  window.localStorage.clear();
  window.sessionStorage.clear();
  mockTimeRange('now-15m');
  jest.mocked(useDigitalExperienceRouter).mockReturnValue(digitalExperienceRouter);
});

describe('SessionsTab', () => {
  describe('when sessions are not set up', () => {
    it('sets sessions up by itself for a user who can, once, then lists the sessions', async () => {
      respondWith({
        sessionsStatus: { ...notSetUp(), canEnable: true, autoEnable: true },
      });
      renderTab();

      expect(
        await screen.findByTestId('digitalExperienceSessionRow-session-1')
      ).toBeInTheDocument();
      expect(fetchesOf(ENABLE_ENDPOINT)).toEqual([[ENABLE_ENDPOINT, {}]]);
      expect(screen.queryByTestId('digitalExperienceSessionsNotEnabled')).not.toBeInTheDocument();
    });

    it('lists the sessions of a remote cluster that builds them, with this cluster building none', async () => {
      respondWith({
        sessionsStatus: notSetUp(),
        clusters: [
          { name: 'eu-west', isConnected: true, hasSessionSummaries: true },
          { name: 'us-east', isConnected: false, hasSessionSummaries: false },
        ],
      });
      renderTab();

      expect(
        await screen.findByTestId('digitalExperienceSessionRow-session-1')
      ).toBeInTheDocument();
      const callout = screen.getByTestId('digitalExperienceSessionsRemoteOnly');
      expect(callout).toHaveTextContent('eu-west');
      expect(callout).not.toHaveTextContent('us-east');
      expect(screen.queryByTestId('digitalExperienceSessionsNotEnabled')).not.toBeInTheDocument();
      expect(fetchesOf(ENABLE_ENDPOINT)).toEqual([]);
    });

    it('offers turning sessions on here next to the remote ones, to a user who can', async () => {
      respondWith({
        sessionsStatus: { ...notSetUp(), canEnable: true, autoEnable: false },
        clusters: [{ name: 'eu-west', isConnected: true, hasSessionSummaries: true }],
      });
      renderTab();

      fireEvent.click(await screen.findByTestId('digitalExperienceSessionsRemoteOnlyEnable'));

      await waitFor(() => expect(fetchesOf(ENABLE_ENDPOINT)).toHaveLength(1));
    });

    it('waits for the remote clusters, not showing the set up prompt in the meantime', async () => {
      respondWith({
        sessionsStatus: notSetUp(),
        clusters: [{ name: 'eu-west', isConnected: true, hasSessionSummaries: true }],
        clustersPending: true,
      });
      renderTab();

      expect(
        await screen.findByTestId('digitalExperienceSessionsStatusLoading')
      ).toBeInTheDocument();
      await waitFor(() => expect(fetchesOf(CLUSTERS_ENDPOINT).length).toBeGreaterThan(0));
      expect(screen.queryByTestId('digitalExperienceSessionsNotEnabled')).not.toBeInTheDocument();
    });

    it('shows why turning sessions on failed next to the remote ones', async () => {
      respondWith({
        sessionsStatus: { ...notSetUp(), canEnable: true, autoEnable: false },
        clusters: [{ name: 'eu-west', isConnected: true, hasSessionSummaries: true }],
      });
      mockFetch.mockImplementation(async (endpoint: string) => {
        if (endpoint === ENABLE_ENDPOINT) {
          throw forbidden('Missing privileges: index:traces-*:read');
        }
        if (endpoint === STATUS_ENDPOINT) {
          return { ...notSetUp(), canEnable: true, autoEnable: false };
        }
        if (endpoint === SETTINGS_ENDPOINT) {
          return {
            settings: { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west'] },
            remoteClusters: [{ name: 'eu-west', isConnected: true }],
            isCrossProjectSearch: false,
          };
        }
        if (endpoint === CLUSTERS_ENDPOINT) {
          return {
            clusters: [{ name: 'eu-west', isConnected: true, hasSessionSummaries: true }],
          };
        }
        return listResponse();
      });
      renderTab();

      fireEvent.click(await screen.findByTestId('digitalExperienceSessionsRemoteOnlyEnable'));

      expect(await screen.findByTestId('digitalExperienceSessionsEnableError')).toHaveTextContent(
        'Missing privileges: index:traces-*:read'
      );
      expect(screen.getByTestId('digitalExperienceSessionsRemoteOnly')).toBeInTheDocument();
    });

    it('lists the sessions of the linked projects under cross-project search, with none built here', async () => {
      respondWith({ sessionsStatus: { ...notSetUp(), canEnable: true, autoEnable: false } });
      const respond = mockFetch.getMockImplementation();
      mockFetch.mockImplementation(async (endpoint: string, ...rest: unknown[]) => {
        if (endpoint === SETTINGS_ENDPOINT) {
          return {
            settings: { useAllRemoteClusters: false, selectedRemoteClusters: [] },
            remoteClusters: [],
            isCrossProjectSearch: true,
          };
        }
        return respond?.(endpoint, ...rest);
      });
      renderTab();

      expect(await screen.findByTestId('digitalExperienceSessionsRemoteOnly')).toHaveTextContent(
        'linked projects'
      );
      expect(screen.queryByTestId('digitalExperienceSessionsNotEnabled')).not.toBeInTheDocument();
    });

    it('asks for sessions to be set up when no remote cluster is known to have them', async () => {
      respondWith({
        sessionsStatus: notSetUp(),
        clusters: [
          { name: 'eu-west', isConnected: true, hasSessionSummaries: false },
          { name: 'us-east', isConnected: true, hasSessionSummaries: null },
          { name: 'ap-south', isConnected: false, hasSessionSummaries: true },
        ],
      });
      renderTab();

      expect(await screen.findByTestId('digitalExperienceSessionsNotEnabled')).toBeInTheDocument();
      expect(screen.queryByTestId('digitalExperienceSessionsRemoteOnly')).not.toBeInTheDocument();
    });

    it('shows why setting them up failed, with a button to try again', async () => {
      mockFetch.mockImplementation(async (endpoint: string) => {
        if (endpoint === ENABLE_ENDPOINT) {
          throw forbidden('Missing privileges: index:traces-*:read');
        }
        return { ...notSetUp(), canEnable: true, autoEnable: true };
      });
      renderTab();

      expect(await screen.findByTestId('digitalExperienceSessionsEnableError')).toHaveTextContent(
        'Missing privileges: index:traces-*:read'
      );
      expect(screen.getByTestId('digitalExperienceSessionsNotEnabled')).toHaveTextContent(
        'A background task builds them from your EDOT Browser data every minute'
      );
      fireEvent.click(screen.getByTestId('digitalExperienceSessionsEnable'));
      await waitFor(() => expect(fetchesOf(ENABLE_ENDPOINT)).toHaveLength(2));
    });

    it('tells other users who sets sessions up, without a button, whatever their Kibana privileges', async () => {
      respondWith({ sessionsStatus: notSetUp() });
      renderTab();

      expect(await screen.findByTestId('digitalExperienceSessionsNotEnabled')).toHaveTextContent(
        'They are set up automatically when someone who can read your EDOT Browser data in full'
      );
      expect(screen.queryByTestId('digitalExperienceSessionsEnable')).not.toBeInTheDocument();
      expect(fetchesOf(ENABLE_ENDPOINT)).toHaveLength(0);
      expect(listRequests()).toHaveLength(0);
    });
  });

  it('offers a button rather than setting sessions up by itself when the app holds back', async () => {
    respondWith({ sessionsStatus: { ...notSetUp(), canEnable: true } });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsEnable')).toBeInTheDocument();
    expect(fetchesOf(ENABLE_ENDPOINT)).toHaveLength(0);

    fireEvent.click(screen.getByTestId('digitalExperienceSessionsEnable'));
    await waitFor(() => expect(fetchesOf(ENABLE_ENDPOINT)).toHaveLength(1));
  });

  it('tells users why nobody can set sessions up', async () => {
    respondWith({ sessionsStatus: { ...notSetUp(), setUpBlocker: 'encryptionKey' } });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsNotEnabled')).toHaveTextContent(
      'They cannot be set up until xpack.encryptedSavedObjects.encryptionKey is set in kibana.yml'
    );
    expect(fetchesOf(ENABLE_ENDPOINT)).toHaveLength(0);
  });

  describe('when the API key of sessions no longer works', () => {
    it('grants a new key by itself for a user who can, and shows a failure with a retry', async () => {
      respondWith({
        sessionsStatus: status({ apiKeyInvalid: true, canEnable: true, autoEnable: true }),
      });
      const respond = mockFetch.getMockImplementation();
      let enableFails = true;
      mockFetch.mockImplementation(async (endpoint: string, ...rest: unknown[]) => {
        if (endpoint === ENABLE_ENDPOINT && enableFails) {
          throw forbidden('Missing privileges: cluster:read_security');
        }
        return respond?.(endpoint, ...rest);
      });
      renderTab();

      expect(await screen.findByTestId('digitalExperienceSessionsEnableError')).toHaveTextContent(
        'Missing privileges: cluster:read_security'
      );
      expect(screen.getByTestId('digitalExperienceSessionsApiKeyInvalid')).toHaveTextContent(
        'The API key sessions are built with was invalidated or has expired'
      );

      enableFails = false;
      fireEvent.click(screen.getByTestId('digitalExperienceSessionsUpdate'));

      await waitFor(() =>
        expect(
          screen.queryByTestId('digitalExperienceSessionsApiKeyInvalid')
        ).not.toBeInTheDocument()
      );
      expect(fetchesOf(ENABLE_ENDPOINT)).toHaveLength(2);
      expect(screen.queryByTestId('digitalExperienceSessionsEnableError')).not.toBeInTheDocument();
    });

    it('tells other users who sets sessions up, and never grants a key for them', async () => {
      respondWith({ sessionsStatus: status({ apiKeyInvalid: true }) });
      renderTab();

      expect(await screen.findByTestId('digitalExperienceSessionsApiKeyInvalid')).toHaveTextContent(
        'They are set up automatically when someone who can read'
      );
      expect(screen.queryByTestId('digitalExperienceSessionsUpdate')).not.toBeInTheDocument();
      expect(
        await screen.findByTestId('digitalExperienceSessionRow-session-1')
      ).toBeInTheDocument();
      expect(fetchesOf(ENABLE_ENDPOINT)).toHaveLength(0);
    });

    it('warns about the key rather than the failing runs it causes', async () => {
      respondWith({
        sessionsStatus: status({
          apiKeyInvalid: true,
          health: 'degraded',
        }),
      });
      renderTab();

      expect(
        await screen.findByTestId('digitalExperienceSessionsApiKeyInvalid')
      ).toBeInTheDocument();
      expect(
        await screen.findByTestId('digitalExperienceSessionRow-session-1')
      ).toBeInTheDocument();
      expect(screen.queryByTestId('digitalExperienceSessionsDegraded')).not.toBeInTheDocument();
    });
  });

  it('shows a failing run of the summaries task with its error', async () => {
    respondWith({
      sessionsStatus: status({
        health: 'degraded',
        lastError: {
          message: 'search_phase_execution_exception',
          at: '2026-10-20T10:06:00.000Z',
        },
      }),
    });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsDegraded')).toHaveTextContent(
      'The task that builds sessions failed: search_phase_execution_exception'
    );
    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
  });

  it('points to the server logs for a user who may not see why a run failed', async () => {
    respondWith({
      sessionsStatus: status({
        health: 'degraded',
        lastError: { message: null, at: '2026-10-20T10:06:00.000Z' },
      }),
    });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsDegraded')).toHaveTextContent(
      'Check the Kibana server logs'
    );
    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
  });

  it('says the Overview page filter in the URL does not apply to the list', async () => {
    respondWith({ sessionsStatus: status({}) });
    const filters = encodeOverviewFilters({ pageUrl: [{ value: '/cart', exclude: false }] });
    renderTab({ search: `&filters=${filters}` });

    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceSessionsUnappliedPageFilters')).toHaveTextContent(
      'The filter Page set on the Overview does not apply to this tab.'
    );
  });

  it('says nothing about page filters without one', async () => {
    respondWith({ sessionsStatus: status({}) });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceSessionsUnappliedPageFilters')
    ).not.toBeInTheDocument();
  });

  it('warns when sessions are behind, with how far, above the list', async () => {
    respondWith({ sessionsStatus: status({ health: 'lagging', lagSeconds: 600 }) });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsLagging')).toHaveTextContent(
      'Sessions from the last 10 minutes may be missing or incomplete.'
    );
    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceSessionsDegraded')).not.toBeInTheDocument();
    // Without the settings to offer, as for users who don't manage sessions.
    expect(
      screen.queryByTestId('digitalExperienceSessionsLaggingSettings')
    ).not.toBeInTheDocument();
  });

  it('offers the settings on the warning that sessions are behind', async () => {
    const onOpenSettings = jest.fn();
    respondWith({ sessionsStatus: status({ health: 'lagging', lagSeconds: 600 }) });
    renderTab({ onOpenSettings });

    fireEvent.click(await screen.findByTestId('digitalExperienceSessionsLaggingSettings'));

    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  // The settings flyout turns them off.
  describe('turning sessions back on', () => {
    const turnedOff = () => status({ disabled: true, health: 'disabled' });

    it('lets a manager turn sessions back on', async () => {
      respondWith({ sessionsStatus: turnedOff() });
      renderTab();

      fireEvent.click(await screen.findByTestId('digitalExperienceSessionsTurnOn'));

      await waitFor(() =>
        expect(screen.queryByTestId('digitalExperienceSessionsDisabled')).not.toBeInTheDocument()
      );
      expect(fetchesOf(ENABLE_ENDPOINT)).toHaveLength(1);
    });

    it('tells other users who can turn sessions back on, and never does it for them', async () => {
      respondWith({ sessionsStatus: { ...turnedOff(), canManage: false } });
      renderTab();

      expect(await screen.findByTestId('digitalExperienceSessionsDisabled')).toHaveTextContent(
        'Manage session summaries privilege of Digital Experience in all spaces can turn them back on'
      );
      expect(screen.queryByTestId('digitalExperienceSessionsTurnOn')).not.toBeInTheDocument();
      expect(
        await screen.findByTestId('digitalExperienceSessionRow-session-1')
      ).toBeInTheDocument();
      expect(fetchesOf(ENABLE_ENDPOINT)).toHaveLength(0);
    });
  });

  it('says when the list was last read, with nothing to flag in healthy sessions', async () => {
    const setIntervalSpy = jest.spyOn(window, 'setInterval');
    respondWith();
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsUpdatedAt')).toHaveTextContent(
      /^Updated \d{1,2}:\d{2}:\d{2} (AM|PM)? ?· 0 s ago$/
    );
    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    for (const callout of [...STATUS_CALLOUTS, 'digitalExperienceSessionsRetention']) {
      expect(screen.queryByTestId(callout)).not.toBeInTheDocument();
    }
    // Nothing is rebuilding, so the status isn't checked again.
    expect(setIntervalSpy.mock.calls.some(([, delay]) => delay === STATUS_REFRESH_MS)).toBe(false);
    expect(fetchesOf(STATUS_ENDPOINT)).toHaveLength(1);
    setIntervalSpy.mockRestore();
  });

  it('checks the status again while sessions rebuild, without hiding the list', async () => {
    const setIntervalSpy = jest.spyOn(window, 'setInterval');
    respondWith({ sessionsStatus: status({ rebuilding: true }) });
    renderTab();
    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
    const [poll] = setIntervalSpy.mock.calls.find(([, delay]) => delay === STATUS_REFRESH_MS) ?? [];
    expect(poll).toBeDefined();

    respondWith({ sessionsStatus: status({ rebuilding: false }) });
    await act(async () => (poll as () => void)());

    await waitFor(() => expect(fetchesOf(STATUS_ENDPOINT)).toHaveLength(2));
    expect(screen.getByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
    setIntervalSpy.mockRestore();
  });

  it('lists the sessions again once a rebuild finishes', async () => {
    const setIntervalSpy = jest.spyOn(window, 'setInterval');
    respondWith({ sessionsStatus: status({ rebuilding: true }) });
    renderTab();
    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
    const fetchedBefore = listRequests().length;
    const [poll] = setIntervalSpy.mock.calls.find(([, delay]) => delay === STATUS_REFRESH_MS) ?? [];
    expect(poll).toBeDefined();

    respondWith({ sessionsStatus: status() });
    await act(async () => (poll as () => void)());

    await waitFor(() => expect(listRequests()).toHaveLength(fetchedBefore + 1));
    setIntervalSpy.mockRestore();
  });

  it('lists the sessions again each time a run writes some while sessions rebuild', async () => {
    const setIntervalSpy = jest.spyOn(window, 'setInterval');
    respondWith({ sessionsStatus: status({ rebuilding: true }) });
    renderTab();
    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
    const fetchedBefore = listRequests().length;
    const [poll] = setIntervalSpy.mock.calls.find(([, delay]) => delay === STATUS_REFRESH_MS) ?? [];

    // Still rebuilding, but a run wrote sessions since.
    respondWith({
      sessionsStatus: status({ rebuilding: true, lastWriteAt: '2026-10-20T10:06:00.000Z' }),
    });
    await act(async () => (poll as () => void)());

    await waitFor(() => expect(listRequests()).toHaveLength(fetchedBefore + 1));
    setIntervalSpy.mockRestore();
  });

  it('does not list the sessions again for a run that wrote none, though the summaries moved', async () => {
    const setIntervalSpy = jest.spyOn(window, 'setInterval');
    respondWith({ sessionsStatus: status({ rebuilding: true }) });
    renderTab();
    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
    const fetchedBefore = listRequests().length;
    const [poll] = setIntervalSpy.mock.calls.find(([, delay]) => delay === STATUS_REFRESH_MS) ?? [];

    // The summaries moved, and nothing was written.
    respondWith({
      sessionsStatus: status({ rebuilding: true, summarizedUntil: '2026-10-20T10:06:00.000Z' }),
    });
    await act(async () => (poll as () => void)());

    await waitFor(() => expect(fetchesOf(STATUS_ENDPOINT)).toHaveLength(2));
    expect(listRequests()).toHaveLength(fetchedBefore);
    setIntervalSpy.mockRestore();
  });

  describe('with no sessions yet', () => {
    const emptyList = listResponse({ sessions: [], total: 0 });

    /** The check the tab has waiting for an empty list, the first one by default. */
    const waitingCheck = (
      setTimeoutSpy: jest.SpyInstance,
      wait: number = EMPTY_LIST_CHECK_STEPS_MS[0]
    ) => setTimeoutSpy.mock.calls.filter(([, delay]) => delay === wait).at(-1)?.[0] as () => void;

    it('asks the summaries to run and checks the status, and lists again only once they moved', async () => {
      const setTimeoutSpy = jest.spyOn(window, 'setTimeout');
      respondWith({ list: emptyList });
      renderTab();
      expect(await screen.findByTestId('digitalExperienceSessionsEmpty')).toBeInTheDocument();
      const listed = listRequests().length;
      const check = waitingCheck(setTimeoutSpy);
      expect(check).toBeDefined();

      // The run answered, and the first sessions are there.
      respondWith({
        sessionsStatus: status({ lastWriteAt: '2026-10-20T10:06:00.000Z' }),
        list: listResponse(),
      });
      await act(async () => check());
      expect(fetchesOf(RUN_ENDPOINT)).toHaveLength(1);

      expect(
        await screen.findByTestId('digitalExperienceSessionRow-session-1')
      ).toBeInTheDocument();
      // The check itself fetched no list: it came once, with the status that said they were built.
      expect(listRequests()).toHaveLength(listed + 1);
      setTimeoutSpy.mockRestore();
    });

    it('looks at the status once more shortly after a run started, not at the next check', async () => {
      const setTimeoutSpy = jest.spyOn(window, 'setTimeout');
      respondWith({ list: emptyList });
      renderTab();
      await screen.findByTestId('digitalExperienceSessionsEmpty');
      const statusChecks = fetchesOf(STATUS_ENDPOINT).length;

      await act(async () => waitingCheck(setTimeoutSpy)());
      await waitFor(() =>
        expect(setTimeoutSpy.mock.calls.some(([, delay]) => delay === RUN_FOLLOW_UP_MS)).toBe(true)
      );
      const followUp = setTimeoutSpy.mock.calls.find(([, delay]) => delay === RUN_FOLLOW_UP_MS);
      await waitFor(() => expect(fetchesOf(STATUS_ENDPOINT)).toHaveLength(statusChecks + 1));

      await act(async () => (followUp?.[0] as () => void)());
      await waitFor(() => expect(fetchesOf(STATUS_ENDPOINT)).toHaveLength(statusChecks + 2));
      setTimeoutSpy.mockRestore();
    });

    it('does not fetch the list again for a check that moved nothing', async () => {
      const setTimeoutSpy = jest.spyOn(window, 'setTimeout');
      respondWith({ list: emptyList });
      renderTab();
      await screen.findByTestId('digitalExperienceSessionsEmpty');
      const listed = listRequests().length;
      const statusChecks = fetchesOf(STATUS_ENDPOINT).length;

      await act(async () => waitingCheck(setTimeoutSpy)());

      await waitFor(() => expect(fetchesOf(STATUS_ENDPOINT)).toHaveLength(statusChecks + 1));
      expect(fetchesOf(RUN_ENDPOINT)).toHaveLength(1);
      expect(listRequests()).toHaveLength(listed);
      setTimeoutSpy.mockRestore();
    });

    it('waits longer for each check, and stops after a while', async () => {
      const setTimeoutSpy = jest.spyOn(window, 'setTimeout');
      const now = jest.spyOn(Date, 'now');
      respondWith({ list: emptyList });
      renderTab();
      await screen.findByTestId('digitalExperienceSessionsEmpty');

      for (const wait of EMPTY_LIST_CHECK_STEPS_MS.slice(0, 3)) {
        await act(async () => waitingCheck(setTimeoutSpy, wait)());
      }
      // The next wait is a longer one.
      await waitFor(() =>
        expect(waitingCheck(setTimeoutSpy, EMPTY_LIST_CHECK_STEPS_MS[3])).toBeDefined()
      );

      // Past the budget the checks do not go on.
      const real = Date.now();
      now.mockReturnValue(real + EMPTY_LIST_CHECK_BUDGET_MS + 1);
      const scheduled = setTimeoutSpy.mock.calls.length;
      await act(async () => waitingCheck(setTimeoutSpy, EMPTY_LIST_CHECK_STEPS_MS[3])());
      await waitFor(() => expect(fetchesOf(RUN_ENDPOINT)).toHaveLength(4));
      expect(
        setTimeoutSpy.mock.calls
          .slice(scheduled)
          .some(([, delay]) => EMPTY_LIST_CHECK_STEPS_MS.some((wait) => wait === delay))
      ).toBe(false);
      now.mockRestore();
      setTimeoutSpy.mockRestore();
    });

    it.each([
      [
        'another application already had sessions written',
        status({ lastWriteAt: '2026-10-20T10:06:00.000Z' }),
      ],
      ['the summaries are degraded', status({ health: 'degraded' })],
    ])('does not check while %s', async (_, sessionsStatus) => {
      const setTimeoutSpy = jest.spyOn(window, 'setTimeout');
      respondWith({ sessionsStatus, list: emptyList });
      renderTab();
      await screen.findByTestId('digitalExperienceSessionsEmpty');

      expect(waitingCheck(setTimeoutSpy)).toBeUndefined();
      expect(fetchesOf(RUN_ENDPOINT)).toHaveLength(0);
      setTimeoutSpy.mockRestore();
    });

    it('does not check for a range that ended in the past, which no new session can reach', async () => {
      const setTimeoutSpy = jest.spyOn(window, 'setTimeout');
      respondWith({ list: emptyList });
      mockTimeRange('now-2d', 'now-1d');
      renderTab();
      await screen.findByTestId('digitalExperienceSessionsEmpty');

      expect(waitingCheck(setTimeoutSpy)).toBeUndefined();
      expect(fetchesOf(RUN_ENDPOINT)).toHaveLength(0);
      setTimeoutSpy.mockRestore();
    });

    it('leaves a filtered list alone, as the filters may be what matches nothing', async () => {
      const setTimeoutSpy = jest.spyOn(window, 'setTimeout');
      respondWith({ list: emptyList });
      renderTab({ search: '&browser=Chrome' });
      await screen.findByTestId('digitalExperienceSessionsNoMatches');

      expect(waitingCheck(setTimeoutSpy)).toBeUndefined();
      expect(fetchesOf(RUN_ENDPOINT)).toHaveLength(0);
      setTimeoutSpy.mockRestore();
    });
  });

  it('retries a failed status check', async () => {
    // Only the sessions status fails: the other requests of the tab answer as usual.
    respondWith();
    mockFetch.mockImplementation(async (endpoint: string) => {
      if (endpoint === STATUS_ENDPOINT) {
        throw new Error('Gateway timeout');
      }
      return { clusters: [] };
    });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsStatusError')).toHaveTextContent(
      'Gateway timeout'
    );
    respondWith();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsStatusRetry'));

    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
  });

  it('lists the sessions with their KPIs, linking each to its details with the list state', async () => {
    respondWith({ list: listResponse({ total: 60 }) });
    renderTab({ search: '&browser=Chrome&page=1' });

    const row = await screen.findByTestId('digitalExperienceSessionRow-session-1');
    expect(within(row).getByTestId('digitalExperienceSessionLink')).toHaveAttribute(
      'href',
      `/app/digital_experience/shop/sessions/session-1?browser=Chrome&page=1&${TIME_QUERY}&source=otel`
    );
    expect(row).toHaveTextContent('jane@example.com');
    expect(within(row).getByRole('img', { name: 'Chrome 130 · macOS · NL' })).toBeInTheDocument();
    expect(row).toHaveTextContent('3 min 20 s');
    expect(within(row).getByTestId('digitalExperienceSessionJsErrors')).toHaveTextContent('2');
    const journey = within(row).getByTestId('digitalExperienceSessionJourney');
    expect(journey).toHaveTextContent('/ → /cart');
    expect(journey).toHaveTextContent('3 pages');
    expect(journey).not.toHaveTextContent('/products');

    expect(screen.getByTestId('digitalExperienceSessionsKpiValue-total')).toHaveTextContent('10');
    expect(screen.getByRole('checkbox', { name: 'With JS errors' })).not.toBeChecked();
    expect(screen.getByTestId('digitalExperienceSessionsChartLegend')).toHaveTextContent(
      'With JS errors or failed requests'
    );
    expect(screen.getByTestId('digitalExperienceSessionsKpi-jsErrors')).toHaveTextContent('440%');
    expect(screen.getByTestId('digitalExperienceSessionsKpi-failedRequests')).toHaveTextContent(
      '220%'
    );
    expect(screen.getByTestId('digitalExperienceSessionsKpi-frustration')).toHaveTextContent(
      '330%'
    );
    // Median duration and the bounce rate describe pages, not a list of sessions.
    expect(screen.queryByText('Median duration')).not.toBeInTheDocument();
    expect(screen.queryByText('Bounce rate')).not.toBeInTheDocument();
  });

  it('shows how each tile changed against the previous period', async () => {
    respondWith({
      list: listResponse({
        kpis: {
          totalSessions: 100,
          sessionsWithJsErrors: 20,
          sessionsWithFailedRequests: 5,
          sessionsWithFrustration: 30,
          previous: {
            totalSessions: 80,
            sessionsWithJsErrors: 8,
            sessionsWithFailedRequests: 6,
            sessionsWithFrustration: 30,
          },
        },
      }),
    });
    renderTab();

    expect(
      await screen.findByTestId('digitalExperienceSessionsTileChange-total')
    ).toHaveTextContent('+25% vs prev');
    // Shares are 20% against 10%, 5% against 7.5%, 30% against 37.5%.
    expect(screen.getByTestId('digitalExperienceSessionsTileChange-jsErrors')).toHaveTextContent(
      '+10 pts'
    );
    expect(
      screen.getByTestId('digitalExperienceSessionsTileChange-failedRequests')
    ).toHaveTextContent('-2.5 pts');
    expect(screen.getByTestId('digitalExperienceSessionsTileChange-frustration')).toHaveTextContent(
      '-7.5 pts'
    );
  });

  it('reads the chart once for a relative range, and again with the list on refresh', async () => {
    respondWith();
    renderTab();

    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    // Let the initial responses re-render the tab without refreshing the chart.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    expect(fetchesOf(HISTOGRAM_ENDPOINT)).toHaveLength(1);
    expect(fetchesOf(HISTOGRAM_ENDPOINT)[0][1].params.query).not.toHaveProperty('page');

    fireEvent.click(screen.getByTestId('mockRefresh'));

    await waitFor(() => expect(fetchesOf(HISTOGRAM_ENDPOINT)).toHaveLength(2));
    expect(listRequests()).toHaveLength(2);
  });

  it('says when the chart could not be read, rather than that there are no sessions, and retries', async () => {
    respondWith({ histogram: new Error('Chart failed') });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsChartError')).toHaveTextContent(
      'The chart could not be loaded.'
    );
    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
    expect(screen.queryByText('No sessions in this time range')).not.toBeInTheDocument();

    respondWith();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsChartRetry'));

    await waitFor(() =>
      expect(screen.queryByTestId('digitalExperienceSessionsChartError')).not.toBeInTheDocument()
    );
    expect(fetchesOf(HISTOGRAM_ENDPOINT)).toHaveLength(2);
  });

  it('keeps the chart and list on the same relative range through paging and sorting until refresh', async () => {
    jest.useFakeTimers();
    try {
      respondWith({ list: listResponse({ total: 60 }) });
      renderTab();
      await screen.findByTestId('digitalExperienceSessionRow-session-1');
      const { start, end } = fetchesOf(HISTOGRAM_ENDPOINT)[0][1].params.query;
      expect(listRequests()[0].params.query).toMatchObject({ start, end });

      jest.setSystemTime(Date.now() + 60_000);
      await act(async () => {
        fireEvent.click(screen.getByTestId('pagination-button-1'));
      });
      expect(listRequests()[1].params.query).toMatchObject({ start, end, page: 1 });

      jest.setSystemTime(Date.now() + 60_000);
      const table = screen.getByTestId('digitalExperienceSessionsTable');
      await act(async () => {
        fireEvent.click(within(table).getByRole('button', { name: /^Time/ }));
      });
      expect(listRequests()[2].params.query).toMatchObject({
        start,
        end,
        sortField: 'duration_ms',
      });
      expect(fetchesOf(HISTOGRAM_ENDPOINT)).toHaveLength(1);

      await act(async () => {
        fireEvent.click(screen.getByTestId('mockRefresh'));
      });
      expect(fetchesOf(HISTOGRAM_ENDPOINT)).toHaveLength(2);
      expect(listRequests()).toHaveLength(4);
      const refreshed = fetchesOf(HISTOGRAM_ENDPOINT)[1][1].params.query;
      expect(Date.parse(refreshed.start)).toBeGreaterThan(Date.parse(start));
      expect(Date.parse(refreshed.end)).toBeGreaterThan(Date.parse(end));
      expect(listRequests()[3].params.query).toMatchObject({
        start: refreshed.start,
        end: refreshed.end,
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows counts without problems as plain numbers', async () => {
    respondWith({
      list: listResponse({ sessions: [session({ jsErrorCount: 0, failedRequestCount: 0 })] }),
    });
    renderTab();

    const row = await screen.findByTestId('digitalExperienceSessionRow-session-1');
    expect(within(row).queryByTestId('digitalExperienceSessionJsErrors')).not.toBeInTheDocument();
  });

  it('requests the search, filters, sort and page from the URL', async () => {
    respondWith();
    renderTab({
      search:
        '&search=jane&os=macOS&withJsErrors=true&withFailedRequests=true&withFrustration=true&withReplay=true&frustrationTarget=%23pay&frustrationPage=%2Fcheckout&duration=1mTo5m&sortField=js_error_count&sortDirection=asc&page=2&perPage=50',
    });

    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    expect(screen.getByRole('checkbox', { name: 'With JS errors' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'With failed requests' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'With frustration signals' })).toBeChecked();
    expect(screen.getByTestId('digitalExperienceSessionsChartLegend')).toHaveTextContent(
      'With JS errors, failed requests, and frustration signals'
    );
    expect(listRequests()[0]).toEqual({
      signal: expect.any(AbortSignal),
      params: {
        path: { serviceName: 'shop' },
        query: {
          start: expect.any(String),
          end: expect.any(String),
          query: 'jane',
          os: 'macOS',
          withJsErrors: 'true',
          withFailedRequests: 'true',
          withFrustration: 'true',
          withReplay: 'true',
          frustrationTarget: '#pay',
          frustrationPage: '/checkout',
          minDurationMs: 60_000,
          maxDurationMs: 300_000,
          sortField: 'js_error_count',
          sortDirection: 'asc',
          page: 2,
          perPage: 50,
        },
      },
    });
  });

  it('lists the sessions of the environment picked for the application', async () => {
    respondWith();
    const history = renderTab({ search: '&environment=staging' });

    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    expect(screen.getByTestId('digitalExperienceEnvironmentFilter')).toHaveTextContent('staging');
    expect(listRequests()[0].params.query).toEqual(
      expect.objectContaining({ environment: 'staging' })
    );

    act(() => {
      history.push(`/shop/sessions?${TIME_QUERY}&source=otel&environment=production`);
    });

    await waitFor(() =>
      expect(listRequests()[listRequests().length - 1].params.query).toEqual(
        expect.objectContaining({ environment: 'production' })
      )
    );
  });

  it('keeps the filters in the URL and goes back to the first page when they change', async () => {
    respondWith();
    const history = renderTab({ search: '&page=3' });

    fireEvent.click(await screen.findByRole('checkbox', { name: 'With JS errors' }));
    expect(searchParams(history)).toEqual(
      expect.objectContaining({ withJsErrors: 'true', source: 'otel', rangeFrom: 'now-15m' })
    );
    expect(searchParams(history).page).toBeUndefined();
    expect(screen.getByRole('checkbox', { name: 'With JS errors' })).toBeChecked();
    fireEvent.click(screen.getByText('With failed requests'));
    expect(searchParams(history).withJsErrors).toBe('true');
    expect(searchParams(history).withFailedRequests).toBe('true');
    expect(screen.getByTestId('digitalExperienceSessionsChartLegend')).toHaveTextContent(
      'With JS errors and failed requests'
    );
    await waitFor(() =>
      expect(listRequests().at(-1)?.params.query).toMatchObject({
        withJsErrors: 'true',
        withFailedRequests: 'true',
      })
    );
    expect(await screen.findByText('1 of 10 sessions')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: 'With failed requests' }));
    expect(searchParams(history).withFailedRequests).toBeUndefined();
    expect(searchParams(history).withJsErrors).toBe('true');

    fireEvent.click(screen.getByTestId('digitalExperienceSessionsReplayFilter'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear issue filters' }));
    expect(searchParams(history).withJsErrors).toBeUndefined();
    expect(searchParams(history).withReplay).toBe('true');

    fireEvent.click(screen.getByTestId('digitalExperienceSessionsFacet-browser'));
    fireEvent.click(
      await screen.findByTestId('digitalExperienceSessionsFacet-browserOption-Chrome')
    );
    expect(searchParams(history)).toEqual(
      expect.objectContaining({ withReplay: 'true', browser: 'Chrome' })
    );

    fireEvent.click(screen.getByTestId('digitalExperienceSessionsClearFilters'));
    expect(searchParams(history)).toEqual({ rangeFrom: 'now-15m', rangeTo: 'now', source: 'otel' });
  });

  it('leads with duration and replay and keeps active selections removable', async () => {
    respondWith();
    renderTab({ search: '&duration=1mTo5m&withReplay=true&os=macOS' });
    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    const buttons = screen.getAllByTestId(
      /^digitalExperienceSessions(DurationFilter|ReplayFilter|Facet-\w+)$/
    );
    expect(buttons.map((button) => button.getAttribute('data-test-subj'))).toEqual([
      'digitalExperienceSessionsDurationFilter',
      'digitalExperienceSessionsReplayFilter',
      'digitalExperienceSessionsFacet-browser',
      'digitalExperienceSessionsFacet-country',
      'digitalExperienceSessionsFacet-appVersion',
      'digitalExperienceSessionsFacet-entryPage',
    ]);
    for (const name of ['duration', 'withReplay', 'os']) {
      expect(screen.getByTestId(`digitalExperienceSessionsPill-${name}`)).toBeInTheDocument();
    }
  });

  it('filters by experience: sets the URL and the list request, and the pill clears it', async () => {
    respondWith();
    const history = renderTab();
    await screen.findByTestId('digitalExperienceSessionRow-session-1');

    fireEvent.click(screen.getByTestId('digitalExperienceSessionsExperienceFilter'));
    fireEvent.click(
      await screen.findByTestId('digitalExperienceSessionsExperienceFilterOption-frustrated')
    );

    await waitFor(() => expect(searchParams(history).experience).toBe('frustrated'));
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(
        LIST_ENDPOINT,
        expect.objectContaining({
          params: expect.objectContaining({
            query: expect.objectContaining({ experience: 'frustrated' }),
          }),
        })
      )
    );
    expect(screen.getByTestId('digitalExperienceSessionsPill-experience')).toHaveTextContent(
      'Experience: Frustrated'
    );

    fireEvent.click(
      within(screen.getByTestId('digitalExperienceSessionsPill-experience')).getByRole('button')
    );
    await waitFor(() => expect(searchParams(history).experience).toBeUndefined());
  });

  it('says how many of the sessions of a journey the list found, and why it can be fewer', async () => {
    respondWith();
    renderTab({ search: '&sessionIds=session-1,session-2,session-3' });
    await screen.findByTestId('digitalExperienceSessionRow-session-1');

    const pill = screen.getByTestId('digitalExperienceSessionsPill-sessionIds');
    // The list found 1 of the 3.
    await waitFor(() => expect(pill).toHaveTextContent('From a journey: 1 of 3 sessions'));
    expect(pill).toHaveAttribute('title', expect.stringContaining('waiting to be summarized'));
  });

  it('clears the experience filter from its own list with "Any"', async () => {
    respondWith();
    const history = renderTab();
    await screen.findByTestId('digitalExperienceSessionRow-session-1');

    fireEvent.click(screen.getByTestId('digitalExperienceSessionsExperienceFilter'));
    fireEvent.click(
      await screen.findByTestId('digitalExperienceSessionsExperienceFilterOption-frustrated')
    );
    await waitFor(() => expect(searchParams(history).experience).toBe('frustrated'));

    fireEvent.click(screen.getByTestId('digitalExperienceSessionsExperienceFilter'));
    fireEvent.click(await screen.findByTestId('digitalExperienceSessionsExperienceFilterOption-'));

    await waitFor(() => expect(searchParams(history).experience).toBeUndefined());
  });

  it('shows the web rating rule with the application T beside the filter', async () => {
    respondWith();
    renderTab();
    await screen.findByTestId('digitalExperienceSessionRow-session-1');

    fireEvent.click(screen.getAllByTestId('digitalExperienceWebRatingInfo')[0]);

    expect(await screen.findByTestId('digitalExperienceWebRatingInfoContent')).toHaveTextContent(
      'a page load time (p75) above 2.5 s'
    );
  });

  it('restores the shared push flyout with Sessions filters when switching tabs', async () => {
    window.localStorage.setItem('xpack.digitalExperience.overview.filtersFlyoutType', '"push"');
    window.sessionStorage.setItem('xpack.digitalExperience.filtersFlyoutPushOpen', 'true');
    window.localStorage.setItem('xpack.digitalExperience.filters.sessions.collapsed', '["os"]');
    window.localStorage.setItem(
      'xpack.digitalExperience.filters.overview.collapsed',
      '["browser"]'
    );
    window.localStorage.setItem('xpack.digitalExperience.filters.sort.browser', '"asc"');
    respondWith();
    renderTab({ search: '&browser=Chrome&duration=1mTo5m&withReplay=true' });
    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    expect(screen.getByTestId('digitalExperienceSessionsFiltersFlyout-withReplay')).toBeChecked();
    const quickControls = ['Facet-browser', 'DurationFilter', 'ReplayFilter', 'AllFilters'];
    for (const control of quickControls) {
      expect(screen.queryByTestId(`digitalExperienceSessions${control}`)).not.toBeInTheDocument();
    }
    const flyout = screen.getByTestId('digitalExperienceSessionsFiltersFlyout');
    const section = (name: string) =>
      within(screen.getByTestId(`digitalExperienceSessionsFiltersFlyout-${name}`));
    expect(section('browser').getByRole('button', { expanded: true })).toHaveTextContent('Browser');
    expect(section('os').getByRole('button', { name: /OS/, expanded: false })).toHaveTextContent(
      'OS'
    );
    expect(
      screen.getByTestId('digitalExperienceSessionsFiltersFlyout-browserSort')
    ).toHaveAccessibleName('Sort options: A–Z');
    expect(flyout).toContainElement(screen.getByTestId('digitalExperienceEnvironmentFilter'));
    expect(flyout).toContainElement(screen.getByTestId('digitalExperienceSessionsSavedViews'));
    for (const control of [
      'Search',
      'Pill-browser',
      'Pill-duration',
      'Pill-withReplay',
      'ClearFilters',
    ]) {
      expect(flyout).not.toContainElement(
        screen.getByTestId(`digitalExperienceSessions${control}`)
      );
    }
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsClearFilters'));
    expect(flyout).toContainElement(screen.getByTestId('digitalExperienceSessionsSavedViews'));
    expect(screen.queryByTestId('digitalExperienceSessionsPill-browser')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('digitalExperienceSessionsFiltersFlyout-withReplay')
    ).not.toBeChecked();
    expect(screen.getByTestId('digitalExperienceSessionsFiltersAutoApply')).toBeChecked();
    expect(screen.queryByTestId('digitalExperienceSessionsFiltersApply')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsFiltersFlyoutClose'));
    expect(screen.getByTestId('digitalExperienceEnvironmentFilter')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceSessionsSavedViews')).toBeInTheDocument();
    for (const control of quickControls) {
      expect(screen.getByTestId(`digitalExperienceSessions${control}`)).toBeInTheDocument();
    }
    expect(window.sessionStorage.getItem('xpack.digitalExperience.filtersFlyoutPushOpen')).toBe(
      'false'
    );
  });

  it('auto-applies facets, duration, replay and Clear all without extra preview requests', async () => {
    respondWith();
    const history = renderTab({ search: '&withJsErrors=true' });
    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    const prefix = 'digitalExperienceSessionsFilters';
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsAllFilters'));
    fireEvent.click(await screen.findByTestId(`${prefix}FlyoutPush`));
    fireEvent.click(screen.getByTestId(`${prefix}Flyout-browserOption-Chrome`));
    fireEvent.change(screen.getByTestId(`${prefix}Flyout-duration`), {
      target: { value: '1mTo5m' },
    });
    fireEvent.click(screen.getByTestId(`${prefix}Flyout-withReplay`));
    expect(searchParams(history).browser).toBeUndefined();
    await waitFor(() =>
      expect(searchParams(history)).toMatchObject({
        browser: 'Chrome',
        duration: '1mTo5m',
        withReplay: 'true',
        withJsErrors: 'true',
      })
    );
    fireEvent.click(screen.getByTestId(`${prefix}Reset`));
    await waitFor(() => expect(searchParams(history).browser).toBeUndefined());
    expect(searchParams(history).duration).toBeUndefined();
    expect(searchParams(history).withReplay).toBeUndefined();
    expect(searchParams(history).withJsErrors).toBe('true');
    expect(listRequests()).toHaveLength(3);
    expect(listRequests().some(({ params }) => params.query.preview)).toBe(false);
    expect(screen.getByTestId(`${prefix}Flyout`)).toBeInTheDocument();
  });

  it('changes environment in Push without applying or losing the draft', async () => {
    respondWith();
    const history = renderTab();
    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsAllFilters'));
    fireEvent.click(await screen.findByTestId('digitalExperienceSessionsFiltersFlyoutPush'));
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsFiltersAutoApply'));
    const replay = 'digitalExperienceSessionsFiltersFlyout-withReplay';
    fireEvent.click(screen.getByTestId(replay));
    fireEvent.click(screen.getByTestId('digitalExperienceEnvironmentFilter'));
    fireEvent.click(await screen.findByTestId('digitalExperienceEnvironmentFilterOption-staging'));
    expect(searchParams(history).environment).toBe('staging');
    expect(searchParams(history).withReplay).toBeUndefined();
    expect(screen.getByTestId(replay)).toBeChecked();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsFiltersCancel'));
  });

  it('keeps saved views accessible from the Sessions toolbar', async () => {
    respondWith();
    renderTab();
    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    expect(screen.getByTestId('digitalExperienceSessionsSavedViews')).toBeInTheDocument();
  });

  it('keeps existing selections when another quick pick would exceed the URL limit', async () => {
    const { facets } = encodeSessionFacets({
      entryPage: Array.from({ length: 8 }, (_, index) => ({
        value: `/${index}${'a'.repeat(970)}`,
        exclude: false,
      })),
    });
    const next = `/${'b'.repeat(970)}`;
    respondWith({
      list: listResponse({
        facets: { ...listResponse().facets, entryPages: [{ key: next, count: 3 }] },
      }),
    });
    const history = renderTab({ search: `&facets=${encodeURIComponent(facets ?? '')}` });
    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsFacet-entryPage'));
    fireEvent.click(
      await screen.findByTestId(`digitalExperienceSessionsFacet-entryPageOption-${next}`)
    );
    expect(screen.getByText(/too long for a URL/)).toBeInTheDocument();
    expect(searchParams(history).facets).toBe(facets);
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsClearFilters'));
    expect(screen.queryByText(/too long for a URL/)).not.toBeInTheDocument();
  });

  it('previews draft counts without changing the URL or reloading the table', async () => {
    respondWith();
    const history = renderTab();
    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsAllFilters'));
    mockFetch.mockResolvedValueOnce(
      listResponse({
        total: 7,
        facets: { ...listResponse().facets, countries: [{ key: 'US', count: 7 }] },
      })
    );
    fireEvent.click(
      await screen.findByTestId('digitalExperienceSessionsFiltersFlyout-browserOption-Chrome')
    );
    await waitFor(() =>
      expect(listRequests().at(-1)?.params.query).toMatchObject({
        browser: 'Chrome',
        preview: 'true',
      })
    );
    expect(await screen.findByText('7 matching sessions')).toBeInTheDocument();
    expect(
      screen.getByTestId('digitalExperienceSessionsFiltersFlyout-countryOption-US')
    ).toBeInTheDocument();
    expect(searchParams(history).browser).toBeUndefined();
    expect(listRequests()).toHaveLength(2);
  });

  it('applies a single draft across facets, duration and replay, preserving issue filters', async () => {
    respondWith();
    const history = renderTab({ search: '&browser=Firefox&withJsErrors=true&page=2' });
    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    const initial = history.location.search;
    const open = screen.getByTestId('digitalExperienceSessionsAllFilters');
    fireEvent.click(open);
    const prefix = 'digitalExperienceSessionsFilters';
    fireEvent.click(await screen.findByTestId(`${prefix}Flyout-browserOption-Chrome-exclude`));
    fireEvent.click(screen.getByTestId(`${prefix}Flyout-countryOption-NL`));
    fireEvent.change(screen.getByTestId(`${prefix}Flyout-duration`), {
      target: { value: '1mTo5m' },
    });
    fireEvent.click(screen.getByTestId(`${prefix}Flyout-withReplay`));
    expect(history.location.search).toBe(initial);
    fireEvent.click(screen.getByTestId(`${prefix}Apply`));
    expect(searchParams(history)).toEqual({
      rangeFrom: 'now-15m',
      rangeTo: 'now',
      source: 'otel',
      withJsErrors: 'true',
      facets: expect.any(String),
      country: 'NL',
      duration: '1mTo5m',
      withReplay: 'true',
    });
    const exclusion = await screen.findByRole('button', { name: 'Remove NOT Browser: Chrome' });
    fireEvent.click(exclusion);
    expect(searchParams(history).facets).toBeUndefined();
    expect(searchParams(history).browser).toBe('Firefox');
    fireEvent.click(open);
    fireEvent.click(await screen.findByTestId(`${prefix}Reset`));
    fireEvent.click(screen.getByTestId(`${prefix}Cancel`));
    expect(searchParams(history).browser).toBe('Firefox');
  });

  it('only warns about confirmed zero matches and lets the user remove that value', async () => {
    respondWith({
      list: listResponse({
        facets: { ...listResponse().facets, browsers: [{ key: 'Chrome', count: 0 }] },
      }),
    });
    const history = renderTab({ search: '&browser=Chrome&country=FR' });
    const warning = await screen.findByTestId('digitalExperienceSessionsUnavailable');
    expect(warning).toHaveTextContent('Chrome');
    expect(warning).not.toHaveTextContent('FR');
    fireEvent.click(within(warning).getByRole('button', { name: 'Remove' }));
    expect(searchParams(history).browser).toBeUndefined();
    expect(searchParams(history).country).toBe('FR');
  });

  it('shows a removable anonymous pill for a legacy link without clearing other filters', async () => {
    respondWith();
    const history = renderTab({ search: '&withoutUser=true&browser=Chrome&page=3' });
    const pill = await screen.findByTestId('digitalExperienceSessionsPill-withoutUser');
    expect(pill).toHaveTextContent('Anonymous');
    fireEvent.click(within(pill).getByRole('button', { name: /Remove/ }));
    expect(searchParams(history).withoutUser).toBeUndefined();
    expect(searchParams(history).page).toBeUndefined();
    expect(searchParams(history).browser).toBe('Chrome');
  });

  it('keeps the anonymous filter from a link until Clear filters without adding a quick control', async () => {
    respondWith();
    const history = renderTab({ search: '&withoutUser=true&page=3' });

    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    expect(
      screen.queryByTestId('digitalExperienceSessionsWithoutUserFilter')
    ).not.toBeInTheDocument();
    expect(listRequests()[0].params.query).toEqual(
      expect.objectContaining({ withoutUser: 'true' })
    );

    fireEvent.click(screen.getByTestId('digitalExperienceSessionsClearFilters'));
    expect(searchParams(history).withoutUser).toBeUndefined();
  });

  it('shows the element and page a link filters by, and removes each from the URL', async () => {
    respondWith();
    const history = renderTab({
      search: '&withFrustration=true&frustrationTarget=%23pay&frustrationPage=%2Fcheckout&page=2',
    });

    const element = await screen.findByTestId('digitalExperienceSessionsFrustrationTarget');
    const page = screen.getByTestId('digitalExperienceSessionsFrustrationPage');
    expect(element).toHaveTextContent('Element: #pay');
    expect(page).toHaveTextContent('Page: /checkout');

    fireEvent.click(within(element).getByRole('button', { name: 'Remove Element: #pay' }));
    expect(searchParams(history).frustrationTarget).toBeUndefined();
    expect(searchParams(history)).toEqual(
      expect.objectContaining({ withFrustration: 'true', frustrationPage: '/checkout' })
    );
    expect(searchParams(history).page).toBeUndefined();
    expect(
      screen.queryByTestId('digitalExperienceSessionsFrustrationTarget')
    ).not.toBeInTheDocument();

    fireEvent.click(
      within(screen.getByTestId('digitalExperienceSessionsFrustrationPage')).getByRole('button', {
        name: 'Remove Page: /checkout',
      })
    );
    expect(searchParams(history).frustrationPage).toBeUndefined();
    expect(searchParams(history).withFrustration).toBe('true');
  });

  it('lets users inspect the frustration hint without selecting its filter', async () => {
    respondWith();
    const history = renderTab();
    fireEvent.click(await screen.findByTestId('digitalExperienceSessionsFrustrationHint'));
    expect(screen.getByRole('checkbox', { name: 'With frustration signals' })).not.toBeChecked();
    expect(searchParams(history).withFrustration).toBeUndefined();
  });

  it('keeps the drill-down until the frustration filter is removed', async () => {
    respondWith();
    const history = renderTab({
      search: '&withFrustration=true&frustrationTarget=%23pay&frustrationPage=%2Fcheckout',
    });

    fireEvent.click(await screen.findByRole('checkbox', { name: 'With JS errors' }));
    expect(searchParams(history)).toMatchObject({
      withJsErrors: 'true',
      withFrustration: 'true',
      frustrationTarget: '#pay',
      frustrationPage: '/checkout',
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'With frustration signals' }));

    expect(searchParams(history)).toEqual({
      rangeFrom: 'now-15m',
      rangeTo: 'now',
      source: 'otel',
      withJsErrors: 'true',
    });
    expect(
      screen.queryByTestId('digitalExperienceSessionsFrustrationTarget')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceSessionsFrustrationPage')
    ).not.toBeInTheDocument();
  });

  it('clears the element and page together with the other filters', async () => {
    respondWith();
    const history = renderTab({ search: '&frustrationTarget=%23pay&frustrationPage=%2Fcheckout' });

    fireEvent.click(await screen.findByTestId('digitalExperienceSessionsClearFilters'));

    expect(searchParams(history)).toEqual({ rangeFrom: 'now-15m', rangeTo: 'now', source: 'otel' });
  });

  it('links each session with the frustration filters', async () => {
    respondWith();
    renderTab({
      search: '&withFrustration=true&frustrationTarget=%23pay&frustrationPage=%2Fcheckout',
    });

    const link = await screen.findByTestId('digitalExperienceSessionLink');
    const { searchParams: params } = new URL(link.getAttribute('href') ?? '', 'http://localhost');
    expect(Object.fromEntries(params)).toEqual(
      expect.objectContaining({
        withFrustration: 'true',
        frustrationTarget: '#pay',
        frustrationPage: '/checkout',
      })
    );
  });

  it('breaks the frustration of a session down by kind', async () => {
    respondWith({
      list: listResponse({
        sessions: [
          session({ frustration: { rageClicks: 2, deadClicks: 1, errorClicks: 0, total: 3 } }),
        ],
      }),
    });
    renderTab();

    const row = await screen.findByTestId('digitalExperienceSessionRow-session-1');
    const badge = within(row).getByTestId('digitalExperienceSessionFrustration');
    expect(badge).toHaveTextContent('3');

    fireEvent.mouseOver(badge);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('2 rage, 1 dead, 0 error clicks');
  });

  it('shows no frustration as a plain number', async () => {
    respondWith();
    renderTab();

    const row = await screen.findByTestId('digitalExperienceSessionRow-session-1');
    expect(
      within(row).queryByTestId('digitalExperienceSessionFrustration')
    ).not.toBeInTheDocument();
  });

  it('searches once typing pauses', async () => {
    respondWith();
    const history = renderTab();

    // An input event, as typing sends; a change event (on blur) searches at once.
    fireEvent.input(await screen.findByTestId('digitalExperienceSessionsSearch'), {
      target: { value: ' jane ' },
    });
    expect(searchParams(history).search).toBeUndefined();

    await waitFor(() => expect(searchParams(history).search).toBe('jane'));
  });

  it('sorts and pages through the URL', async () => {
    respondWith({ list: listResponse({ total: 60 }) });
    const history = renderTab();

    await screen.findByTestId('digitalExperienceSessionRow-session-1');
    const table = screen.getByTestId('digitalExperienceSessionsTable');
    fireEvent.click(within(table).getByRole('button', { name: /^Time/ }));
    expect(searchParams(history)).toEqual(
      expect.objectContaining({ sortField: 'duration_ms', sortDirection: 'asc' })
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId('pagination-button-1'));
    });
    expect(searchParams(history)).toEqual(
      expect.objectContaining({ sortField: 'duration_ms', page: '1' })
    );
  });

  it('turns the duration of a session with a replay into a button that opens its replay', async () => {
    respondWith({
      list: listResponse({
        sessions: [
          session({ sessionId: 'with-replay', durationMs: 200_000, hasReplay: true }),
          session({ sessionId: 'without-replay', hasReplay: false }),
          session({ sessionId: 'unknown-replay', hasReplay: null }),
        ],
        total: 3,
      }),
    });
    renderTab();

    await screen.findByTestId('digitalExperienceSessionsTable');
    const button = within(
      screen.getByTestId('digitalExperienceSessionRow-with-replay')
    ).getByTestId('digitalExperienceSessionPlayReplay');
    expect(button).toHaveAttribute('href', expect.stringContaining('/shop/sessions/with-replay?'));
    expect(button).toHaveAttribute('href', expect.stringContaining('focus=replay'));
    ['without-replay', 'unknown-replay'].forEach((id) => {
      expect(
        within(screen.getByTestId(`digitalExperienceSessionRow-${id}`)).queryByTestId(
          'digitalExperienceSessionPlayReplay'
        )
      ).not.toBeInTheDocument();
    });
  });

  it('shows the summary columns by default, and the others on request', async () => {
    respondWith({
      list: listResponse({
        sessions: [
          session({
            webVitals: { ...emptyWebVitals(), lcp: 4800 },
            bounced: true,
            hasReplay: true,
          }),
        ],
      }),
    });
    renderTab();

    const table = await screen.findByTestId('digitalExperienceSessionsTable');
    const headers = () =>
      within(table)
        .getAllByRole('columnheader')
        .map(({ textContent }) => textContent);
    // The last header is the column selector's.
    expect(headers()).toEqual([
      'Started',
      'Who',
      'Journey',
      'Time',
      'Experience',
      'Issues',
      'Replay',
      '',
    ]);
    expect(within(table).getByTestId('digitalExperienceSessionPlayReplay')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceColumnSelector')).toHaveAttribute(
      'aria-label',
      'Columns, 7 of 25 shown'
    );

    fireEvent.click(screen.getByTestId('digitalExperienceColumnSelector'));
    fireEvent.click(screen.getByTestId('digitalExperienceColumnSelectorOption-failedRequests'));
    fireEvent.click(screen.getByTestId('digitalExperienceColumnSelectorOption-environment'));
    fireEvent.click(screen.getByTestId('digitalExperienceColumnSelectorOption-location'));
    fireEvent.click(screen.getByTestId('digitalExperienceColumnSelectorOption-lcp'));
    fireEvent.click(screen.getByTestId('digitalExperienceColumnSelectorOption-clicks'));
    fireEvent.click(screen.getByTestId('digitalExperienceColumnSelectorOption-replay'));

    expect(headers()).toEqual([
      'Started',
      'Who',
      'Journey',
      'Time',
      'Experience',
      'Issues',
      'Clicks',
      'Failed requests',
      'Environment',
      'Country',
      'LCP',
      '',
    ]);
    const row = screen.getByTestId('digitalExperienceSessionRow-session-1');
    // Its own column, so no longer among the issues: the one count is the column's.
    expect(within(row).getAllByTestId('digitalExperienceSessionFailedRequests')).toHaveLength(1);
    expect(row).toHaveTextContent('production');
    expect(row).toHaveTextContent('Amsterdam, NL');
    expect(within(row).queryByTestId('digitalExperienceSessionPlayReplay')).not.toBeInTheDocument();
    expect(within(row).getByTestId('digitalExperienceWebVital-lcp')).toHaveAttribute(
      'data-rating',
      'poor'
    );
    // Per application, so another one's columns are its own.
    expect(
      JSON.parse(
        window.localStorage.getItem('xpack.digitalExperience.sessions.hiddenColumns.shop') ?? '[]'
      )
    ).not.toContain('location');
  });

  it('goes back to the first page when the time range changes', async () => {
    respondWith({ list: listResponse({ total: 60 }) });
    const history = renderTab({ search: '&page=2' });
    await screen.findByTestId('digitalExperienceSessionRow-session-1');

    mockTimeRange('now-24h');
    act(() => {
      history.push(`/shop/sessions?rangeFrom=now-24h&rangeTo=now&source=otel&page=2`);
    });

    await waitFor(() => expect(searchParams(history).page).toBeUndefined());
    expect(searchParams(history).rangeFrom).toBe('now-24h');
  });

  it('goes back to the first page when the environment changes', async () => {
    respondWith({ list: listResponse({ total: 60 }) });
    const history = renderTab({ search: '&page=2' });
    await screen.findByTestId('digitalExperienceSessionRow-session-1');

    act(() => {
      history.push(`/shop/sessions?${TIME_QUERY}&source=otel&environment=staging&page=2`);
    });

    await waitFor(() => expect(searchParams(history).page).toBeUndefined());
    expect(searchParams(history).environment).toBe('staging');
  });

  it('keeps the page that Back restores with an earlier time range', async () => {
    respondWith({ list: listResponse({ total: 60 }) });
    const history = renderTab({ search: '&page=2' });
    await screen.findByTestId('digitalExperienceSessionRow-session-1');

    // A new range resets the page, then Back returns to the old range on page 2.
    mockTimeRange('now-24h');
    act(() => {
      history.push(`/shop/sessions?rangeFrom=now-24h&rangeTo=now&source=otel&page=2`);
    });
    await waitFor(() => expect(searchParams(history).page).toBeUndefined());

    mockTimeRange('now-15m');
    act(() => {
      history.goBack();
    });

    await waitFor(() => expect(searchParams(history).rangeFrom).toBe('now-15m'));
    expect(searchParams(history).page).toBe('2');
  });

  // The run itself is healthy, so no other callout says it, and a deployment that turned
  // retention on to meet a policy is not meeting it.
  it('says old sessions are not being deleted when the last deletion failed', async () => {
    respondWith({
      sessionsStatus: status({
        retentionError: { message: 'security_exception', at: '2026-10-20T10:05:00.000Z' },
      }),
    });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsRetentionError')).toHaveTextContent(
      'Deleting them failed: security_exception'
    );
  });

  it('says sessions are not kept that far back when the range starts before then', async () => {
    mockTimeRange('now-10d');
    // The status answers for how far back the summaries go, from the weeks the task found.
    respondWith({ sessionsStatus: status({ retentionDays: 7 }) });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsRetention')).toHaveTextContent(
      /^Sessions are built from the last 7 days of data, so this time range may be missing sessions before .+\.$/
    );
  });

  it('says sessions are not kept that far back even when the list fails', async () => {
    mockTimeRange('now-60d');
    respondWith({ list: new Error('Gateway timeout') });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsError')).toBeInTheDocument();
    // The callout stands on the status, so a list that failed does not take it with it.
    expect(screen.getByTestId('digitalExperienceSessionsRetention')).toHaveTextContent(
      'Sessions are built from the last 30 days of data'
    );
  });

  it('shows the exit page of a visit that returns to an earlier page', async () => {
    respondWith({
      list: listResponse({
        sessions: [session({ journey: ['/', '/products'], entryPage: '/', exitPage: '/' })],
      }),
    });
    renderTab();

    const journey = await screen.findByTestId('digitalExperienceSessionJourney');
    expect(journey).toHaveTextContent('2 pages');
    fireEvent.click(journey);
    expect(
      screen
        .getAllByTestId('digitalExperienceSessionJourneyStep')
        .map(({ textContent }) => textContent)
    ).toEqual(['/', '/products', '/']);
  });

  it('explains how sessions get there when the range has none', async () => {
    respondWith({ list: listResponse({ sessions: [], total: 0 }) });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsEmpty')).toHaveTextContent(
      'session.id'
    );
  });

  it('says sessions are being built instead of showing none', async () => {
    respondWith({
      sessionsStatus: status({ rebuilding: true }),
      list: listResponse({ sessions: [], total: 0 }),
    });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsRebuilding')).toHaveTextContent(
      'Sessions are being built from up to 30 days of data'
    );
    expect(screen.queryByTestId('digitalExperienceSessionsEmpty')).not.toBeInTheDocument();
  });

  it('offers to clear the filters when none match', async () => {
    respondWith({ list: listResponse({ sessions: [], total: 0 }) });
    const history = renderTab({ search: '&os=Linux&withFailedRequests=true' });

    fireEvent.click(await screen.findByTestId('digitalExperienceSessionsNoMatchesClear'));

    expect(searchParams(history).os).toBeUndefined();
    expect(searchParams(history).withFailedRequests).toBeUndefined();
  });

  it('shows a failed list with a retry', async () => {
    respondWith({ list: new Error('Reading sessions requires the read index privilege') });
    renderTab();

    expect(await screen.findByTestId('digitalExperienceSessionsError')).toHaveTextContent(
      'Reading sessions requires the read index privilege'
    );
    respondWith();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsRetry'));

    expect(await screen.findByTestId('digitalExperienceSessionRow-session-1')).toBeInTheDocument();
  });
});

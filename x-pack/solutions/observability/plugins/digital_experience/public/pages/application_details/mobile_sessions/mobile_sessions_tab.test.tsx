/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createMemoryHistory } from 'history';
import { MemoryRouter } from 'react-router-dom';
import { Router } from '@kbn/shared-ux-router';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { MobileSessionListResponse } from '../../../../common/mobile/sessions';
import type { SessionsStatusResponse } from '../../../../common/sessions';
import { useSessionsStatus } from '../../../application/sessions_status_provider';
import { useApplicationLinks } from '../../../hooks/use_application_links';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useTimeRange } from '../../../hooks/use_time_range';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { MobileSessionsTab } from './mobile_sessions_tab';
import {
  useMobileSessions,
  useMobileSessionsHistogram,
  useResolvedMobileSessionsScope,
} from './hooks/use_mobile_sessions';
import {
  useMobileSessionsQuery,
  type MobileSessionsListState,
} from './hooks/use_mobile_sessions_query';

jest.mock('../../../hooks/use_kibana_services');
jest.mock('../../../hooks/use_time_range');
jest.mock('../../../hooks/use_application_links');
jest.mock('../../../application/sessions_status_provider');
jest.mock('../mobile_overview/mobile_toolbar', () => ({
  MobileToolbar: () => <div data-test-subj="mobileToolbarMock" />,
  useMobileFilterState: () => ({ isFiltered: false, clearFiltersButton: undefined }),
}));
jest.mock('./components/mobile_sessions_histogram', () => ({
  MobileSessionsHistogram: () => <div data-test-subj="mobileHistogramMock" />,
}));
jest.mock('./hooks/use_mobile_sessions');
jest.mock('./hooks/use_mobile_sessions_query', () => ({
  ...jest.requireActual('./hooks/use_mobile_sessions_query'),
  useMobileSessionsQuery: jest.fn(),
}));

const BASE_STATE: MobileSessionsListState = {
  experience: undefined,
  duration: undefined,
  minDurationMs: undefined,
  maxDurationMs: undefined,
  withCrashes: false,
  withFreezes: false,
  withErrors: false,
  withFailedRequests: false,
  includeBackground: false,
  selectedIssues: [],
  sortField: 'start_time',
  sortDirection: 'desc',
  page: 0,
  perPage: 25,
  hasActiveListFilters: false,
  urlQuery: {},
};

const SAMPLE_RESPONSE: MobileSessionListResponse = {
  sessions: [
    {
      experience: 'frustrated',
      sessionId: 'sess-crash-1234',
      serviceName: 'shop-ios',
      startTime: '2026-11-10T10:00:00.000Z',
      endTime: '2026-11-10T10:04:00.000Z',
      durationMs: 240_000,
      eventCount: 32,
      crashCount: 1,
      nativeCrashCount: 1,
      exceptionCount: 2,
      anrCount: 0,
      perceivedAnrCount: 0,
      hangCount: 1,
      coldStartAvgMs: 850,
      warmStartAvgMs: null,
      screenViewCount: 5,
      screenNames: ['Home', 'Checkout'],
      tapCount: 9,
      httpRequestCount: 6,
      failedRequestCount: 2,
      httpRequestAvgMs: 310,
      backgroundOnly: false,
      platform: 'ios',
      environment: 'production',
      cluster: null,
      kibanaUrl: null,
      user: 'ana@example.com',
      installationId: 'inst-abcdef12',
      release: '2.3.0',
      buildId: '230',
      deviceModel: 'iPhone15,2',
      deviceManufacturer: 'Apple',
      osName: 'iOS',
      osVersion: '18.1',
      connectionType: 'wifi',
      geo: { countryIso: 'NL', region: 'NH', city: 'Amsterdam' },
    },
  ],
  environments: ['production'],
  total: 1,
  page: 0,
  perPage: 25,
  filterOptions: {
    release: [],
    os: [],
    osVersion: [],
    device: [],
    network: [],
    country: [],
    screen: [],
  },
  kpis: {
    totalSessions: 25,
    totalUsers: 18,
    sessionsWithCrashes: 3,
    sessionsWithFreezes: 2,
    sessionsWithErrors: 5,
    sessionsWithFailedRequests: 4,
    previous: null,
    experienceCounts: { good: 12, tolerating: 8, frustrated: 5 },
    backgroundOnlyHidden: 6,
  },
  isPartial: false,
};

const renderTab = () =>
  render(
    <MemoryRouter>
      <I18nProvider>
        <EuiProvider>
          <MobileSessionsTab serviceName="shop-ios" />
        </EuiProvider>
      </I18nProvider>
    </MemoryRouter>
  );

describe('MobileSessionsTab', () => {
  const toggleIssue = jest.fn();
  const setExperience = jest.fn();
  const setIncludeBackground = jest.fn();
  const clearListFilters = jest.fn();
  const resetPage = jest.fn();
  const navigateToUrl = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useKibanaServices).mockReturnValue({
      uiSettings: createUiSettingsMock(),
      application: { navigateToUrl },
    } as unknown as ReturnType<typeof useKibanaServices>);
    jest.mocked(useTimeRange).mockReturnValue({
      timeRange: { rangeFrom: '2026-11-10T09:00:00.000Z', rangeTo: '2026-11-10T11:00:00.000Z' },
      setTimeRange: jest.fn(),
    } as unknown as ReturnType<typeof useTimeRange>);
    jest.mocked(useSessionsStatus).mockReturnValue({
      status: undefined,
    } as unknown as ReturnType<typeof useSessionsStatus>);
    jest.mocked(useApplicationLinks).mockReturnValue({
      sessionHref: (sessionId: string) => `/app/digital_experience/shop-ios/sessions/${sessionId}`,
    } as unknown as ReturnType<typeof useApplicationLinks>);
    jest.mocked(useMobileSessionsQuery).mockReturnValue({
      state: BASE_STATE,
      setDuration: jest.fn(),
      setExperience,
      toggleIssue,
      clearIssues: jest.fn(),
      setIncludeBackground,
      setSort: jest.fn(),
      setPage: jest.fn(),
      resetPage,
      setPerPage: jest.fn(),
      clearListFilters,
    });
    jest.mocked(useResolvedMobileSessionsScope).mockReturnValue({
      resolvedQuery: {
        start: '2026-11-10T09:00:00.000Z',
        end: '2026-11-10T11:00:00.000Z',
      },
      scopeKey: 'scope-1',
      filtersKey: 'filters-1',
    });
    jest.mocked(useMobileSessions).mockReturnValue({
      data: SAMPLE_RESPONSE,
      isLoading: false,
      error: undefined,
      updatedAt: Date.now(),
      refresh: jest.fn(),
    });
    jest.mocked(useMobileSessionsHistogram).mockReturnValue({
      histogram: undefined,
      isLoading: false,
      error: undefined,
      refresh: jest.fn(),
    });
  });

  describe('summaries notices', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const HEALTHY_STATUS = {
      installed: true,
      disabled: false,
      health: 'healthy',
      rebuilding: false,
      apiKeyInvalid: false,
      retentionDays: 30,
      canEnable: false,
      canManage: false,
      autoEnable: false,
      setUpBlocker: null,
    } as unknown as SessionsStatusResponse;

    const withHealthySummaries = ({ startedDaysAgo }: { startedDaysAgo: number }) => {
      jest.mocked(useSessionsStatus).mockReturnValue({
        status: HEALTHY_STATUS,
        enable: jest.fn(),
        enabling: false,
        enableError: undefined,
      } as unknown as ReturnType<typeof useSessionsStatus>);
      jest.mocked(useResolvedMobileSessionsScope).mockReturnValue({
        resolvedQuery: {
          start: new Date(Date.now() - startedDaysAgo * DAY_MS).toISOString(),
          end: new Date().toISOString(),
        },
        scopeKey: 'scope-1',
        filtersKey: 'filters-1',
      });
    };

    it('warns that a relative range reaches back past the summaries', () => {
      // The URL holds `now-90d`, which `Date.parse` can't read: the resolved window is what counts.
      jest.mocked(useTimeRange).mockReturnValue({
        timeRange: { rangeFrom: 'now-90d', rangeTo: 'now' },
        setTimeRange: jest.fn(),
      } as unknown as ReturnType<typeof useTimeRange>);
      withHealthySummaries({ startedDaysAgo: 90 });

      renderTab();

      expect(screen.getByTestId('digitalExperienceSessionsRetention')).toBeInTheDocument();
    });

    it('does not warn when the range is within the summaries', () => {
      jest.mocked(useTimeRange).mockReturnValue({
        timeRange: { rangeFrom: 'now-7d', rangeTo: 'now' },
        setTimeRange: jest.fn(),
      } as unknown as ReturnType<typeof useTimeRange>);
      withHealthySummaries({ startedDaysAgo: 7 });

      renderTab();

      expect(screen.queryByTestId('digitalExperienceSessionsRetention')).not.toBeInTheDocument();
    });

    it('says there is nothing to compare with when the KPIs have no previous period', () => {
      withHealthySummaries({ startedDaysAgo: 7 });

      renderTab();

      expect(
        screen.getByTestId('digitalExperienceMobileSummariesNoComparison')
      ).toBeInTheDocument();
    });

    it('does not when the KPIs have a previous period', () => {
      withHealthySummaries({ startedDaysAgo: 7 });
      jest.mocked(useMobileSessions).mockReturnValue({
        data: {
          ...SAMPLE_RESPONSE,
          kpis: {
            ...SAMPLE_RESPONSE.kpis,
            previous: {
              totalSessions: 20,
              totalUsers: 15,
              sessionsWithCrashes: 2,
              sessionsWithFreezes: 1,
              sessionsWithErrors: 4,
              sessionsWithFailedRequests: 3,
            },
          },
        },
        isLoading: false,
        error: undefined,
        updatedAt: Date.now(),
        refresh: jest.fn(),
      });

      renderTab();

      expect(
        screen.queryByTestId('digitalExperienceMobileSummariesNoComparison')
      ).not.toBeInTheDocument();
    });
  });

  describe('experience', () => {
    it('shows each session with its rating', () => {
      renderTab();

      expect(
        screen.getByTestId('digitalExperienceMobileSessionExperience-frustrated')
      ).toHaveTextContent('Frustrated');
    });

    it('filters by rating, with the number of sessions of each', () => {
      renderTab();
      const select = screen.getByTestId('digitalExperienceMobileSessionsExperience');

      expect(
        within(select)
          .getAllByRole('option')
          .map((option) => option.textContent)
      ).toEqual(['Any experience', 'Good (12)', 'Tolerating (8)', 'Frustrated (5)']);

      fireEvent.change(select, { target: { value: 'frustrated' } });
      expect(setExperience).toHaveBeenCalledWith('frustrated');

      fireEvent.change(select, { target: { value: '' } });
      expect(setExperience).toHaveBeenLastCalledWith(undefined);
    });

    it('shows the rating the list is filtered to', () => {
      jest.mocked(useMobileSessionsQuery).mockReturnValue({
        state: { ...BASE_STATE, experience: 'tolerating', hasActiveListFilters: true },
        setDuration: jest.fn(),
        setExperience,
        toggleIssue,
        clearIssues: jest.fn(),
        setIncludeBackground,
        setSort: jest.fn(),
        setPage: jest.fn(),
        resetPage,
        setPerPage: jest.fn(),
        clearListFilters,
      });

      renderTab();

      expect(screen.getByTestId('digitalExperienceMobileSessionsExperience')).toHaveValue(
        'tolerating'
      );
    });
  });

  describe('table', () => {
    const HIDDEN_COLUMNS_KEY = 'xpack.digitalExperience.mobileSessions.hiddenColumns';

    afterEach(() => {
      localStorage.removeItem(HIDDEN_COLUMNS_KEY);
      jest.restoreAllMocks();
    });

    it('shows a long build ID short, with the whole of it in the tooltip, and a short one as sent', () => {
      const HASH = '7b7e3957dc873c0e28437209c8204939dab99efbfdbf9d6dbf98029139e1b4d4';
      jest.mocked(useMobileSessions).mockReturnValue({
        data: {
          ...SAMPLE_RESPONSE,
          sessions: [
            { ...SAMPLE_RESPONSE.sessions[0], buildId: HASH },
            { ...SAMPLE_RESPONSE.sessions[0], sessionId: 'sess-short-build', buildId: '230' },
          ],
        },
        isLoading: false,
        error: undefined,
        updatedAt: Date.now(),
        refresh: jest.fn(),
      });

      renderTab();

      const long = screen.getByTestId('digitalExperienceMobileSessionRow-sess-crash-1234');
      expect(long).toHaveTextContent('v2.3.0 (7b7e3957)');
      expect(long).not.toHaveTextContent(HASH);
      expect(within(long).getByTitle(new RegExp(HASH))).toBeInTheDocument();
      expect(
        screen.getByTestId('digitalExperienceMobileSessionRow-sess-short-build')
      ).toHaveTextContent('v2.3.0 (230)');
    });

    it('shows the issues, duration and screens columns until the user picks others', () => {
      renderTab();

      expect(screen.getByText('Issues')).toBeInTheDocument();
      expect(screen.getByText('Experience')).toBeInTheDocument();
      expect(screen.getByText('Duration')).toBeInTheDocument();
      expect(screen.queryByText('Install ID')).not.toBeInTheDocument();
    });

    it('keeps the columns the user hid, and shows the ones that were not hidden', () => {
      // The hidden ones are stored, so a column added later shows up for a user who customized.
      localStorage.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify(['issues']));

      renderTab();

      expect(screen.queryByText('Issues')).not.toBeInTheDocument();
      expect(screen.getByText('Install ID')).toBeInTheDocument();
    });

    it('opens the session in a new tab on a Shift, Ctrl or Cmd click, not in the app', () => {
      const open = jest.spyOn(window, 'open').mockReturnValue(null);
      renderTab();

      fireEvent.click(screen.getByTestId('digitalExperienceMobileSessionRow-sess-crash-1234'), {
        shiftKey: true,
      });

      expect(open).toHaveBeenCalledWith(
        '/app/digital_experience/shop-ios/sessions/sess-crash-1234',
        '_blank',
        'noopener,noreferrer'
      );
      expect(navigateToUrl).not.toHaveBeenCalled();
    });
  });

  it('keeps the checkbox and help icon of an issue tile out of a button', () => {
    const { container } = renderTab();

    // A panel with `onClick` is a button, and a button around a checkbox, a label and a help icon
    // is invalid HTML that a screen reader reads as one control.
    const tile = screen.getByTestId('digitalExperienceMobileSessionsTile-freezes');
    expect(tile.tagName).toBe('DIV');
    expect(container.querySelectorAll('button input, button label')).toHaveLength(0);
    expect(screen.getByRole('checkbox', { name: 'With ANR / hang' })).not.toBeChecked();
  });

  it('shows how the tiles moved against the previous period, as the web tiles do', () => {
    jest.mocked(useMobileSessions).mockReturnValue({
      data: {
        ...SAMPLE_RESPONSE,
        kpis: {
          ...SAMPLE_RESPONSE.kpis,
          previous: {
            totalSessions: 20,
            totalUsers: 15,
            sessionsWithCrashes: 2,
            sessionsWithFreezes: 2,
            sessionsWithErrors: 5,
            sessionsWithFailedRequests: 4,
          },
        },
      },
      isLoading: false,
      error: undefined,
      updatedAt: Date.now(),
      refresh: jest.fn(),
    });

    renderTab();

    // 25 sessions against 20, and 3 of 25 crashed (12%) against 2 of 20 (10%).
    expect(screen.getByTestId('digitalExperienceMobileSessionsTileChange-total')).toHaveTextContent(
      '+25%'
    );
    expect(
      screen.getByTestId('digitalExperienceMobileSessionsTileChange-crashes')
    ).toHaveTextContent('+2 pts');
  });

  it('renders mobile triage KPIs (with distinct install users), hidden background count, and session row', () => {
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileSessionsUsers')).toHaveTextContent(
      '18 users'
    );
    expect(screen.getByTestId('digitalExperienceMobileSessionsBackgroundHidden')).toHaveTextContent(
      '6 hidden'
    );
    expect(
      screen.getByTestId('digitalExperienceMobileSessionRow-sess-crash-1234')
    ).toHaveTextContent('ana@example.com');
    expect(
      screen.getByTestId('digitalExperienceMobileSessionRow-sess-crash-1234')
    ).toHaveTextContent('1 crash');
    expect(
      screen.getByTestId('digitalExperienceMobileSessionRow-sess-crash-1234')
    ).toHaveTextContent('1 hang');
  });

  it('toggles issue filters and background-only sessions', () => {
    renderTab();

    // The tile's label stretches over it, so the checkbox is what a click on the tile reaches.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Crashed' }));
    expect(toggleIssue).toHaveBeenCalledWith('crashes');

    fireEvent.click(screen.getByTestId('digitalExperienceMobileSessionsIncludeBackground'));
    expect(setIncludeBackground).toHaveBeenCalledWith(true);
  });

  it('shows filtered empty prompt with reset action when no sessions match', () => {
    jest.mocked(useMobileSessionsQuery).mockReturnValue({
      state: {
        ...BASE_STATE,
        withCrashes: true,
        selectedIssues: ['crashes'],
        hasActiveListFilters: true,
      },
      setDuration: jest.fn(),
      setExperience,
      toggleIssue,
      clearIssues: jest.fn(),
      setIncludeBackground,
      setSort: jest.fn(),
      setPage: jest.fn(),
      resetPage,
      setPerPage: jest.fn(),
      clearListFilters,
    });
    jest.mocked(useMobileSessions).mockReturnValue({
      data: { ...SAMPLE_RESPONSE, sessions: [], total: 0 },
      isLoading: false,
      error: undefined,
      updatedAt: Date.now(),
      refresh: jest.fn(),
    });

    renderTab();

    fireEvent.click(screen.getByTestId('digitalExperienceMobileSessionsResetFilters'));
    expect(clearListFilters).toHaveBeenCalled();
  });

  it('navigates in-app via application.navigateToUrl on row click and resets page on scope change', () => {
    jest.mocked(useMobileSessionsQuery).mockReturnValue({
      state: { ...BASE_STATE, page: 2 },
      setDuration: jest.fn(),
      setExperience,
      toggleIssue,
      clearIssues: jest.fn(),
      setIncludeBackground,
      setSort: jest.fn(),
      setPage: jest.fn(),
      resetPage,
      setPerPage: jest.fn(),
      clearListFilters,
    });

    const history = createMemoryHistory({ initialEntries: ['/shop-ios/sessions?page=2'] });
    const { rerender } = render(
      <Router history={history}>
        <I18nProvider>
          <EuiProvider>
            <MobileSessionsTab serviceName="shop-ios" />
          </EuiProvider>
        </I18nProvider>
      </Router>
    );

    fireEvent.click(screen.getByTestId('digitalExperienceMobileSessionRow-sess-crash-1234'));
    expect(navigateToUrl).toHaveBeenCalledWith(
      '/app/digital_experience/shop-ios/sessions/sess-crash-1234'
    );

    act(() => {
      history.push('/shop-ios/sessions?page=2&environment=staging');
    });
    jest.mocked(useResolvedMobileSessionsScope).mockReturnValue({
      resolvedQuery: {
        start: '2026-11-10T10:00:00.000Z',
        end: '2026-11-10T11:00:00.000Z',
      },
      scopeKey: 'scope-2',
      filtersKey: 'filters-2',
    });

    rerender(
      <Router history={history}>
        <I18nProvider>
          <EuiProvider>
            <MobileSessionsTab serviceName="shop-ios" />
          </EuiProvider>
        </I18nProvider>
      </Router>
    );

    expect(resetPage).toHaveBeenCalledTimes(1);
  });
});

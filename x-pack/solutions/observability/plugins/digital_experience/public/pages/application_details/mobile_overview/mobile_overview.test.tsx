/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { encode } from '@kbn/rison';
import { FILTERS_PARAM_MAX_LENGTH } from '../../../../common/filters_param';
import { mobileFiltersParam, type MobileFilters } from '../../../../common/mobile/mobile_filters';
import type { MobileFilterOptions, MobileKpisResponse } from '../../../../common/types/mobile';
import { EnvironmentFilter } from '../../../components/environment_filter';
import { MultiFacetFilter } from '../../../components/multi_facet_filter';
import { useSessionsStatus } from '../../../application/sessions_status_provider';
import { useApiClient } from '../../../hooks/use_api_client';
import { useDigitalExperienceParams } from '../../../hooks/use_digital_experience_params';
import { useEnvironment } from '../../../hooks/use_environment';
import { createFormatters, useFormatters } from '../../../hooks/use_formatters';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { MobileOverview } from './mobile_overview';
import { ReleaseHealth } from './release_health/release_health';
import { useMobileRendering } from './performance/use_mobile_rendering';
import { useMobileViews } from './views/use_mobile_views';
import { useMobileAppStarts, type MobileAppStartsState } from './performance/use_mobile_app_starts';
import { useMobileReleases, type MobileReleasesState } from './release_health/use_mobile_releases';
import { useMobileCrashRate, type MobileCrashRateState } from './stability/use_mobile_crash_rate';
import {
  useMobileFreezeRates,
  type MobileFreezeRatesState,
} from './stability/use_mobile_freeze_rates';
import { useMobileFreezes, type MobileFreezesState } from './stability/use_mobile_freezes';
import { useMobileKpis } from './use_mobile_kpis';
import { useMobileFilterOptions, type MobileFilterOptionsState } from './use_mobile_filter_options';

jest.mock('./release_health/use_mobile_releases');
jest.mock('./use_mobile_filter_options');
jest.mock('./stability/use_mobile_crash_rate');
jest.mock('./performance/use_mobile_app_starts');
jest.mock('./performance/use_mobile_rendering');
jest.mock('./views/use_mobile_views');
jest.mock('./stability/use_mobile_freezes');
jest.mock('./stability/use_mobile_freeze_rates');
jest.mock('./release_health/release_health', () => ({
  ReleaseHealth: jest.fn(() => <div data-test-subj="digitalExperienceMobileReleaseHealth" />),
}));
jest.mock('../../../application/sessions_status_provider');
jest.mock('../../../hooks/use_api_client');
jest.mock('../../../hooks/use_digital_experience_params');
jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_formatters', () => ({
  ...jest.requireActual('../../../hooks/use_formatters'),
  useFormatters: jest.fn(),
}));
jest.mock('../otel_overview/components/overview_search_bar', () => ({
  OverviewSearchBar: () => <div data-test-subj="kueryBar" />,
}));
jest.mock('../../../hooks/use_kibana_services', () => ({
  useKibanaServices: () => ({ notifications: { toasts: { addWarning: jest.fn() } } }),
}));
jest.mock('../../../hooks/use_time_range');
jest.mock('../../../hooks/use_update_url_query');
jest.mock('../../../components/time_range_picker', () => ({
  TimeRangePicker: ({ onRefresh }: { onRefresh: () => void }) => (
    <button data-test-subj="timeRangeRefresh" onClick={onRefresh} />
  ),
}));
jest.mock('../../../components/environment_filter', () => ({
  ...jest.requireActual('../../../components/environment_filter'),
  EnvironmentFilter: jest.fn(() => null),
}));
jest.mock('../../../components/multi_facet_filter', () => ({
  ...jest.requireActual('../../../components/multi_facet_filter'),
  MultiFacetFilter: jest.fn(() => null),
}));

const KPIS: MobileKpisResponse = {
  hasData: true,
  isPartial: false,
  sessions: { value: 12, previous: 10, delta: 2 },
  users: { value: 4, previous: 4, delta: 0 },
  crashRate: { value: 0.005, previous: 0.015, delta: -0.01 },
  crashFreeSessions: { value: 0.995, previous: 0.985, delta: 0.01 },
  crashFreeUsers: { value: 0.975, previous: 0.99, delta: -0.015 },
  experienceScore: { value: 0.85, previous: 0.8, delta: 0.05 },
  experienceCounts: { good: 160, tolerating: 20, frustrated: 20 },
  errorRate: { value: 0.5, previous: 0.25, delta: 0.25 },
  failedHttpRequests: { value: 0.04, previous: 0.02, delta: 0.02 },
  requestLatency: { value: 350, previous: 500, delta: -150 },
  coldStart: { value: 2000, previous: 1500, delta: 500, count: 3, previousCount: 2 },
  warmStart: { value: 400, previous: null, delta: null, count: 2, previousCount: 0 },
  platforms: ['android', 'ios'],
  framework: null,
  environments: ['production'],
};

const FILTER_OPTIONS: MobileFilterOptions = {
  release: [
    { key: '2.0.0', count: 8 },
    { key: '1.9.0', count: 4 },
  ],
  os: [
    { key: 'iOS', count: 6 },
    { key: 'iPadOS', count: 2 },
    { key: 'Android', count: 4 },
  ],
  osVersion: [{ key: 'iOS 18', count: 6 }],
  device: [{ key: 'iPhone15,2', count: 6 }],
  network: [{ key: 'wifi', count: 10 }],
  country: [{ key: 'ES', count: 3 }],
  screen: [],
};

const fetch = jest.fn();
const refreshFilterOptions = jest.fn();

const mockFilterOptions = (state: Partial<MobileFilterOptionsState> = {}) =>
  jest.mocked(useMobileFilterOptions).mockReturnValue({
    options: FILTER_OPTIONS,
    isLoading: false,
    refresh: refreshFilterOptions,
    ...state,
  });
const updateUrlQuery = jest.fn();
const refreshSessionsStatus = jest.fn();

const include = (...values: string[]) => values.map((value) => ({ value, exclude: false }));

const mockParams = ({
  filters = {},
  mobileFilters = mobileFiltersParam.encode(filters),
  compare,
}: { filters?: MobileFilters; mobileFilters?: string; compare?: 'true' } = {}) =>
  jest.mocked(useDigitalExperienceParams).mockReturnValue({
    path: { serviceName: 'shop-mobile' },
    query: {
      source: 'otel',
      applicationType: 'mobile',
      mobileFilters,
      compare,
    },
  } as unknown as ReturnType<typeof useDigitalExperienceParams>);

const filterProps = (testSubj: string) =>
  jest
    .mocked(MultiFacetFilter)
    .mock.calls.map(([props]) => props)
    .filter((props) => props['data-test-subj'] === testSubj)
    .pop();

const Wrapper = ({ children }: { children: React.ReactNode }) => (
  <I18nProvider>
    <EuiProvider>{children}</EuiProvider>
  </I18nProvider>
);

// The page fetches the KPIs and hands them to the Overview, as this does.
const RELEASES_STATE: MobileReleasesState = {
  releases: undefined,
  isLoading: true,
  error: undefined,
  refresh: jest.fn(),
};

const CRASH_RATE_STATE: MobileCrashRateState = {
  crashRate: undefined,
  isLoading: true,
  error: undefined,
  refresh: jest.fn(),
};

const APP_STARTS_STATE: MobileAppStartsState = {
  appStarts: undefined,
  isLoading: true,
  error: undefined,
  refresh: jest.fn(),
};

const FREEZES_STATE: MobileFreezesState = {
  freezes: undefined,
  isLoading: true,
  error: undefined,
  refresh: jest.fn(),
};

const FREEZE_RATES_STATE: MobileFreezeRatesState = {
  freezeRates: undefined,
  isLoading: true,
  error: undefined,
  refresh: jest.fn(),
};

const Overview = () => (
  <MobileOverview serviceName="shop-mobile" kpisState={useMobileKpis('shop-mobile')} />
);

const renderPage = () => render(<Overview />, { wrapper: Wrapper });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useMobileReleases).mockReturnValue(RELEASES_STATE);
  jest.mocked(useMobileCrashRate).mockReturnValue(CRASH_RATE_STATE);
  jest.mocked(useMobileAppStarts).mockReturnValue(APP_STARTS_STATE);
  jest.mocked(useMobileRendering).mockReturnValue({
    rendering: undefined,
    isLoading: false,
    error: undefined,
    refresh: jest.fn(),
  });
  jest.mocked(useMobileViews).mockReturnValue({
    views: {
      byUsage: [],
      byErrors: [],
      slowest: [],
      crashes: [],
      isPartial: false,
      failedTables: [],
    },
    isLoading: false,
    error: undefined,
    refresh: jest.fn(),
  });
  jest.mocked(useMobileFreezes).mockReturnValue(FREEZES_STATE);
  jest.mocked(useMobileFreezeRates).mockReturnValue(FREEZE_RATES_STATE);
  fetch.mockResolvedValue(KPIS);
  mockFilterOptions();
  jest
    .mocked(useApiClient)
    .mockReturnValue({ fetch } as unknown as ReturnType<typeof useApiClient>);
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom: '2021-01-18T12:00:00.000Z', rangeTo: '2021-01-18T13:00:00.000Z' },
    isTimeRangeInUrl: true,
    setTimeRange: jest.fn(),
  });
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: undefined, setEnvironment: jest.fn() });
  jest.mocked(useFormatters).mockReturnValue(createFormatters(createUiSettingsMock()));
  jest.mocked(useUpdateUrlQuery).mockReturnValue(updateUrlQuery);
  jest.mocked(useSessionsStatus).mockReturnValue({
    status: { mobile: { installed: true, rebuilding: true, retentionDays: 30 } },
    refresh: refreshSessionsStatus,
    enable: jest.fn(),
    enabling: false,
    enableError: undefined,
  } as unknown as ReturnType<typeof useSessionsStatus>);
  mockParams();
});

/** The default status has the summaries being built; this one has them built and healthy. */
const mockBuiltSummaries = (retentionDays = 30) =>
  jest.mocked(useSessionsStatus).mockReturnValue({
    status: {
      mobile: {
        installed: true,
        rebuilding: false,
        disabled: false,
        apiKeyInvalid: false,
        health: 'healthy',
        retentionDays,
      },
    },
    refresh: refreshSessionsStatus,
    enable: jest.fn(),
    enabling: false,
    enableError: undefined,
  } as unknown as ReturnType<typeof useSessionsStatus>);

describe('MobileOverview', () => {
  it('explains what the mobile summaries cannot show', async () => {
    renderPage();

    expect(
      await screen.findByTestId('digitalExperienceMobileSummariesRebuilding')
    ).toBeInTheDocument();
  });

  it('shows the KPIs in order, with two-decimal crash and crash-free percentages', async () => {
    renderPage();

    expect(await screen.findByTestId('digitalExperienceMobileKpiSessionsValue')).toHaveTextContent(
      '12'
    );
    expect(screen.getByTestId('digitalExperienceMobileKpiUsersValue')).toHaveTextContent('4');
    expect(screen.getByTestId('digitalExperienceMobileKpiCrashRateValue')).toHaveTextContent(
      '0.50%'
    );
    expect(
      screen.getByTestId('digitalExperienceMobileKpiCrashFreeSessionsValue')
    ).toHaveTextContent('99.50%');
    expect(screen.getByTestId('digitalExperienceMobileKpiCrashFreeUsersValue')).toHaveTextContent(
      '97.50%'
    );
    expect(screen.getByTestId('digitalExperienceMobileKpiExperienceScoreValue')).toHaveTextContent(
      '0.85'
    );
    expect(screen.getByTestId('digitalExperienceMobileKpiExperienceScoreCounts')).toHaveTextContent(
      '20 frustrated · 20 tolerating · 160 good'
    );
    expect(screen.getByTestId('digitalExperienceMobileKpiErrorRateValue')).toHaveTextContent(
      '0.50'
    );
    expect(
      screen.getByTestId('digitalExperienceMobileKpiFailedHttpRequestsValue')
    ).toHaveTextContent('4.00%');
    expect(screen.getByTestId('digitalExperienceMobileKpiRequestLatencyValue')).toHaveTextContent(
      '350 ms'
    );
    expect(
      Array.from(
        screen
          .getByTestId('digitalExperienceMobileKpis')
          .querySelectorAll('[data-test-subj$="Value"]'),
        (value) => value.getAttribute('data-test-subj')
      )
    ).toEqual([
      'digitalExperienceMobileKpiExperienceScoreValue',
      'digitalExperienceMobileKpiSessionsValue',
      'digitalExperienceMobileKpiUsersValue',
      'digitalExperienceMobileKpiCrashRateValue',
      'digitalExperienceMobileKpiCrashFreeSessionsValue',
      'digitalExperienceMobileKpiCrashFreeUsersValue',
      'digitalExperienceMobileKpiErrorRateValue',
      'digitalExperienceMobileKpiFailedHttpRequestsValue',
      'digitalExperienceMobileKpiRequestLatencyValue',
      'digitalExperienceMobileKpiColdStartValue',
      'digitalExperienceMobileKpiWarmStartValue',
    ]);
  });

  it('explains the mobile rating rule with the 5 s cold start limit in the Session Apdex info', async () => {
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    fireEvent.click(screen.getByTestId('digitalExperienceExperienceScoreInfo'));

    const content = await screen.findByTestId('digitalExperienceExperienceScoreInfoContent');
    expect(content).toHaveTextContent(/Frustrated: a crash, a perceived ANR or a hang/);
    expect(content).toHaveTextContent(/average cold start above 5 s/);
  });

  it('explains what counts as a crash and how users are counted in the crash KPI tooltips', async () => {
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    fireEvent.mouseOver(screen.getByTestId('digitalExperienceMobileKpiCrashRateHint'));
    expect(
      await screen.findByText(
        /ANRs, hangs, handled exceptions and fatal JavaScript errors are not counted as crashes\./
      )
    ).toBeInTheDocument();

    fireEvent.mouseOver(screen.getByTestId('digitalExperienceMobileKpiCrashFreeUsersHint'));
    expect(
      await screen.findByText(
        /Share of distinct app installations \(app\.installation\.id\) without a native crash/
      )
    ).toBeInTheDocument();
  });

  it.each([
    ['explains a comparison the summaries cannot cover', null, true],
    ['says nothing of a comparison the summaries cover', 10, false],
  ])('%s', async (_title, previous, explains) => {
    // The fixed range of these tests is years back: summaries that reach that far leave the
    // comparison as the only thing there is to explain.
    mockBuiltSummaries(100 * 365);
    mockParams({ compare: 'true' });
    fetch.mockResolvedValue({ ...KPIS, sessions: { value: 12, previous, delta: null } });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    expect(screen.queryByTestId('digitalExperienceMobileSummariesNoComparison') !== null).toBe(
      explains
    );
  });

  it('shows the average cold and warm start, and the starts each is based on in its tooltip', async () => {
    mockParams({ compare: 'true' });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    expect(screen.getByTestId('digitalExperienceMobileKpiColdStartValue')).toHaveTextContent(
      '2.00 s'
    );
    // Slower is worse
    expect(screen.getByTestId('digitalExperienceMobileKpiColdStartChange')).toHaveTextContent(
      '+33.3%'
    );
    expect(screen.getByTestId('digitalExperienceMobileKpiWarmStartValue')).toHaveTextContent(
      '400 ms'
    );

    fireEvent.mouseOver(screen.getByTestId('digitalExperienceMobileKpiColdStartHint'));
    // With Compare on, the starts of the previous period too, so a change on a few reads as such
    expect(
      await screen.findByText(/Based on 3 cold starts, and 2 cold starts in the previous period\./)
    ).toBeInTheDocument();
    fireEvent.mouseOver(screen.getByTestId('digitalExperienceMobileKpiWarmStartHint'));
    expect(
      await screen.findByText(/Based on 2 warm starts, and 0 warm starts in the previous period\./)
    ).toBeInTheDocument();
  });

  it('reads "No data" on the app start tiles when no start of their type counts', async () => {
    const none = { value: null, previous: null, delta: null, count: 0, previousCount: 0 };
    fetch.mockResolvedValue({ ...KPIS, coldStart: none, warmStart: none });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    ['ColdStart', 'WarmStart'].forEach((kpi) =>
      expect(screen.getByTestId(`digitalExperienceMobileKpi${kpi}Value`)).toHaveTextContent(
        'No data'
      )
    );
    fireEvent.mouseOver(screen.getByTestId('digitalExperienceMobileKpiColdStartHint'));
    expect(
      await screen.findByText(
        /No cold starts of 60 seconds or less in the time range and filters\./
      )
    ).toBeInTheDocument();
  });

  it('shows no placeholder sections until the sibling issues fill them', async () => {
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    expect(screen.queryByText('Not enough data')).toBeNull();
    expect(screen.queryByText('Coming soon')).toBeNull();
    expect(
      document.querySelector('[data-test-subj^="digitalExperienceMobileSection-"]')
    ).toBeNull();
  });

  it('leaves Open in Discover to the page header, out of the KPI row', async () => {
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    expect(screen.queryByText('Open in Discover')).toBeNull();
  });

  it("warns that the values may be missing data when the user can't read every index", async () => {
    fetch.mockResolvedValue({ ...KPIS, isPartial: true });
    renderPage();

    expect(
      await screen.findByTestId('digitalExperienceMobileKpisPartialAccess')
    ).toBeInTheDocument();
  });

  it('asks to check the access, not to instrument the app, when nothing readable matched', async () => {
    fetch.mockResolvedValue({ ...KPIS, hasData: false, isPartial: true });
    renderPage();

    expect(await screen.findByTestId('digitalExperienceMobileUnreadableData')).toHaveTextContent(
      'No mobile data for this application in the indices you can read'
    );
    expect(screen.queryByTestId('digitalExperienceMobileEmpty')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileAndroidDocsLink')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileKpisPartialAccess')).toBeNull();
    expect(screen.getByTestId('digitalExperienceMobileUnreadableData')).not.toHaveTextContent(
      'Nothing matched the filters'
    );
    expect(screen.queryByTestId('digitalExperienceMobileClearFilters')).toBeNull();
  });

  it('names both the filters and the access when nothing readable matched the filters', async () => {
    mockParams({ filters: { release: include('9.9.9') } });
    fetch.mockResolvedValue({ ...KPIS, hasData: false, isPartial: true });
    renderPage();

    expect(await screen.findByTestId('digitalExperienceMobileUnreadableData')).toHaveTextContent(
      'Nothing matched the filters in the indices you can read. Change the filters'
    );
  });

  it('hides the empty prompt while the KPIs of new filters load', async () => {
    mockParams({ filters: { release: include('9.9.9') } });
    fetch.mockResolvedValue({ ...KPIS, hasData: false, isPartial: true });
    const { rerender } = renderPage();
    await screen.findByTestId('digitalExperienceMobileUnreadableData');

    fetch.mockReturnValue(new Promise(() => {}));
    mockParams({ filters: { release: include('2.0.0') } });
    rerender(<Overview />);

    await waitFor(() =>
      expect(screen.queryByTestId('digitalExperienceMobileUnreadableData')).toBeNull()
    );
  });

  it('shows no access warning when the user reads every index', async () => {
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpiSessionsValue');

    expect(screen.queryByTestId('digitalExperienceMobileKpisPartialAccess')).toBeNull();
  });

  it('queries the KPIs with the filters from the URL', async () => {
    const filters = { os: include('iPadOS'), release: include('2.0.0') };
    mockParams({ filters });
    renderPage();

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        'GET /internal/digital_experience/mobile_applications/{serviceName}/kpis',
        expect.objectContaining({
          params: {
            path: { serviceName: 'shop-mobile' },
            query: expect.objectContaining({ filters: mobileFiltersParam.encode(filters) }),
          },
        })
      )
    );
  });

  it("selects the URL's values, and lists each filter's options of the sessions", async () => {
    mockParams({ filters: { release: include('0.9.0') } });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    expect(useMobileFilterOptions).toHaveBeenCalledWith('shop-mobile');
    expect(filterProps('digitalExperienceMobileFilter-release')).toMatchObject({
      buckets: FILTER_OPTIONS.release,
      values: include('0.9.0'),
    });
    expect(filterProps('digitalExperienceMobileFilter-os')).toMatchObject({
      buckets: FILTER_OPTIONS.os,
      values: [],
    });
    expect(filterProps('digitalExperienceMobileFilter-osVersion')?.buckets).toEqual(
      FILTER_OPTIONS.osVersion
    );
    expect(filterProps('digitalExperienceMobileFilter-device')?.buckets).toEqual(
      FILTER_OPTIONS.device
    );
    expect(filterProps('digitalExperienceMobileFilter-network')?.buckets).toEqual(
      FILTER_OPTIONS.network
    );
    expect(filterProps('digitalExperienceMobileFilter-country')?.buckets).toEqual(
      FILTER_OPTIONS.country
    );
  });

  it('loads the filters while their options load', async () => {
    mockFilterOptions({ options: undefined, isLoading: true });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    expect(filterProps('digitalExperienceMobileFilter-release')).toMatchObject({
      buckets: [],
      isLoading: true,
    });
  });

  it('says the filters have no values when their options fail, with a retry for them alone', async () => {
    mockFilterOptions({
      options: undefined,
      error: Object.assign(new Error('Internal Server Error'), {
        body: { message: 'Request timed out' },
      }),
    });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    const callout = screen.getByTestId('digitalExperienceMobileFilterOptionsError');
    expect(callout).toHaveTextContent("Couldn't load the values to filter by");
    expect(callout).toHaveTextContent('Request timed out');
    fireEvent.click(screen.getByTestId('digitalExperienceMobileFilterOptionsRetry'));
    expect(refreshFilterOptions).toHaveBeenCalledTimes(1);
    expect(RELEASES_STATE.refresh).not.toHaveBeenCalled();
  });

  it('shows no options error while the options load again', async () => {
    mockFilterOptions({
      options: undefined,
      isLoading: true,
      error: new Error('Request timed out'),
    });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    expect(
      screen.queryByTestId('digitalExperienceMobileFilterOptionsError')
    ).not.toBeInTheDocument();
  });

  it('puts the picked values in the URL, and removes the param when none are left', async () => {
    const picked = [...include('2.0.0'), { value: '1.9.0', exclude: true }];
    const { unmount } = renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    filterProps('digitalExperienceMobileFilter-release')?.onChange(picked);
    expect(updateUrlQuery).toHaveBeenLastCalledWith({
      mobileFilters: mobileFiltersParam.encode({ release: picked }),
    });
    unmount();

    mockParams({ filters: { release: picked } });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    filterProps('digitalExperienceMobileFilter-release')?.onChange([]);
    expect(updateUrlQuery).toHaveBeenLastCalledWith({ mobileFilters: undefined });
  });

  it('allows removing a release in All filters when only the compact URL fits', async () => {
    const compact = (params: string[]) =>
      encode([{ meta: { key: 'release', type: 'phrases', params } }]);
    const releases = Array.from({ length: 8 }, (_, index) => String(index).repeat(1000));
    const last = 'x'.repeat(FILTERS_PARAM_MAX_LENGTH - compact([...releases, 'a', '']).length - 10);
    mockParams({ mobileFilters: compact([...releases, 'a', last]) });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    const prefix = 'digitalExperienceMobileToolbarFilters';
    fireEvent.click(screen.getByTestId('digitalExperienceMobileToolbarAllFilters'));
    fireEvent.click(await screen.findByTestId(`${prefix}FlyoutOverlay`));
    fireEvent.click(await screen.findByTestId(`${prefix}Flyout-releaseOption-a`));
    const apply = screen.getByTestId(`${prefix}Apply`);
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    expect(updateUrlQuery).toHaveBeenCalledWith({ mobileFilters: compact([...releases, last]) });
  });

  it('keeps the other filters when one changes', async () => {
    mockParams({ filters: { os: include('iPadOS') } });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    filterProps('digitalExperienceMobileFilter-network')?.onChange(include('wifi'));

    expect(updateUrlQuery).toHaveBeenCalledWith({
      mobileFilters: mobileFiltersParam.encode({ os: include('iPadOS'), network: include('wifi') }),
    });
  });

  it('shows the environment filter loading only until its first options, not on every filter change', async () => {
    const environmentProps = () => jest.mocked(EnvironmentFilter).mock.calls.at(-1)?.[0];
    const { rerender } = renderPage();
    expect(environmentProps()).toMatchObject({ isLoading: true, environments: [] });
    await screen.findByTestId('digitalExperienceMobileKpis');
    expect(environmentProps()).toMatchObject({ isLoading: false, environments: ['production'] });

    // A new OS loads: the picker keeps its options without a spinner.
    fetch.mockReturnValue(new Promise(() => {}));
    mockParams({ filters: { os: include('iOS') } });
    rerender(<Overview />);
    await waitFor(() =>
      expect(fetch).toHaveBeenLastCalledWith(
        expect.any(String),
        expect.objectContaining({
          params: expect.objectContaining({
            query: expect.objectContaining({
              filters: mobileFiltersParam.encode({ os: include('iOS') }),
            }),
          }),
        })
      )
    );
    expect(environmentProps()).toMatchObject({ isLoading: false, environments: ['production'] });
  });

  it('heads the KPI row with the health summary and its Compare toggle', async () => {
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    expect(screen.getByRole('region', { name: 'Health summary' })).toContainElement(
      screen.getByTestId('digitalExperienceMobileKpis')
    );
    const toggle = screen.getByTestId('digitalExperienceMobileCompareToggle');
    expect(screen.getByText('Compare to the previous period')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-checked', 'false');
  });

  it('turns Compare on in the URL, so a reload or Share keeps it', async () => {
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    fireEvent.click(screen.getByTestId('digitalExperienceMobileCompareToggle'));

    expect(updateUrlQuery).toHaveBeenCalledWith({ compare: 'true' });
  });

  it('turns Compare off when the URL has it on', async () => {
    mockParams({ compare: 'true' });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    const toggle = screen.getByTestId('digitalExperienceMobileCompareToggle');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);

    expect(updateUrlQuery).toHaveBeenCalledWith({ compare: undefined });
  });

  // An included release limits the table to the included ones, so a release is added beside excluded ones
  it('lets the release health add a release to the filter, kept in the URL', async () => {
    mockParams({ filters: { release: [{ value: '1.0.0', exclude: true }] } });
    // Newest first, as the picker lists them.
    mockFilterOptions({
      options: {
        ...FILTER_OPTIONS,
        release: [
          { key: '2.1.0', count: 2 },
          { key: '2.0.0', count: 8 },
          { key: '1.9.0', count: 4 },
        ],
      },
    });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    const props = jest.mocked(ReleaseHealth).mock.calls.at(-1)?.[0];
    expect(props?.selectedReleases).toEqual([]);
    // Every release, whatever the filter, the most used first, so a release keeps its colour when picked
    expect(props?.rankedReleases).toEqual(['2.0.0', '1.9.0', '2.1.0']);
    props?.onToggleRelease('1.9.0');

    expect(updateUrlQuery).toHaveBeenCalledWith({
      mobileFilters: mobileFiltersParam.encode({
        release: [{ value: '1.0.0', exclude: true }, ...include('1.9.0')],
      }),
    });
  });

  it('lets the release health take an included release off the filter', async () => {
    mockParams({ filters: { release: include('2.0.0', '1.9.0') } });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    jest.mocked(ReleaseHealth).mock.calls.at(-1)?.[0].onToggleRelease('2.0.0');

    expect(updateUrlQuery).toHaveBeenCalledWith({
      mobileFilters: mobileFiltersParam.encode({ release: include('1.9.0') }),
    });
  });

  it('lets the release health add no release once the release filter is full', async () => {
    const excluded = Array.from({ length: 10 }, (_, index) => ({
      value: `1.${index}.0`,
      exclude: true,
    }));
    mockParams({ filters: { release: excluded } });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    const props = jest.mocked(ReleaseHealth).mock.calls.at(-1)?.[0];
    expect(props?.canAddRelease).toBe(false);
    // Nothing changes, so the URL isn't written and Back doesn't land on the same filters.
    props?.onToggleRelease('2.0.0');
    expect(updateUrlQuery).not.toHaveBeenCalled();
  });

  it('shows no change nor previous period with Compare off, its default', async () => {
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    ['Sessions', 'Users', 'ErrorRate'].forEach((kpi) => {
      expect(screen.queryByTestId(`digitalExperienceMobileKpi${kpi}Change`)).toBeNull();
      expect(screen.queryByTestId(`digitalExperienceMobileKpi${kpi}Previous`)).toBeNull();
    });
  });

  it('shows the change and the previous period on every KPI with Compare on in the URL', async () => {
    mockParams({ compare: 'true' });
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    expect(screen.getByTestId('digitalExperienceMobileKpiSessionsChange')).toHaveTextContent(
      '+20%'
    );
    expect(screen.getByTestId('digitalExperienceMobileKpiSessionsPrevious')).toHaveTextContent(
      'vs 10'
    );
    // The warm start has no previous value in the fixture, so it shows no change
    [
      'Users',
      'CrashRate',
      'CrashFreeSessions',
      'CrashFreeUsers',
      'ErrorRate',
      'FailedHttpRequests',
      'RequestLatency',
      'ColdStart',
    ].forEach((kpi) => {
      expect(screen.getByTestId(`digitalExperienceMobileKpi${kpi}Change`)).toBeInTheDocument();
      expect(screen.getByTestId(`digitalExperienceMobileKpi${kpi}Previous`)).toBeInTheDocument();
    });
    expect(
      screen.getByTestId('digitalExperienceMobileKpiFailedHttpRequestsChange')
    ).toHaveTextContent('+2 pp');
    expect(screen.getByTestId('digitalExperienceMobileKpiRequestLatencyChange')).toHaveTextContent(
      '-30%'
    );
    expect(screen.getByTestId('digitalExperienceMobileKpiCrashRateChange')).toHaveTextContent(
      '-1 pp'
    );
    expect(
      screen.getByTestId('digitalExperienceMobileKpiCrashFreeSessionsChange')
    ).toHaveTextContent('+1 pp');
    expect(screen.getByTestId('digitalExperienceMobileKpiCrashFreeUsersChange')).toHaveTextContent(
      '-1.5 pp'
    );
  });

  it("shows neither the previous filters' values nor their access warning while new ones load", async () => {
    mockParams({ compare: 'true' });
    fetch.mockResolvedValue({ ...KPIS, isPartial: true });
    const { rerender } = renderPage();
    await screen.findByTestId('digitalExperienceMobileKpisPartialAccess');
    expect(screen.getByTestId('digitalExperienceMobileKpiSessionsPrevious')).toBeInTheDocument();

    fetch.mockReturnValue(new Promise(() => {}));
    mockParams({ filters: { release: include('2.0.0') }, compare: 'true' });
    rerender(<Overview />);

    await waitFor(() =>
      expect(screen.queryByTestId('digitalExperienceMobileKpiSessionsPrevious')).toBeNull()
    );
    expect(screen.queryByTestId('digitalExperienceMobileKpiSessionsChange')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileKpisPartialAccess')).toBeNull();
  });

  it('shows the error with a retry, not endless loading, when the KPIs fail', async () => {
    fetch.mockRejectedValueOnce(new Error('Internal Server Error')).mockResolvedValue(KPIS);
    renderPage();

    expect(await screen.findByTestId('digitalExperienceMobileKpisError')).toHaveTextContent(
      'Internal Server Error'
    );
    expect(screen.queryByTestId('digitalExperienceMobileKpis')).toBeNull();

    fireEvent.click(screen.getByTestId('digitalExperienceMobileKpisRetry'));

    expect(await screen.findByTestId('digitalExperienceMobileKpis')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileKpisError')).toBeNull();
  });

  it('shows the release health below the KPIs, and only with them', async () => {
    renderPage();

    const kpis = await screen.findByTestId('digitalExperienceMobileKpis');
    const releaseHealth = screen.getByTestId('digitalExperienceMobileReleaseHealth');
    expect(kpis.compareDocumentPosition(releaseHealth)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it.each([
    ['fail', () => fetch.mockRejectedValue(new Error('Internal Server Error'))],
    ['have no data', () => fetch.mockResolvedValue({ ...KPIS, hasData: false })],
  ])('hides the release health when the KPIs %s', async (_, arrange) => {
    arrange();
    renderPage();

    await waitFor(() => expect(screen.queryByTestId('digitalExperienceMobileKpis')).toBeNull());
    expect(screen.queryByTestId('digitalExperienceMobileReleaseHealth')).toBeNull();
  });

  it("fetches the application's release health, crash rate, freezes, freeze rates and app starts itself, so only the Overview runs them", async () => {
    renderPage();

    await waitFor(() => expect(useMobileReleases).toHaveBeenCalledWith('shop-mobile'));
    expect(useMobileCrashRate).toHaveBeenCalledWith('shop-mobile');
    expect(useMobileFreezes).toHaveBeenCalledWith('shop-mobile');
    expect(useMobileFreezeRates).toHaveBeenCalledWith('shop-mobile');
    expect(useMobileAppStarts).toHaveBeenCalledWith('shop-mobile');
  });

  it('refreshes the release health, the crash rate, the freezes, the freeze rates and the app starts with the KPIs from the toolbar', async () => {
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    fireEvent.click(screen.getByTestId('timeRangeRefresh'));

    expect(RELEASES_STATE.refresh).toHaveBeenCalled();
    expect(CRASH_RATE_STATE.refresh).toHaveBeenCalled();
    expect(FREEZES_STATE.refresh).toHaveBeenCalled();
    expect(FREEZE_RATES_STATE.refresh).toHaveBeenCalled();
    expect(APP_STARTS_STATE.refresh).toHaveBeenCalled();
    expect(refreshFilterOptions).toHaveBeenCalled();
    // So the summaries' freshness and state are those of the data just read.
    expect(refreshSessionsStatus).toHaveBeenCalled();
  });

  it('shows the Stability section between the release health and the Performance section', async () => {
    renderPage();
    await screen.findByTestId('digitalExperienceMobileKpis');

    const releaseHealth = screen.getByTestId('digitalExperienceMobileReleaseHealth');
    const stability = screen.getByTestId('digitalExperienceMobileStability');
    const performance = screen.getByTestId('digitalExperienceMobilePerformance');
    expect(releaseHealth.compareDocumentPosition(stability)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(stability.compareDocumentPosition(performance)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it.each([
    ['fail', () => fetch.mockRejectedValue(new Error('Internal Server Error'))],
    ['have no data', () => fetch.mockResolvedValue({ ...KPIS, hasData: false })],
  ])('hides the Stability section when the KPIs %s', async (_, arrange) => {
    arrange();
    renderPage();

    await waitFor(() => expect(screen.queryByTestId('digitalExperienceMobileKpis')).toBeNull());
    expect(screen.queryByTestId('digitalExperienceMobileStability')).toBeNull();
  });

  it('says the data shows up as the summaries are built, rather than to instrument the app', async () => {
    fetch.mockResolvedValue({ ...KPIS, hasData: false });
    renderPage();

    expect(
      await screen.findByTestId('digitalExperienceMobileSummariesNotReady')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileEmpty')).toBeNull();
  });

  it('links to the EDOT Android and iOS docs without mobile data', async () => {
    mockBuiltSummaries();
    fetch.mockResolvedValue({ ...KPIS, hasData: false });
    renderPage();

    expect(await screen.findByTestId('digitalExperienceMobileEmpty')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobileAndroidDocsLink')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobileIosDocsLink')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileKpis')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileUnreadableData')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileNoMatches')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileClearFilters')).toBeNull();
    // An app that sends nothing has no events for the Views and rendering panels either
    expect(screen.queryByTestId('digitalExperienceMobileViews')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobilePerformance')).toBeNull();
  });

  it('shows the panels on the events, not the setup docs, when the events outlive the summaries', async () => {
    mockBuiltSummaries();
    jest.mocked(useMobileViews).mockReturnValue({
      views: {
        byUsage: [{ screen: 'Checkout', loads: 30, users: 4 }],
        byErrors: [],
        slowest: [],
        crashes: [],
        isPartial: false,
        failedTables: [],
      },
      isLoading: false,
      error: undefined,
      refresh: jest.fn(),
    });
    fetch.mockResolvedValue({ ...KPIS, hasData: false });
    renderPage();

    // Once the KPIs say no session matched, the page leaves its KPI row
    await waitFor(() => expect(screen.queryByTestId('digitalExperienceMobileKpis')).toBeNull());
    expect(screen.getByTestId('digitalExperienceMobileViews')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobilePerformance')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileEmpty')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileKpis')).toBeNull();
  });

  it.each([
    ['still loading', { isLoading: true, error: undefined }],
    ['failed', { isLoading: false, error: new Error('timeout') }],
  ])('shows the panels, not the setup docs, while the events are %s', async (_, eventsState) => {
    mockBuiltSummaries();
    jest
      .mocked(useMobileViews)
      .mockReturnValue({ views: undefined, ...eventsState, refresh: jest.fn() });
    jest
      .mocked(useMobileRendering)
      .mockReturnValue({ rendering: undefined, ...eventsState, refresh: jest.fn() });
    fetch.mockResolvedValue({ ...KPIS, hasData: false });
    renderPage();

    await waitFor(() => expect(screen.queryByTestId('digitalExperienceMobileKpis')).toBeNull());
    // Their loading and error states show, rather than docs for an app that may send events
    expect(screen.getByTestId('digitalExperienceMobileViews')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobilePerformance')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileEmpty')).toBeNull();
  });

  it('keeps the panels on the events when no session matches, as when excluding the entry screen', async () => {
    mockParams({ filters: { screen: [{ value: 'Departures', exclude: true }] } });
    fetch.mockResolvedValue({ ...KPIS, hasData: false });
    renderPage();

    expect(await screen.findByTestId('digitalExperienceMobileNoMatches')).toBeInTheDocument();
    // Every session showed the entry screen, but the events on the other screens still match
    expect(screen.getByTestId('digitalExperienceMobileViews')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobilePerformance')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileKpis')).toBeNull();
  });

  it.each([
    [
      'an OS and a release',
      { filters: { os: include('iOS'), release: include('2.0.0') } },
      undefined,
    ],
    ['an environment', {}, 'production'],
  ])(
    'says nothing matched, with a way to clear the filters, not the setup docs, for %s',
    async (_, params, environment) => {
      mockParams(params);
      jest.mocked(useEnvironment).mockReturnValue({ environment, setEnvironment: jest.fn() });
      fetch.mockResolvedValue({ ...KPIS, hasData: false });
      renderPage();

      expect(await screen.findByTestId('digitalExperienceMobileNoMatches')).toHaveTextContent(
        'No mobile data matches the filters'
      );
      // It only knows the filtered query found nothing, not that the app has data otherwise.
      expect(screen.getByTestId('digitalExperienceMobileNoMatches')).not.toHaveTextContent(
        'This application has mobile data'
      );
      expect(screen.queryByTestId('digitalExperienceMobileEmpty')).toBeNull();
      expect(screen.queryByTestId('digitalExperienceMobileAndroidDocsLink')).toBeNull();

      fireEvent.click(screen.getByTestId('digitalExperienceMobileClearFilters'));
      // Every filter in one history entry.
      expect(updateUrlQuery).toHaveBeenCalledTimes(1);
      expect(updateUrlQuery).toHaveBeenCalledWith({
        environment: undefined,
        mobileFilters: undefined,
      });
    }
  );

  it('offers to clear the filters when nothing readable matched them', async () => {
    mockParams({ filters: { release: include('9.9.9') } });
    fetch.mockResolvedValue({ ...KPIS, hasData: false, isPartial: true });
    renderPage();

    await screen.findByTestId('digitalExperienceMobileUnreadableData');
    expect(screen.queryByTestId('digitalExperienceMobileNoMatches')).toBeNull();
    fireEvent.click(screen.getByTestId('digitalExperienceMobileClearFilters'));
    expect(updateUrlQuery).toHaveBeenCalledWith({
      environment: undefined,
      mobileFilters: undefined,
    });
  });
});

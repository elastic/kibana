/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import type { SessionsStatus } from '../../../../common/sessions';
import { useSessionsStatus } from '../../../application/sessions_status_provider';
import { useApiClient } from '../../../hooks/use_api_client';
import { useRouteBreadcrumb } from '../../../breadcrumbs/use_route_breadcrumb';
import { useApplicationLinks } from '../../../hooks/use_application_links';
import type { MobileFilters } from '../../../../common/mobile/mobile_filters';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useShareAction } from '../../../hooks/use_share_action';
import { useEnvironment } from '../../../hooks/use_environment';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useCreateAlertMenuItem } from '../../alerts/use_create_alert_menu_item';
import { MobileApplicationPage } from './mobile_application_page';
import { MobileCrashesTab } from '../mobile_crashes/mobile_crashes_tab';
import { MobileNetworkTab } from '../mobile_network/mobile_network_tab';
import { MobileOverview } from './mobile_overview';
import { useMobileAppStarts } from './performance/use_mobile_app_starts';
import { useMobileReleases } from './release_health/use_mobile_releases';
import { useMobileCrashRate } from './stability/use_mobile_crash_rate';
import { useMobileFreezes } from './stability/use_mobile_freezes';
import { useIsDiscoverLocalOnly, useMobileDiscoverHref } from './use_mobile_discover_href';
import { useMobileKpis } from './use_mobile_kpis';
import { useMobileKuery } from './use_mobile_kuery';
import type { MobileKpisState } from './use_mobile_kpis';

const historyReplace = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useHistory: () => ({ replace: historyReplace }),
}));
jest.mock('../../../breadcrumbs/use_route_breadcrumb');
jest.mock('../../../hooks/use_applications_href', () => ({
  useApplicationsHref: () => '/app/digital_experience/?rangeFrom=now-7d&rangeTo=now',
}));
jest.mock('../../../hooks/use_application_links');
jest.mock('../../../hooks/use_mobile_filters');
jest.mock('../../../hooks/use_share_action');
jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_query_param');
jest.mock('../../alerts/use_create_alert_menu_item');
jest.mock('../../alerts/alerts_tab', () => ({
  AlertsTab: () => <div data-test-subj="alertsTab" />,
}));
jest.mock('./use_mobile_discover_href');
jest.mock('./use_mobile_kpis');
jest.mock('./use_mobile_kuery');
jest.mock('../../../application/sessions_status_provider');
jest.mock('../../../hooks/use_api_client');
jest.mock('./release_health/use_mobile_releases');
jest.mock('./stability/use_mobile_crash_rate');
jest.mock('./performance/use_mobile_app_starts');
jest.mock('./stability/use_mobile_freezes');
jest.mock('./mobile_overview', () => ({
  MobileOverview: jest.fn(() => <div data-test-subj="mobileOverview" />),
}));
jest.mock('../mobile_crashes/mobile_crashes_tab', () => ({
  MobileCrashesTab: jest.fn(() => <div data-test-subj="mobileCrashesTab" />),
}));
jest.mock('../mobile_network/mobile_network_tab', () => ({
  MobileNetworkTab: jest.fn(() => <div data-test-subj="mobileNetworkTab" />),
}));
jest.mock('../mobile_sessions/mobile_sessions_tab', () => ({
  MobileSessionsTab: jest.fn(() => <div data-test-subj="mobileSessionsTab" />),
}));

const OVERVIEW_PATH = '/shop-mobile?applicationType=mobile&source=otel';
const DISCOVER_HREF = '/app/discover#/?_a=(query:(esql:mobile))';

// EUI's theme too, which the header's actions read.
const Wrapper = ({ children }: { children: React.ReactNode }) => (
  <EuiProvider>
    <MockAppHeaderProvider>{children}</MockAppHeaderProvider>
  </EuiProvider>
);

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: Wrapper });

const KPIS_STATE: MobileKpisState = {
  kpis: {
    hasData: true,
    isPartial: false,
    sessions: { value: 4, previous: 2, delta: 2 },
    users: { value: 3, previous: 3, delta: 0 },
    crashRate: { value: 0, previous: 0, delta: 0 },
    crashFreeSessions: { value: 1, previous: 1, delta: 0 },
    crashFreeUsers: { value: 1, previous: 1, delta: 0 },
    experienceScore: { value: 1, previous: 1, delta: 0 },
    experienceCounts: { good: 1, tolerating: 0, frustrated: 0 },
    errorRate: { value: 0.25, previous: null, delta: null },
    failedHttpRequests: { value: null, previous: null, delta: null },
    requestLatency: { value: null, previous: null, delta: null },
    coldStart: { value: 1800, previous: 1500, delta: 300, count: 42, previousCount: 30 },
    warmStart: { value: 400, previous: null, delta: null, count: 2, previousCount: 0 },
    platforms: ['android', 'ios'],
    framework: null,
    environments: ['production'],
  },
  currentKpis: undefined,
  isLoading: false,
  error: undefined,
  refresh: jest.fn(),
};

const mockFilters = (filters: MobileFilters) =>
  jest.mocked(useMobileFilters).mockReturnValue({
    filters,
    param: undefined,
    setFilter: jest.fn(),
    setFilters: jest.fn(),
    clearFilters: jest.fn(),
    hasActiveFilters: Object.keys(filters).length > 0,
  });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useApplicationLinks).mockReturnValue({
    overviewHref: '/overview-href',
    overviewPath: OVERVIEW_PATH,
    errorsHref: '/errors-href',
    networkHref: '/network-href',
    journeysHref: '/journeys-href',
    reportsHref: '/reports-href',
    frustrationHref: '/frustration-href',
    versionsHref: '/versions-href',
    pageErrorsHref: () => '/page-errors-href',
    versionErrorsHref: () => '/version-errors-href',
    crashesHref: '/crashes-href',
    crashesGroupHref: () => '/crashes-group-href',
    alertsHref: '/alerts-href',
    scorecardReportHref: '/scorecard-href',
    sessionsHref: () => '/sessions-href',
    sessionHref: () => '/session-href',
  });
  jest.mocked(useMobileDiscoverHref).mockReturnValue(DISCOVER_HREF);
  jest.mocked(useMobileKpis).mockReturnValue(KPIS_STATE);
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: 'production', setEnvironment: jest.fn() });
  jest.mocked(useQueryParam).mockReturnValue({ value: undefined, setValue: jest.fn() });
  mockFilters({
    os: [{ value: 'Android', exclude: false }],
    release: [{ value: '1.0.0', exclude: false }],
  });
  jest.mocked(useCreateAlertMenuItem).mockReturnValue(undefined);
  jest.mocked(useMobileKuery).mockReturnValue({ kuery: undefined, setKuery: jest.fn() });
  jest.mocked(useSessionsStatus).mockReturnValue({} as ReturnType<typeof useSessionsStatus>);
});

describe('MobileApplicationPage', () => {
  it('renders the application name as the title, with a back link to the Applications list', () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('shop-mobile');
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.back)).toHaveAttribute(
      'href',
      '/app/digital_experience/?rangeFrom=now-7d&rangeTo=now'
    );
    expect(useApplicationLinks).toHaveBeenCalledWith('shop-mobile', 'otel');
  });

  it('lists the Overview, Sessions, Crashes, Network and Alerts tabs in order, and the selected one in the breadcrumb (E1)', () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

    const tabs = screen.getAllByTestId(/^digitalExperienceTab-/);
    expect(tabs.map((tab) => tab.getAttribute('data-test-subj'))).toEqual([
      'digitalExperienceTab-overview',
      'digitalExperienceTab-sessions',
      'digitalExperienceTab-crashes',
      'digitalExperienceTab-network',
      'digitalExperienceTab-alerts',
    ]);
    expect(screen.getByTestId('digitalExperienceTab-overview')).toHaveAttribute(
      'href',
      '/overview-href'
    );
    expect(screen.getByTestId('digitalExperienceTab-sessions')).toHaveAttribute(
      'href',
      '/sessions-href'
    );
    expect(screen.getByTestId('digitalExperienceTab-crashes')).toHaveAttribute(
      'href',
      '/crashes-href'
    );
    expect(screen.getByTestId('digitalExperienceTab-network')).toHaveAttribute(
      'href',
      '/network-href'
    );
    ['errors', 'reports'].forEach((tab) =>
      expect(screen.queryByTestId(`digitalExperienceTab-${tab}`)).toBeNull()
    );
    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'shop-mobile', href: '/overview-href' },
      { text: 'Overview' },
    ]);
  });

  it("puts Open in Discover in the header, with the link to the page's events", async () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);
    await openAppMenuOverflow();

    const discover = screen.getByTestId('digitalExperienceMobileOpenInDiscover');
    expect(discover).toHaveTextContent('Open in Discover');
    expect(discover).toHaveAttribute('href', DISCOVER_HREF);
    expect(useMobileDiscoverHref).toHaveBeenCalledWith('shop-mobile', 'overview');
  });

  it('says Open in Discover reads this cluster alone when remote clusters are selected', async () => {
    jest.mocked(useIsDiscoverLocalOnly).mockReturnValue(true);
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="network" />);
    await openAppMenuOverflow();

    expect(screen.getByTestId('digitalExperienceMobileOpenInDiscover')).toHaveTextContent(
      'Open in Discover (this cluster)'
    );
  });

  it.each([
    ['network', { network: [{ value: 'cell', exclude: false }] }],
    ['country', { country: [{ value: 'ES', exclude: true }] }],
  ])(
    'says Discover filters events, not sessions, by the %s',
    async (_name, filters: MobileFilters) => {
      mockFilters(filters);
      render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);
      await openAppMenuOverflow();

      fireEvent.mouseOver(screen.getByTestId('digitalExperienceMobileOpenInDiscover'));

      expect(
        await screen.findByText(
          /Discover filters each event by its own network and country, while Overview and Crashes/
        )
      ).toBeInTheDocument();
    }
  );

  it("says Discover lists the events without the tab's KQL query", async () => {
    jest
      .mocked(useMobileKuery)
      .mockReturnValue({ kuery: 'device.model : "Pixel 8"', setKuery: jest.fn() });
    mockFilters({ network: [{ value: 'cell', exclude: false }] });
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);
    await openAppMenuOverflow();

    fireEvent.mouseOver(screen.getByTestId('digitalExperienceMobileOpenInDiscover'));

    expect(
      await screen.findByText(/Discover lists the events without the KQL query/)
    ).toHaveTextContent(/Discover filters each event by its own network and country/);
    expect(useMobileKuery).toHaveBeenLastCalledWith('overview');
  });

  it('has no Discover note on the Network tab, which filters each request as Discover does', async () => {
    mockFilters({ network: [{ value: 'cell', exclude: false }] });
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="network" />);
    await openAppMenuOverflow();

    fireEvent.mouseOver(screen.getByTestId('digitalExperienceMobileOpenInDiscover'));

    expect(screen.queryByText(/Discover filters each event/)).not.toBeInTheDocument();
  });

  it('has no KQL note on the Network tab, whose Discover link keeps its KQL query', async () => {
    jest
      .mocked(useMobileKuery)
      .mockReturnValue({ kuery: 'attributes.url.path : "/api/search"', setKuery: jest.fn() });
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="network" />);
    await openAppMenuOverflow();

    fireEvent.mouseOver(screen.getByTestId('digitalExperienceMobileOpenInDiscover'));

    expect(screen.queryByText(/without the KQL query/)).not.toBeInTheDocument();
  });

  it('has no Discover note without a network or country filter', async () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);
    await openAppMenuOverflow();

    fireEvent.mouseOver(screen.getByTestId('digitalExperienceMobileOpenInDiscover'));

    expect(screen.queryByText(/Discover filters each event/)).not.toBeInTheDocument();
  });

  it('has no Open in Discover without access to Discover', () => {
    jest.mocked(useMobileDiscoverHref).mockReturnValue(undefined);
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

    expect(screen.queryByTestId('digitalExperienceMobileOpenInDiscover')).toBeNull();
  });

  it("gives the Overview's Share action to the header", () => {
    const onClick = jest.fn();
    jest.mocked(useShareAction).mockReturnValue({ onClick });
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    expect(useShareAction).toHaveBeenCalledWith({
      serviceName: 'shop-mobile',
      source: 'otel',
      tab: 'overview',
    });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders the Network tab, with the page KPIs and its breadcrumb', () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="network" />);

    expect(historyReplace).not.toHaveBeenCalled();
    expect(screen.queryByTestId('mobileOverview')).toBeNull();
    expect(jest.mocked(MobileNetworkTab).mock.calls.at(-1)?.[0]).toEqual({
      serviceName: 'shop-mobile',
      kpisState: KPIS_STATE,
    });
    expect(useMobileDiscoverHref).toHaveBeenCalledWith('shop-mobile', 'network');
    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'shop-mobile', href: '/overview-href' },
      { text: 'Network' },
    ]);
  });

  it.each(['errors', 'reports'] as const)(
    "replaces a web application's %s route with the Overview, without rendering it",
    (tab) => {
      render(<MobileApplicationPage serviceName="shop-mobile" selectedTab={tab} />);

      expect(historyReplace).toHaveBeenCalledWith(OVERVIEW_PATH);
      expect(screen.queryByTestId('mobileOverview')).toBeNull();
    }
  );

  it('never redirects the Overview', () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

    expect(historyReplace).not.toHaveBeenCalled();
    expect(screen.getByTestId('mobileOverview')).toBeInTheDocument();
  });

  it('shows the platforms the application reported on as header badges', () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

    expect(screen.getByTestId('digitalExperienceMobilePlatformBadge-android')).toHaveTextContent(
      'Android'
    );
    expect(screen.getByTestId('digitalExperienceMobilePlatformBadge-ios')).toHaveTextContent('iOS');
  });

  it('shows the React Native badge of a React Native application only', () => {
    const { unmount } = render(
      <MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />
    );
    expect(screen.queryByTestId('digitalExperienceMobileFrameworkBadge-react-native')).toBeNull();
    unmount();

    jest.mocked(useMobileKpis).mockReturnValue({
      ...KPIS_STATE,
      kpis: { ...KPIS_STATE.kpis!, framework: 'react-native' },
    });
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

    expect(
      screen.getByTestId('digitalExperienceMobileFrameworkBadge-react-native')
    ).toHaveTextContent('React Native');
  });

  it('shows no platform badges before the first response', () => {
    jest.mocked(useMobileKpis).mockReturnValue({ ...KPIS_STATE, kpis: undefined, isLoading: true });
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

    expect(screen.queryByTestId('digitalExperienceMobilePlatformBadge-android')).toBeNull();
    expect(useMobileKpis).toHaveBeenCalledWith('shop-mobile');
  });

  it("leaves Compare to the Overview's health summary, out of the header", async () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);
    await openAppMenuOverflow();

    expect(screen.queryByTestId('digitalExperienceMobileCompareToggle')).toBeNull();
  });

  it('renders the Crashes tab, with the page KPIs, its breadcrumb and Share', () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="crashes" />);

    expect(historyReplace).not.toHaveBeenCalled();
    expect(screen.queryByTestId('mobileOverview')).toBeNull();
    expect(jest.mocked(MobileCrashesTab).mock.calls.at(-1)?.[0]).toEqual({
      serviceName: 'shop-mobile',
      kpisState: KPIS_STATE,
    });
    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'shop-mobile', href: '/overview-href' },
      { text: 'Crashes' },
    ]);
    expect(useShareAction).toHaveBeenCalledWith(expect.objectContaining({ tab: 'crashes' }));
  });

  it('gives the Overview the KPIs the page fetched, and leaves the release health, the freezes and the app starts to it', () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

    expect(jest.mocked(MobileOverview).mock.calls.at(-1)?.[0]).toEqual({
      serviceName: 'shop-mobile',
      kpisState: KPIS_STATE,
    });
    expect(useMobileReleases).not.toHaveBeenCalled();
    expect(useMobileFreezes).not.toHaveBeenCalled();
    expect(useMobileAppStarts).not.toHaveBeenCalled();
  });

  it.each(['overview', 'crashes', 'network'] as const)(
    'scopes the Alerts menu to the %s filters',
    (tab) => {
      render(<MobileApplicationPage serviceName="shop-mobile" selectedTab={tab} />);

      expect(useCreateAlertMenuItem).toHaveBeenLastCalledWith({
        serviceName: 'shop-mobile',
        isMobile: true,
        environment: 'production',
        osName: 'Android',
        release: '1.0.0',
        hasUnsupportedFilters: false,
      });
    }
  );

  it("scopes the Alerts tab's menu to the application alone, not to the other tabs' filters or KQL", () => {
    mockFilters({
      os: [{ value: 'Android', exclude: false }],
      country: [{ value: 'ES', exclude: false }],
    });
    jest.mocked(useMobileKuery).mockReturnValue({ kuery: 'kind : "crash"', setKuery: jest.fn() });
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="alerts" />);

    expect(useCreateAlertMenuItem).toHaveBeenLastCalledWith({
      serviceName: 'shop-mobile',
      isMobile: true,
      environment: 'production',
      hasUnsupportedFilters: false,
    });
  });

  it("prefills no OS for several, and says the rule leaves out the filters it can't apply", () => {
    mockFilters({
      os: [
        { value: 'Android', exclude: false },
        { value: 'iOS', exclude: false },
      ],
      country: [{ value: 'ES', exclude: false }],
    });
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

    expect(useCreateAlertMenuItem).toHaveBeenLastCalledWith(
      expect.objectContaining({
        osName: undefined,
        release: undefined,
        hasUnsupportedFilters: true,
      })
    );
  });

  it.each([
    ['overview', undefined],
    ['crashes', 'kind : "crash"'],
  ] as const)(
    "passes the %s rule the tab's own KQL query, which it leaves out: %s",
    (tab, kuery) => {
      jest.mocked(useMobileKuery).mockImplementation((queryTab) => ({
        kuery: queryTab === 'crashes' ? 'kind : "crash"' : undefined,
        setKuery: jest.fn(),
      }));
      render(<MobileApplicationPage serviceName="shop-mobile" selectedTab={tab} />);

      expect(useCreateAlertMenuItem).toHaveBeenLastCalledWith(
        expect.objectContaining({
          osName: 'Android',
          release: '1.0.0',
          hasUnsupportedFilters: false,
          kuery,
        })
      );
    }
  );

  it('sets the mobile summaries up once, without a click, when the status says the user can (E5)', async () => {
    const actual = jest.requireActual('../../../application/sessions_status_provider');
    jest.mocked(useSessionsStatus).mockImplementation(actual.useSessionsStatus);
    const fetch = jest.fn(async (endpoint: string) =>
      endpoint.startsWith('POST')
        ? { installed: true, mobile: { installed: true, rebuilding: true } }
        : { installed: true, autoEnable: true, mobile: { installed: false, autoEnable: true } }
    );
    jest.mocked(useApiClient).mockReturnValue({ fetch } as never);

    render(
      <actual.SessionsStatusProvider>
        <MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />
      </actual.SessionsStatusProvider>
    );

    await waitFor(() =>
      expect(
        fetch.mock.calls.filter(
          ([endpoint]) => endpoint === 'POST /internal/digital_experience/sessions/enable'
        )
      ).toHaveLength(1)
    );
    // Let the status the enable answered with settle, to see no second one.
    expect(await screen.findByTestId('mobileOverview')).toBeInTheDocument();
    expect(
      fetch.mock.calls.filter(
        ([endpoint]) => endpoint === 'POST /internal/digital_experience/sessions/enable'
      )
    ).toHaveLength(1);
  });

  describe('mobile summaries', () => {
    const statusOf = (mobile: Partial<SessionsStatus>) =>
      ({
        status: { mobile: { installed: true, rebuilding: false, ...mobile } },
      }) as ReturnType<typeof useSessionsStatus>;

    it.each([
      ['overview', 'mobileOverview'],
      ['crashes', 'mobileCrashesTab'],
    ] as const)('refreshes and remounts the %s once the summaries are built', (tab, testId) => {
      const refresh = jest.fn();
      jest.mocked(useMobileKpis).mockReturnValue({ ...KPIS_STATE, refresh });
      jest.mocked(useSessionsStatus).mockReturnValue(statusOf({ rebuilding: true }));
      const { rerender } = render(
        <MobileApplicationPage serviceName="shop-mobile" selectedTab={tab} />
      );
      const mounts = jest.mocked(tab === 'overview' ? MobileOverview : MobileCrashesTab).mock.calls
        .length;

      expect(refresh).not.toHaveBeenCalled();
      const first = screen.getByTestId(testId);

      jest.mocked(useSessionsStatus).mockReturnValue(statusOf({ rebuilding: false }));
      rerender(<MobileApplicationPage serviceName="shop-mobile" selectedTab={tab} />);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId(testId)).not.toBe(first);
      expect(
        jest.mocked(tab === 'overview' ? MobileOverview : MobileCrashesTab).mock.calls.length
      ).toBeGreaterThan(mounts);
    });

    it('does not refresh when the summaries were ready from the start', () => {
      const refresh = jest.fn();
      jest.mocked(useMobileKpis).mockReturnValue({ ...KPIS_STATE, refresh });
      jest.mocked(useSessionsStatus).mockReturnValue(statusOf({}));
      render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="overview" />);

      expect(refresh).not.toHaveBeenCalled();
    });
  });

  it('runs no release health, stability or app starts query on the Crashes tab', () => {
    render(<MobileApplicationPage serviceName="shop-mobile" selectedTab="crashes" />);

    expect(useMobileReleases).not.toHaveBeenCalled();
    expect(useMobileCrashRate).not.toHaveBeenCalled();
    expect(useMobileFreezes).not.toHaveBeenCalled();
    expect(useMobileAppStarts).not.toHaveBeenCalled();
  });
});

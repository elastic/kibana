/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import { ApplicationPage } from './application_page';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useRouteBreadcrumb } from '../../breadcrumbs/use_route_breadcrumb';
import { useTimeRange } from '../../hooks/use_time_range';
import { useEnvironment } from '../../hooks/use_environment';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useQueryParam } from '../../hooks/use_query_param';
import { useShareAction } from '../../hooks/use_share_action';
import { useSessionsSettingsMenu } from '../sessions/hooks/use_sessions_settings_menu';
import { useCreateAlertMenuItem } from '../alerts/use_create_alert_menu_item';
import { useOverviewFilters } from '../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../hooks/use_overview_search';
import { useSessionsAlertFilters } from '../sessions/hooks/use_sessions_list_query';

const OVERVIEW_FILTERS = {
  browser: [{ value: 'Chrome', exclude: false }],
  pageContains: [{ value: 'checkout', exclude: false }],
};
const OVERVIEW_KUERY = 'user_agent.name : "Chrome"';
const SESSIONS_ALERT_FILTERS = {
  filters: { country: [{ value: 'DE', exclude: false }] },
  hasUnsupportedFilters: true,
};

const historyReplace = jest.fn();
const mockLocation = { search: '' };
jest.mock('react-router-dom', () => {
  return {
    ...jest.requireActual('react-router-dom'),
    useLocation: () => mockLocation,
    useHistory: () => {
      return { replace: historyReplace };
    },
  };
});
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_environment');
jest.mock('../../breadcrumbs/use_route_breadcrumb');
jest.mock('../../hooks/use_applications_href', () => ({
  useApplicationsHref: () => '/app/digital_experience/?rangeFrom=now-7d&rangeTo=now',
}));
// The Overview fetches its own data; this page only has to render it for OTel applications.
jest.mock('./otel_overview/otel_overview', () => ({
  OtelOverview: ({ serviceName }: { serviceName: string }) => (
    <div data-test-subj="otelOverview">{serviceName}</div>
  ),
}));
jest.mock('../../hooks/use_application_links');
// Its own test covers what it shares; here the page only has to give it to the header.
jest.mock('../../hooks/use_share_action');
jest.mock('../../hooks/use_query_param');
jest.mock('../errors/errors_tab', () => {
  return {
    ErrorsTab: ({ serviceName }: { serviceName: string }) => {
      return <div data-test-subj="errorsTab">{serviceName}</div>;
    },
  };
});
jest.mock('../journeys/journeys_tab', () => {
  return {
    JourneysTab: ({ serviceName }: { serviceName: string }) => {
      return <div data-test-subj="journeysTab">{serviceName}</div>;
    },
  };
});
jest.mock('../network/network_tab', () => {
  return {
    NetworkTab: ({ serviceName }: { serviceName: string }) => {
      return <div data-test-subj="networkTab">{serviceName}</div>;
    },
  };
});
jest.mock('../reports/reports_tab', () => {
  return {
    ReportsTab: () => {
      return <div data-test-subj="reportsTab" />;
    },
  };
});
// Its own test covers the mobile page; here the wrapper only has to pick it.
jest.mock('./mobile_overview/mobile_application_page', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    // Shows the application it was mounted for, as its state would: a new mount reads the new one.
    MobileApplicationPage: ({
      serviceName,
      selectedTab,
    }: {
      serviceName: string;
      selectedTab: string;
    }) => {
      const [mountedFor] = useState(serviceName);
      return <div data-test-subj="mobileApplicationPage">{`${mountedFor}:${selectedTab}`}</div>;
    },
  };
});
jest.mock('../reports/scorecard/scorecard_report', () => {
  return {
    ScorecardReport: ({ serviceName }: { serviceName: string }) => {
      return <div data-test-subj="scorecardReport">{serviceName}</div>;
    },
  };
});
jest.mock('../sessions/sessions_tab', () => {
  return {
    SessionsTab: ({
      serviceName,
      onOpenSettings,
    }: {
      serviceName: string;
      onOpenSettings?: () => void;
    }) => {
      return (
        <div data-test-subj="sessionsTab">
          {serviceName}
          {onOpenSettings && (
            <button type="button" data-test-subj="sessionsTabSettings" onClick={onOpenSettings} />
          )}
        </div>
      );
    },
  };
});
// Its own test covers the settings; here the page only has to place them.
jest.mock('../sessions/hooks/use_sessions_settings_menu');
jest.mock('../../hooks/use_remote_clusters_settings_menu', () => ({
  useRemoteClustersSettingsMenu: () => ({ menuItem: undefined, flyout: null }),
}));
jest.mock('../../components/remote_clusters/remote_clusters_callout', () => ({
  RemoteClustersCallout: () => null,
}));
jest.mock('../alerts/use_create_alert_menu_item');
jest.mock('../sessions/hooks/use_sessions_list_query');
jest.mock('../alerts/alerts_tab', () => ({
  AlertsTab: () => <div data-test-subj="alertsTab" />,
}));
jest.mock('../../hooks/use_overview_filters');
jest.mock('../../hooks/use_overview_search');
jest.mock('../../hooks/use_time_range', () => {
  return {
    ...jest.requireActual('../../hooks/use_time_range'),
    useTimeRange: jest.fn(),
  };
});

const useKibanaServicesMock = jest.mocked(useKibanaServices);
const timeRange = { rangeFrom: 'now-7d', rangeTo: 'now' };
const setTimeRange = jest.fn();

const render = (ui: React.ReactElement) =>
  rtlRender(ui, {
    wrapper: ({ children }) => (
      <EuiProvider>
        <MockAppHeaderProvider>{children}</MockAppHeaderProvider>
      </EuiProvider>
    ),
  });

const LINKS: ReturnType<typeof useApplicationLinks> = {
  overviewHref: '/overview-href',
  overviewPath: '/my-app?source=classic',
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
};

const setCompare = jest.fn();

const mockCompare = (compare?: 'true') =>
  jest.mocked(useQueryParam).mockReturnValue({ value: compare, setValue: setCompare });

beforeEach(() => {
  historyReplace.mockClear();
  setCompare.mockClear();
  mockCompare();
  jest
    .mocked(useSessionsSettingsMenu)
    .mockReturnValue({ menuItem: undefined, openSettings: undefined, flyout: null });
  jest.mocked(useApplicationLinks).mockReturnValue(LINKS);
  jest.mocked(useCreateAlertMenuItem).mockReset().mockReturnValue(undefined);
  jest.mocked(useSessionsAlertFilters).mockReturnValue(SESSIONS_ALERT_FILTERS);
  jest.mocked(useOverviewKuery).mockReturnValue({ kuery: OVERVIEW_KUERY, setKuery: jest.fn() });
  jest
    .mocked(useOverviewFilters)
    .mockReturnValue({ filters: OVERVIEW_FILTERS } as unknown as ReturnType<
      typeof useOverviewFilters
    >);
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: undefined, setEnvironment: jest.fn() });
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange,
    isTimeRangeInUrl: true,
    setTimeRange,
  });
});

describe('ApplicationPage', () => {
  it('renders the Classic RUM dashboard with the path serviceName and only the Overview tab', async () => {
    const ClassicRumDashboard = jest.fn(({ serviceName }: { serviceName: string }) => (
      <div data-test-subj="classicRumDashboard">{serviceName}</div>
    ));
    const getClassicRumDashboard = jest.fn().mockResolvedValue(ClassicRumDashboard);
    useKibanaServicesMock.mockReturnValue({
      ux: { getClassicRumDashboard },
    } as unknown as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="classic" selectedTab="overview" />);

    expect(await screen.findByTestId('classicRumDashboard')).toHaveTextContent('my-app');
    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'my-app', href: '/overview-href' },
      { text: 'Overview' },
    ]);
    expect(ClassicRumDashboard.mock.calls[0][0]).toEqual({
      serviceName: 'my-app',
      environment: undefined,
      timeRange,
      onTimeRangeChange: setTimeRange,
    });
    expect(getClassicRumDashboard).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('digitalExperienceTab-overview')).toBeInTheDocument();
    // Sessions are built from EDOT Browser data only.
    expect(screen.queryByTestId('digitalExperienceTab-sessions')).not.toBeInTheDocument();
  });

  it('renders the application name as the title, with a back link to the Applications list', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="overview" />);

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('my-app');
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.back)).toHaveAttribute(
      'href',
      '/app/digital_experience/?rangeFrom=now-7d&rangeTo=now'
    );
  });

  it('gives the Share action of the tab to the header', () => {
    const onClick = jest.fn();
    jest.mocked(useShareAction).mockReturnValue({ onClick });
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="errors" />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    expect(useShareAction).toHaveBeenCalledWith({
      serviceName: 'my-app',
      source: 'otel',
      tab: 'errors',
      report: undefined,
    });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('turns Compare on from the header of the EDOT Browser Overview, in the URL', async () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="overview" />);
    await openAppMenuOverflow();
    fireEvent.click(screen.getByTestId('digitalExperienceOverviewCompareToggle'));

    expect(useQueryParam).toHaveBeenCalledWith('compare');
    expect(setCompare).toHaveBeenCalledWith('true');
  });

  it('turns Compare off from the header when the URL has it on', async () => {
    mockCompare('true');
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="overview" />);
    await openAppMenuOverflow();
    fireEvent.click(screen.getByTestId('digitalExperienceOverviewCompareToggle'));

    expect(setCompare).toHaveBeenCalledWith(undefined);
  });

  it.each([
    ['another tab', 'otel', 'errors'],
    ['the Classic RUM Overview', 'classic', 'overview'],
  ] as const)('has no Compare on %s, whose panels have no previous period', (_, source, tab) => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source={source} selectedTab={tab} />);

    expect(screen.queryByTestId('digitalExperienceOverviewCompareToggle')).not.toBeInTheDocument();
  });

  it('has no Share button without a Share action', () => {
    jest.mocked(useShareAction).mockReturnValue(undefined);
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="overview" />);

    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
  });

  it('opens the Classic RUM dashboard in the environment selected in the list', async () => {
    jest
      .mocked(useEnvironment)
      .mockReturnValue({ environment: 'production', setEnvironment: jest.fn() });
    const ClassicRumDashboard = jest.fn((_props: { environment?: string }) => (
      <div data-test-subj="classicRumDashboard" />
    ));
    useKibanaServicesMock.mockReturnValue({
      ux: { getClassicRumDashboard: jest.fn().mockResolvedValue(ClassicRumDashboard) },
    } as unknown as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="classic" selectedTab="overview" />);

    await screen.findByTestId('classicRumDashboard');
    expect(ClassicRumDashboard.mock.calls[0][0]).toMatchObject({ environment: 'production' });
  });

  it('shows the loading state while the Classic RUM dashboard loads', () => {
    useKibanaServicesMock.mockReturnValue({
      ux: { getClassicRumDashboard: jest.fn(() => new Promise(() => {})) },
    } as unknown as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="classic" selectedTab="overview" />);

    expect(screen.getByTestId('digitalExperienceOverviewLoading')).toHaveTextContent(
      'Loading the Overview'
    );
  });

  it('renders an empty prompt when the dashboard cannot be loaded', async () => {
    useKibanaServicesMock.mockReturnValue({
      ux: { getClassicRumDashboard: jest.fn().mockRejectedValue(new Error('chunk failed')) },
    } as unknown as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="classic" selectedTab="overview" />);

    expect(await screen.findByTestId('digitalExperienceOverviewEmpty')).toBeInTheDocument();
  });

  it('renders an empty prompt without the ux plugin, as on serverless', async () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="classic" selectedTab="overview" />);

    expect(await screen.findByTestId('digitalExperienceOverviewEmpty')).toBeInTheDocument();
  });

  it('renders the OTel Overview without loading the Classic dashboard', async () => {
    const getClassicRumDashboard = jest.fn();
    useKibanaServicesMock.mockReturnValue({
      ux: { getClassicRumDashboard },
    } as unknown as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="overview" />);

    expect(await screen.findByTestId('otelOverview')).toHaveTextContent('my-app');
    expect(getClassicRumDashboard).not.toHaveBeenCalled();
    expect(screen.queryByTestId('classicRumDashboard')).not.toBeInTheDocument();
  });

  it('renders the OTel Overview without the ux plugin, as on serverless', async () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="overview" />);

    expect(await screen.findByTestId('otelOverview')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceOverviewEmpty')).not.toBeInTheDocument();
  });

  it('links the Overview, Sessions, Journeys, Errors, Network and Reports tabs of an EDOT Browser application', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="overview" />);

    const tabs = screen.getAllByTestId(/^digitalExperienceTab-/);
    expect(
      tabs.map((tab) => {
        return tab.getAttribute('data-test-subj');
      })
    ).toEqual([
      'digitalExperienceTab-overview',
      'digitalExperienceTab-sessions',
      'digitalExperienceTab-journeys',
      'digitalExperienceTab-errors',
      'digitalExperienceTab-network',
      'digitalExperienceTab-reports',
      'digitalExperienceTab-alerts',
    ]);
    expect(
      tabs.map((tab) => {
        return tab.getAttribute('href');
      })
    ).toEqual([
      '/overview-href',
      '/sessions-href',
      '/journeys-href',
      '/errors-href',
      '/network-href',
      '/reports-href',
      '/alerts-href',
    ]);
  });

  it('renders the journeys of the application on the Journeys tab', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="journeys" />);

    expect(screen.getByTestId('journeysTab')).toHaveTextContent('my-app');
    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'my-app', href: '/overview-href' },
      { text: 'Journeys' },
    ]);
  });

  it('renders the errors of the application on the Errors tab', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="errors" />);

    expect(screen.getByTestId('errorsTab')).toHaveTextContent('my-app');
    expect(screen.queryByTestId('otelOverview')).not.toBeInTheDocument();
    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'my-app', href: '/overview-href' },
      { text: 'Errors' },
    ]);
  });

  it('renders the requests and resources of the application on the Network tab', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="network" />);

    expect(screen.getByTestId('networkTab')).toHaveTextContent('my-app');
    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'my-app', href: '/overview-href' },
      { text: 'Network' },
    ]);
  });

  it('renders the report templates on the Reports tab', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="reports" />);

    expect(screen.getByTestId('reportsTab')).toBeInTheDocument();
    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'my-app', href: '/overview-href' },
      { text: 'Reports' },
    ]);
  });

  it('renders the scorecard under the Reports breadcrumb', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(
      <ApplicationPage
        serviceName="my-app"
        source="otel"
        selectedTab="reports"
        report="scorecard"
      />
    );

    expect(screen.getByTestId('scorecardReport')).toHaveTextContent('my-app');
    expect(screen.queryByTestId('reportsTab')).not.toBeInTheDocument();
    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'my-app', href: '/overview-href' },
      { text: 'Reports', href: '/reports-href' },
      { text: 'Weekly scorecard' },
    ]);
  });

  it.each(['errors', 'network', 'reports'] as const)(
    'replaces the %s route of a Classic RUM application with its Overview',
    (tab) => {
      useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

      render(<ApplicationPage serviceName="my-app" source="classic" selectedTab={tab} />);

      expect(historyReplace).toHaveBeenCalledWith('/my-app?source=classic');
      expect(screen.queryByTestId(`${tab}Tab`)).not.toBeInTheDocument();
      expect(screen.queryByTestId(`digitalExperienceTab-${tab}`)).not.toBeInTheDocument();
    }
  );

  it.each(['overview', 'errors'] as const)(
    'opens the mobile page, with the %s tab of the URL, for an EDOT mobile application',
    (tab) => {
      useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);
      jest.mocked(useApplicationLinks).mockClear();

      render(
        <ApplicationPage
          serviceName="shop-mobile"
          source="otel"
          applicationType="mobile"
          selectedTab={tab}
        />
      );

      expect(screen.getByTestId('mobileApplicationPage')).toHaveTextContent(`shop-mobile:${tab}`);
      // The mobile page owns its header and tabs: none of the web page renders.
      expect(screen.queryByTestId(APP_HEADER_TEST_SUBJECTS.title)).toBeNull();
      expect(screen.queryByTestId('otelOverview')).toBeNull();
      expect(useApplicationLinks).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['an EDOT Browser application', 'otel', undefined, 'otelOverview'],
    ['a web application', 'otel', 'web', 'otelOverview'],
  ] as const)('opens the web page for %s', (_, source, applicationType, overview) => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(
      <ApplicationPage
        serviceName="my-app"
        source={source}
        applicationType={applicationType}
        selectedTab="overview"
      />
    );

    expect(screen.getByTestId(overview)).toBeInTheDocument();
    expect(screen.queryByTestId('mobileApplicationPage')).toBeNull();
  });

  it("mounts a new mobile page per application, so none shows the previous one's KPIs", () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);
    const page = (serviceName: string) => (
      <ApplicationPage
        serviceName={serviceName}
        source="otel"
        applicationType="mobile"
        selectedTab="overview"
      />
    );

    const { rerender } = render(page('shop-mobile'));
    expect(screen.getByTestId('mobileApplicationPage')).toHaveTextContent('shop-mobile:overview');

    rerender(page('trailmap-android'));
    expect(screen.getByTestId('mobileApplicationPage')).toHaveTextContent(
      'trailmap-android:overview'
    );
  });

  it('never opens the mobile page for Classic RUM data, whatever its type', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(
      <ApplicationPage
        serviceName="my-app"
        source="classic"
        applicationType="mobile"
        selectedTab="overview"
      />
    );

    expect(screen.queryByTestId('mobileApplicationPage')).toBeNull();
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('my-app');
  });

  it('replaces the Crashes route of an EDOT Browser application, a mobile tab, with its Overview', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="crashes" />);

    expect(historyReplace).toHaveBeenCalled();
    expect(screen.queryByTestId('digitalExperienceTab-crashes')).not.toBeInTheDocument();
  });

  it('never redirects an EDOT Browser application', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="errors" />);

    expect(historyReplace).not.toHaveBeenCalled();
  });

  it('renders the sessions of the application on the Sessions tab', () => {
    const getClassicRumDashboard = jest.fn();
    useKibanaServicesMock.mockReturnValue({
      ux: { getClassicRumDashboard },
    } as unknown as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="sessions" />);

    expect(screen.getByTestId('sessionsTab')).toHaveTextContent('my-app');
    expect(screen.queryByTestId('otelOverview')).not.toBeInTheDocument();
    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'my-app', href: '/overview-href' },
      { text: 'Sessions' },
    ]);
    expect(getClassicRumDashboard).not.toHaveBeenCalled();
  });

  it('offers the session summaries settings from the header menu of the Sessions tab', async () => {
    const run = jest.fn();
    const openSettings = jest.fn();
    jest.mocked(useSessionsSettingsMenu).mockReturnValue({
      menuItem: {
        id: 'sessionsSettings',
        label: 'Session summaries settings',
        iconType: 'gear',
        overflow: true,
        testId: 'digitalExperienceSessionsSettings',
        run,
      },
      openSettings,
      flyout: <div data-test-subj="sessionsSettingsFlyout" />,
    });
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="sessions" />);
    await openAppMenuOverflow();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsSettings'));
    fireEvent.click(screen.getByTestId('sessionsTabSettings'));

    expect(useSessionsSettingsMenu).toHaveBeenCalledWith({ enabled: true });
    expect(run).toHaveBeenCalledTimes(1);
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('sessionsSettingsFlyout')).toBeInTheDocument();
  });

  it.each([
    ['another tab', 'otel', 'overview'],
    ['a Classic RUM application', 'classic', 'sessions'],
  ] as const)('leaves the session summaries settings out on %s', (_, source, tab) => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source={source} selectedTab={tab} />);

    expect(useSessionsSettingsMenu).toHaveBeenCalledWith({ enabled: false });
  });

  it('explains that a Classic RUM application has no sessions', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="classic" selectedTab="sessions" />);

    expect(screen.getByTestId('digitalExperienceSessionsUnavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('sessionsTab')).not.toBeInTheDocument();
  });

  it.each([
    ['overview', { filters: OVERVIEW_FILTERS, kuery: OVERVIEW_KUERY }],
    ['reports', { filters: OVERVIEW_FILTERS }],
    [
      'errors',
      {
        filters: { browser: OVERVIEW_FILTERS.browser },
        hasUnsupportedFilters: false,
        kuery: OVERVIEW_KUERY,
      },
    ],
    ['network', { filters: { browser: OVERVIEW_FILTERS.browser }, hasUnsupportedFilters: false }],
    ['sessions', SESSIONS_ALERT_FILTERS],
    ['alerts', {}],
  ] as const)('scopes the Alerts menu to the %s tab', (tab, expected) => {
    jest
      .mocked(useEnvironment)
      .mockReturnValue({ environment: 'production', setEnvironment: jest.fn() });
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab={tab} />);

    expect(useCreateAlertMenuItem).toHaveBeenLastCalledWith({
      serviceName: 'my-app',
      environment: 'production',
      ...expected,
    });
  });

  it('has no Alerts menu on a Classic RUM application', () => {
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="classic" selectedTab="overview" />);

    expect(useCreateAlertMenuItem).toHaveBeenLastCalledWith(undefined);
  });

  it.each([
    ['network', 'networkFacets'],
    ['errors', 'errorFacets'],
  ] as const)('warns when the %s alert cannot use a tab-specific filter', (tab, param) => {
    mockLocation.search = `?${param}=selected`;
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);
    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab={tab} />);
    mockLocation.search = '';
    expect(useCreateAlertMenuItem).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filters: { browser: OVERVIEW_FILTERS.browser },
        hasUnsupportedFilters: true,
      })
    );
  });

  it('opens a template from the Alerts submenu in the header overflow', async () => {
    const run = jest.fn();
    jest.mocked(useCreateAlertMenuItem).mockReturnValue({
      id: 'createAlert',
      label: 'Alerts',
      iconType: 'bell',
      testId: 'digitalExperienceHeaderCreateAlert',
      items: [{ id: 'js_error_rate', label: 'JS error rate', run }],
    });
    useKibanaServicesMock.mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    render(<ApplicationPage serviceName="my-app" source="otel" selectedTab="errors" />);
    await openAppMenuOverflow();
    fireEvent.click(screen.getByTestId('digitalExperienceHeaderCreateAlert'));
    fireEvent.click(await screen.findByText('JS error rate'));

    expect(run).toHaveBeenCalledTimes(1);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import type { VersionsResponse } from '../../../common/types/versions';
import { useRouteBreadcrumb } from '../../breadcrumbs/use_route_breadcrumb';
import { useApplicationData } from '../../hooks/use_application_data';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useApplicationsHref } from '../../hooks/use_applications_href';
import { useEnvironment } from '../../hooks/use_environment';
import { useFrustrationDashboardAvailable } from '../../hooks/use_frustration_dashboard_available';
import { useTimeRange } from '../../hooks/use_time_range';
import { VersionsPage } from './versions_page';

jest.mock('../../breadcrumbs/use_route_breadcrumb');
jest.mock('../../hooks/use_application_links');
jest.mock('../../hooks/use_applications_href');
jest.mock('../../hooks/use_application_data');
jest.mock('../../hooks/use_environment');
jest.mock('../../hooks/use_time_range');
jest.mock('../../hooks/use_frustration_dashboard_available');
// Its own test covers the pickers; here the page only has to give it the environments.
jest.mock('../../components/application_tab_toolbar', () => ({
  ApplicationTabToolbar: ({
    environments,
    onRefresh,
  }: {
    environments: string[] | undefined;
    onRefresh: () => void;
  }) => (
    <button type="button" data-test-subj="toolbar" onClick={onRefresh}>
      {(environments ?? []).join(',')}
    </button>
  ),
}));

const mockDashboardApi = { runInteractiveSave: jest.fn() };
jest.mock('./components/versions_dashboard', () => ({
  VersionsDashboard: (props: {
    serviceName: string;
    environment: string | undefined;
    timeRange: { rangeFrom: string; rangeTo: string };
    refreshCount: number;
    onApiChange?: (api: unknown) => void;
  }) => (
    <div data-test-subj="dashboard">
      {`${props.serviceName}|${props.environment}|${props.timeRange.rangeFrom}|${props.refreshCount}`}
      <button
        type="button"
        data-test-subj="publishDashboardApi"
        onClick={() => props.onApiChange?.(mockDashboardApi)}
      />
    </div>
  ),
}));
// Its own test covers the privilege and the redirect; here the page only has to give it the API.
jest.mock('../frustration/use_save_as_dashboard_menu', () => ({
  useSaveAsDashboardMenu: (api?: { runInteractiveSave: () => void }, testId?: string) =>
    api
      ? {
          items: [
            {
              id: 'saveAsDashboard',
              label: 'Save as dashboard',
              testId,
              run: () => api.runInteractiveSave(),
            },
          ],
        }
      : undefined,
}));
// Its own test covers the rows; here the page only has to give it the versions.
jest.mock('../application_details/otel_overview/components/versions_panel', () => ({
  VersionsPanel: (props: {
    versions: Array<{ version: string }>;
    isLoading: boolean;
    dashboardHref?: string;
    onSelectVersion: (version: string) => void;
  }) => (
    <div data-test-subj="nativePanel" data-dashboard-href={props.dashboardHref ?? ''}>
      {props.versions.map(({ version }) => (
        <button
          key={version}
          type="button"
          data-test-subj={`compare-${version}`}
          onClick={() => props.onSelectVersion(version)}
        />
      ))}
    </div>
  ),
}));
jest.mock('../application_details/otel_overview/components/version_comparison_flyout', () => ({
  VersionComparisonFlyout: ({ version, onClose }: { version: string; onClose: () => void }) => (
    <div data-test-subj="comparisonFlyout">
      {version}
      <button type="button" data-test-subj="closeFlyout" onClick={onClose} />
    </div>
  ),
}));

const versionsRefresh = jest.fn();

const VERSIONS: VersionsResponse = {
  serviceName: 'my-app',
  environments: ['production', 'staging'],
  versions: [
    {
      version: '2.0.0',
      firstSeen: 2000,
      lastSeen: 3000,
      isBaseline: false,
      sessions: 10,
      recordedSessions: 10,
      pageLoads: 10,
      lcp: null,
      inp: null,
      cls: null,
      jsErrors: 0,
      httpRequests: 0,
      failedHttpRequests: 0,
    },
  ],
  totalVersions: 1,
};

const mockVersions = (
  versions: Partial<ReturnType<typeof useApplicationData<VersionsResponse>>> = {}
) =>
  jest.mocked(useApplicationData).mockReturnValue({
    response: VERSIONS,
    isLoading: false,
    error: undefined,
    refresh: versionsRefresh,
    ...versions,
  } as ReturnType<typeof useApplicationData>);

const renderPage = (source: 'otel' | 'classic') =>
  render(<VersionsPage serviceName="my-app" source={source} />, {
    wrapper: MockAppHeaderProvider,
  });

// Waits for the lazily loaded dashboard, so it does not finish loading after the test.
const renderOtelPage = async () => {
  renderPage('otel');
  await screen.findByTestId('dashboard');
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useApplicationsHref).mockReturnValue('/applications-href');
  jest.mocked(useApplicationLinks).mockReturnValue({
    overviewHref: '/overview-href',
    overviewPath: '/my-app?source=otel',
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
  jest.mocked(useFrustrationDashboardAvailable).mockReturnValue(true);
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: 'production', setEnvironment: jest.fn() });
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom: 'now-24h', rangeTo: 'now' },
    isTimeRangeInUrl: true,
    setTimeRange: jest.fn(),
  });
  mockVersions();
});

describe('VersionsPage', () => {
  it('titles the page, describes it and goes back to the Overview of the application', async () => {
    await renderOtelPage();

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('Versions');
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.description)).toHaveTextContent(
      'service.version'
    );
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.back)).toHaveAttribute(
      'href',
      '/overview-href'
    );
  });

  it('registers the breadcrumbs: the application, linked to its Overview, then Versions', async () => {
    await renderOtelPage();

    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'my-app', href: '/overview-href' },
      { text: 'Versions' },
    ]);
  });

  it("gives the dashboard the application, the environment and the page's time range", async () => {
    await renderOtelPage();

    expect(screen.getByTestId('dashboard')).toHaveTextContent('my-app|production|now-24h|0');
  });

  it('gives the environment picker the environments of the versions response', async () => {
    await renderOtelPage();

    expect(screen.getByTestId('toolbar')).toHaveTextContent('production,staging');
  });

  it('refreshes the versions and the dashboard together', async () => {
    await renderOtelPage();

    fireEvent.click(screen.getByTestId('toolbar'));

    expect(versionsRefresh).toHaveBeenCalled();
    expect(screen.getByTestId('dashboard')).toHaveTextContent('my-app|production|now-24h|1');
  });

  it('offers to save the dashboard once it loads', async () => {
    await renderOtelPage();
    expect(
      screen.queryByTestId('digitalExperienceVersionsSaveAsDashboard')
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('publishDashboardApi'));
    await openAppMenuOverflow();
    fireEvent.click(await screen.findByTestId('digitalExperienceVersionsSaveAsDashboard'));

    expect(mockDashboardApi.runInteractiveSave).toHaveBeenCalled();
  });

  it('opens the comparison of a version above the dashboard and closes it again', async () => {
    await renderOtelPage();
    expect(screen.queryByTestId('comparisonFlyout')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('compare-2.0.0'));
    expect(screen.getByTestId('comparisonFlyout')).toHaveTextContent('2.0.0');

    fireEvent.click(screen.getByTestId('closeFlyout'));
    expect(screen.queryByTestId('comparisonFlyout')).not.toBeInTheDocument();
  });

  it('shows a retryable error in place of the table, and keeps the dashboard', async () => {
    mockVersions({ response: undefined, error: new Error('boom') });
    await renderOtelPage();

    expect(screen.getByTestId('digitalExperienceVersionsError')).toBeInTheDocument();
    expect(screen.queryByTestId('nativePanel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('digitalExperienceVersionsRetry'));
    expect(versionsRefresh).toHaveBeenCalled();
  });

  it('says what is missing without the Dashboard and Lens plugins', () => {
    jest.mocked(useFrustrationDashboardAvailable).mockReturnValue(false);

    renderPage('otel');

    expect(screen.getByTestId('digitalExperienceVersionsDashboardUnavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard')).not.toBeInTheDocument();
    expect(screen.getByTestId('nativePanel')).toBeInTheDocument();
  });

  it('needs EDOT Browser: a Classic RUM application gets a prompt', () => {
    renderPage('classic');

    expect(screen.getByTestId('digitalExperienceVersionsClassicUnavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nativePanel')).not.toBeInTheDocument();
  });
});

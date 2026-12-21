/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { VersionRow } from '../../../../../common/types/versions';
import { useFrustrationDashboardAvailable } from '../../../../hooks/use_frustration_dashboard_available';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import {
  SelectedPageFiltersProvider,
  type PageFilterName,
} from '../../../../components/page_filter_support';
import { VersionsPanel } from './versions_panel';

jest.mock('../../../../hooks/use_kibana_services');
jest.mock('../../../../hooks/use_frustration_dashboard_available');

const DAY = 24 * 60 * 60 * 1000;

const row = (overrides: Partial<VersionRow>): VersionRow => ({
  version: '4.12.0',
  firstSeen: Date.UTC(2026, 11, 1),
  lastSeen: Date.UTC(2026, 11, 14),
  isBaseline: false,
  sessions: 1200,
  recordedSessions: 1200,
  pageLoads: 2400,
  lcp: 2400,
  inp: 180,
  cls: 0.05,
  jsErrors: 24,
  httpRequests: 10000,
  failedHttpRequests: 100,
  ...overrides,
});

const VERSIONS: VersionRow[] = [
  row({
    version: '4.14.0-canary',
    firstSeen: Date.UTC(2026, 11, 14) - DAY / 2,
    sessions: 7,
    recordedSessions: 7,
    pageLoads: 12,
    lcp: null,
    cls: null,
    jsErrors: 0,
    httpRequests: 0,
    failedHttpRequests: 0,
  }),
  row({
    version: '4.13.0',
    firstSeen: Date.UTC(2026, 11, 8),
    sessions: 600,
    recordedSessions: 600,
  }),
  row({ version: '4.12.0' }),
];

const Providers = ({ children }: { children: React.ReactNode }) => (
  <I18nProvider>
    <EuiProvider>{children}</EuiProvider>
  </I18nProvider>
);

const renderPanel = ({
  versions = VERSIONS,
  totalVersions,
  isLoading = false,
  onSelectVersion = jest.fn(),
  dashboardHref,
  selectedPageFilters = [],
}: {
  selectedPageFilters?: readonly PageFilterName[];
  versions?: VersionRow[];
  totalVersions?: number;
  isLoading?: boolean;
  onSelectVersion?: (version: string) => void;
  dashboardHref?: string;
} = {}) =>
  render(
    <SelectedPageFiltersProvider value={selectedPageFilters}>
      <VersionsPanel
        versions={versions}
        totalVersions={totalVersions ?? versions.length}
        isLoading={isLoading}
        onSelectVersion={onSelectVersion}
        dashboardHref={dashboardHref}
      />
    </SelectedPageFiltersProvider>,
    { wrapper: Providers }
  );

beforeEach(() => {
  jest.mocked(useFrustrationDashboardAvailable).mockReturnValue(true);
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('VersionsPanel', () => {
  it('shows a row per version, in the order it is given, with its metrics', () => {
    renderPanel();

    expect(screen.getByRole('heading', { level: 2, name: 'Versions' })).toBeInTheDocument();
    const links = screen.getAllByTestId('digitalExperienceOverviewVersionLink');
    expect(links.map((link) => link.textContent)).toEqual(['4.14.0-canary', '4.13.0', '4.12.0']);
    const [, middle] = screen.getAllByRole('row').slice(1);
    expect(within(middle).getByText('600')).toBeInTheDocument();
    expect(within(middle).getByText('2.40 s')).toBeInTheDocument();
    expect(within(middle).getByText('180 ms')).toBeInTheDocument();
    expect(within(middle).getByText('0.050')).toBeInTheDocument();
  });

  it('leaves the failed requests empty and says so under a page filter, which cannot narrow them', () => {
    const cells = () =>
      screen
        .getAllByTestId('digitalExperienceOverviewVersionsColumn-failedHttpRatio')
        .map((cell) => cell.textContent);
    const { unmount } = renderPanel();
    expect(cells().some((text) => text !== '—')).toBe(true);
    unmount();

    renderPanel({ selectedPageFilters: ['pageUrl'] });

    expect(cells().every((text) => text === '—')).toBe(true);
    // What a page filter does narrow keeps its numbers.
    const [, middle] = screen.getAllByRole('row').slice(1);
    expect(within(middle).getByText('180 ms')).toBeInTheDocument();
    expect(screen.getByText(/doesn't apply to failed HTTP requests/)).toBeInTheDocument();
  });

  it('leaves a metric without a sample empty', () => {
    renderPanel({ versions: [VERSIONS[0]] });

    // LCP and CLS have no sample, the error and request rates no page load or request
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
  });

  it('flags a version with few sessions, so a canary reads as a small sample', () => {
    renderPanel();

    expect(screen.getAllByTestId('digitalExperienceOverviewVersionLowSample')).toHaveLength(1);
  });

  it('says that a version already running when the data starts was first seen then, or earlier', () => {
    renderPanel({ versions: [row({ version: '1.0.0', isBaseline: true })] });

    expect(screen.getByText(/or earlier/)).toBeInTheDocument();
  });

  it('flags a sampled version by its recorded sessions, not the sessions they stand for', () => {
    renderPanel({ versions: [row({ version: '5.0.0', sessions: 700, recordedSessions: 7 })] });

    expect(screen.getByTestId('digitalExperienceOverviewVersionLowSample')).toBeInTheDocument();
  });

  it('opens the comparison of the version that is selected', () => {
    const onSelectVersion = jest.fn();
    renderPanel({ onSelectVersion });

    fireEvent.click(screen.getByText('4.13.0'));

    expect(onSelectVersion).toHaveBeenCalledWith('4.13.0');
  });

  it('says how many versions it leaves out', () => {
    renderPanel({ totalVersions: 40 });

    expect(screen.getByText(/Showing the busiest and newest 3 of 40 versions/)).toBeInTheDocument();
  });

  it('says that no version was reported when there is none', () => {
    renderPanel({ versions: [] });

    expect(screen.getByTestId('digitalExperienceOverviewVersionsEmpty')).toHaveTextContent(
      'service.version'
    );
  });

  it('links the versions dashboard from its header', () => {
    renderPanel({ dashboardHref: '/versions-href' });

    expect(screen.getByTestId('digitalExperienceOverviewVersionsDashboardLink')).toHaveAttribute(
      'href',
      '/versions-href'
    );
  });

  it('has no link without a dashboard page to open, or without the plugins it needs', () => {
    renderPanel();
    expect(
      screen.queryByTestId('digitalExperienceOverviewVersionsDashboardLink')
    ).not.toBeInTheDocument();

    jest.mocked(useFrustrationDashboardAvailable).mockReturnValue(false);
    renderPanel({ dashboardHref: '/versions-href' });
    expect(
      screen.queryByTestId('digitalExperienceOverviewVersionsDashboardLink')
    ).not.toBeInTheDocument();
  });
});

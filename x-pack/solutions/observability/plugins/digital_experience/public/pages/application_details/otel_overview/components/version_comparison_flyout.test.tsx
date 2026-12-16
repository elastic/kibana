/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type {
  VersionComparisonResponse,
  VersionMetrics,
  VersionRow,
} from '../../../../../common/types/versions';
import { useApplicationData } from '../../../../hooks/use_application_data';
import { useApplicationLinks } from '../../../../hooks/use_application_links';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { versionTrendsRequestOf } from '../utils/versions_request';
import { VersionComparisonFlyout } from './version_comparison_flyout';

jest.mock('../../../../hooks/use_kibana_services');
jest.mock('../../../../hooks/use_application_data');
jest.mock('../../../../hooks/use_application_links');
// Tells the two requests apart, so each answers with its own response
jest.mock('../utils/versions_request', () => ({
  versionComparisonRequestOf: () => 'comparison',
  versionTrendsRequestOf: jest.fn(() => 'trends'),
}));
// The charts draw on a canvas; what they are given is what matters here
jest.mock('./version_trend_charts', () => ({
  VersionTrendCharts: ({
    baselineVersions,
    baselineLabel,
  }: {
    baselineVersions: string[];
    baselineLabel: string;
  }) => {
    const { createElement } = jest.requireActual('react');
    return createElement(
      'div',
      {
        'data-test-subj': 'digitalExperienceOverviewVersionTrends',
        'data-baseline': baselineVersions.join(','),
      },
      baselineLabel
    );
  },
}));

const metrics = (overrides: Partial<VersionMetrics> = {}): VersionMetrics => ({
  sessions: 1000,
  recordedSessions: 1000,
  pageLoads: 2000,
  lcp: 2000,
  inp: 200,
  cls: 0.1,
  jsErrors: 20,
  httpRequests: 10000,
  failedHttpRequests: 100,
  ...overrides,
});

const rowOf = (version: string, firstSeen: number, overrides: Partial<VersionMetrics> = {}) =>
  ({
    version,
    firstSeen,
    lastSeen: firstSeen + 1000,
    isBaseline: false,
    ...metrics(overrides),
  }) as VersionRow;

const RESPONSE: VersionComparisonResponse = {
  version: rowOf('4.13.0', Date.UTC(2026, 11, 8), { lcp: 3000, jsErrors: 100 }),
  previous: rowOf('4.12.0', Date.UTC(2026, 11, 1)),
  earlierVersions: 3,
  allPrevious: { versions: 3, metrics: metrics({ lcp: 2950 }) },
  newErrorGroups: [
    { fingerprint: 'abc', type: 'TypeError', message: 'x is undefined', events: 14 },
    { fingerprint: 'def', type: null, message: null, events: 3 },
  ],
  hasMoreNewErrorGroups: false,
};

const Providers = ({ children }: { children: React.ReactNode }) => (
  <I18nProvider>
    <EuiProvider>{children}</EuiProvider>
  </I18nProvider>
);

const mockData = (data: Partial<ReturnType<typeof useApplicationData>>) =>
  jest.mocked(useApplicationData).mockImplementation(
    (_serviceName: string, request: unknown) =>
      ({
        response: undefined,
        isLoading: false,
        error: undefined,
        refresh: jest.fn(),
        ...(request === 'comparison' ? data : {}),
      }) as ReturnType<typeof useApplicationData>
  );

const renderFlyout = (
  version = '4.13.0',
  props: Partial<React.ComponentProps<typeof VersionComparisonFlyout>> = {}
) =>
  render(
    <VersionComparisonFlyout
      serviceName="storefront-web"
      version={version}
      searchParams={{}}
      onClose={jest.fn()}
      {...props}
    />,
    { wrapper: Providers }
  );

const baselinePicker = () => screen.getByTestId('digitalExperienceOverviewVersionBaseline');

const sessionsHref = jest.fn(
  (query: { appVersion?: string } = {}) => `/sessions?appVersion=${query.appVersion}`
);
const versionErrorsHref = jest.fn(
  (version: string, errorGroup?: string) =>
    `/errors?version=${version}${errorGroup ? `&errorGroup=${errorGroup}` : ''}`
);

beforeEach(() => {
  jest
    .mocked(useApplicationLinks)
    .mockReturnValue({ versionErrorsHref, sessionsHref } as unknown as ReturnType<
      typeof useApplicationLinks
    >);
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('VersionComparisonFlyout', () => {
  it('compares the version with the one before it, calling a regression worse', () => {
    mockData({ response: RESPONSE });

    renderFlyout();

    expect(screen.getByRole('heading', { name: 'Version 4.13.0' })).toBeInTheDocument();
    expect(
      screen.getByTestId('digitalExperienceOverviewVersionComparisonTable')
    ).toBeInTheDocument();
    // 3 s against 2 s, and 5 times the errors per page load
    expect(screen.getByTestId('digitalExperienceOverviewVersionVerdict-lcp')).toHaveTextContent(
      /Worse/
    );
    expect(
      screen.getByTestId('digitalExperienceOverviewVersionVerdict-jsErrorsPerLoad')
    ).toHaveTextContent(/Worse/);
    // Nothing changed in these
    expect(screen.getByTestId('digitalExperienceOverviewVersionVerdict-inp')).toHaveTextContent(
      /About the same/
    );
  });

  it('links to the errors and the sessions of the version, and each new error group to its group in them', () => {
    mockData({ response: RESPONSE });

    renderFlyout();

    expect(screen.getByTestId('digitalExperienceOverviewVersionSessionsLink')).toHaveAttribute(
      'href',
      '/sessions?appVersion=4.13.0'
    );
    // The stats on top are the links, with the version's numbers
    expect(screen.getByTestId('digitalExperienceOverviewVersionStat-sessions')).toHaveTextContent(
      /Sessions\s*1,?000/
    );
    expect(screen.getByTestId('digitalExperienceOverviewVersionStat-jsErrors')).toHaveTextContent(
      /JS errors\s*100/
    );
    expect(screen.getByTestId('digitalExperienceOverviewVersionErrorsLink')).toHaveAttribute(
      'href',
      '/errors?version=4.13.0'
    );
    const groups = screen.getAllByTestId('digitalExperienceOverviewVersionErrorGroupLink');
    expect(groups.map((link) => link.getAttribute('href'))).toEqual([
      '/errors?version=4.13.0&errorGroup=abc',
      '/errors?version=4.13.0&errorGroup=def',
    ]);
  });

  it('links neither tab for a version longer than their filters allow, but shows its numbers', () => {
    mockData({ response: RESPONSE });

    renderFlyout('v'.repeat(300));

    expect(screen.queryByTestId('digitalExperienceOverviewVersionSessionsLink')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceOverviewVersionErrorsLink')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceOverviewVersionErrorGroupLink')).toBeNull();
    expect(screen.getByTestId('digitalExperienceOverviewVersionStat-jsErrors')).toHaveTextContent(
      '100'
    );
    expect(screen.getByTestId('digitalExperienceOverviewVersionNewErrors')).toHaveTextContent(
      'TypeError'
    );
  });

  it('leaves the Overview filters out of its links where it ignores them', () => {
    mockData({ response: RESPONSE });

    renderFlyout('4.13.0', { ignoresOverviewFilters: true });

    expect(sessionsHref).toHaveBeenCalledWith({
      browser: undefined,
      os: undefined,
      country: undefined,
      appVersion: '4.13.0',
    });
    expect(versionErrorsHref).toHaveBeenCalledWith('4.13.0', undefined, { keepFilters: false });
    expect(versionErrorsHref).toHaveBeenCalledWith('4.13.0', 'abc', { keepFilters: false });
  });

  it('lets the first version be compared with a later one', () => {
    mockData({
      response: {
        ...RESPONSE,
        previous: null,
        allPrevious: null,
        earlierVersions: 0,
        newErrorGroups: [],
      },
    });
    renderFlyout('4.13.0', {
      versions: [rowOf('4.14.0', Date.UTC(2026, 11, 9)), rowOf('4.13.0', Date.UTC(2026, 11, 8))],
    });

    // Nothing is picked: it says that it's the first version, and offers the later one
    expect(screen.getByTestId('digitalExperienceOverviewVersionFirst')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Latest version (4.14.0)' })).toBeInTheDocument();

    fireEvent.change(baselinePicker(), { target: { value: 'version:4.14.0' } });

    expect(screen.getByTestId('digitalExperienceOverviewVersionComparisonTable')).toHaveTextContent(
      '4.14.0'
    );
  });

  it('asks for the trends of the previous version when the table leaves it out', () => {
    mockData({ response: RESPONSE });

    renderFlyout('4.13.0', {
      versions: [rowOf('4.13.0', Date.UTC(2026, 11, 8)), rowOf('4.11.0', Date.UTC(2026, 10, 20))],
    });

    expect(jest.mocked(versionTrendsRequestOf).mock.calls.at(-1)?.[1]).toEqual([
      '4.13.0',
      '4.12.0',
      '4.11.0',
    ]);
  });

  describe('summary', () => {
    const summary = () => screen.getByTestId('digitalExperienceOverviewVersionSummary');
    const withVersion = (
      overrides: Partial<VersionMetrics>,
      response: Partial<VersionComparisonResponse> = {}
    ) =>
      mockData({
        response: {
          ...RESPONSE,
          version: rowOf('4.13.0', Date.UTC(2026, 11, 8), overrides),
          ...response,
        },
      });

    it('names what got clearly worse, and the error groups the version brought', () => {
      mockData({ response: RESPONSE });

      renderFlyout();

      expect(summary()).toHaveTextContent(
        'Worse than 4.12.0 in LCP (p75) and JS errors per page load'
      );
      expect(summary()).toHaveTextContent('2 new JS error groups.');
    });

    it('calls a small change slight, and the comparison no clear change', () => {
      withVersion({ lcp: 2080 }, { newErrorGroups: [] });

      renderFlyout();

      expect(screen.getByTestId('digitalExperienceOverviewVersionVerdict-lcp')).toHaveTextContent(
        /Slightly worse/
      );
      expect(summary()).toHaveTextContent('No clear change from 4.12.0');
    });

    it('names what got clearly better', () => {
      withVersion({ lcp: 1500 }, { newErrorGroups: [] });

      renderFlyout();

      expect(summary()).toHaveTextContent('Better than 4.12.0 in LCP (p75)');
    });

    it('leads with the new error groups when no metric got worse', () => {
      withVersion({});

      renderFlyout();

      expect(summary()).toHaveTextContent('2 new JS error groups');
    });

    it('is left out while a version has too few sessions', () => {
      withVersion({ recordedSessions: 5, lcp: 9000 });

      renderFlyout();

      expect(screen.queryByTestId('digitalExperienceOverviewVersionSummary')).toBeNull();
    });
  });

  it('shows the sessions of both sides of the comparison', () => {
    mockData({ response: RESPONSE });

    renderFlyout();

    const sample = screen.getByTestId('digitalExperienceOverviewVersionSample');
    expect(sample).toHaveTextContent(/4\.13\.0: 1,?000 sessions, 2,?000 page loads/);
    expect(sample).toHaveTextContent(/4\.12\.0: 1,?000 sessions, 2,?000 page loads/);
  });

  it('has no baseline choice when the only version before it is the previous one', () => {
    mockData({
      response: {
        ...RESPONSE,
        earlierVersions: 1,
        allPrevious: { versions: 1, metrics: metrics() },
      },
    });

    renderFlyout();

    expect(screen.queryByTestId('digitalExperienceOverviewVersionBaseline')).toBeNull();
    expect(
      screen.getByTestId('digitalExperienceOverviewVersionComparisonTable')
    ).toBeInTheDocument();
  });

  it('offers the previous version, all previous ones and the other versions of the table', () => {
    mockData({ response: RESPONSE });

    renderFlyout('4.13.0', {
      versions: [
        rowOf('4.14.0-canary', Date.UTC(2026, 11, 9)),
        rowOf('4.13.0', Date.UTC(2026, 11, 8)),
        rowOf('4.12.0', Date.UTC(2026, 11, 1)),
        rowOf('4.11.0', Date.UTC(2026, 10, 20)),
      ],
    });

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Previous version (4.12.0)',
      'All previous versions (3)',
      'Latest version (4.14.0-canary)',
      '4.11.0',
    ]);
    // The charts color the previous version as the baseline
    expect(screen.getByTestId('digitalExperienceOverviewVersionTrends')).toHaveAttribute(
      'data-baseline',
      '4.12.0'
    );
  });

  it('offers no latest version when the compared one is the newest', () => {
    mockData({ response: RESPONSE });

    renderFlyout('4.13.0', {
      versions: [
        rowOf('4.13.0', Date.UTC(2026, 11, 8)),
        rowOf('4.12.0', Date.UTC(2026, 11, 1)),
        rowOf('4.11.0', Date.UTC(2026, 10, 20)),
      ],
    });

    expect(screen.queryByRole('option', { name: /Latest version/ })).toBeNull();
  });

  it('compares with another version of the table when picked', () => {
    mockData({ response: RESPONSE });
    renderFlyout('4.13.0', {
      versions: [
        rowOf('4.13.0', Date.UTC(2026, 11, 8)),
        rowOf('4.12.0', Date.UTC(2026, 11, 1)),
        rowOf('4.11.0', Date.UTC(2026, 10, 20), { lcp: 3000, jsErrors: 100 }),
      ],
    });

    fireEvent.change(baselinePicker(), { target: { value: 'version:4.11.0' } });

    const table = screen.getByTestId('digitalExperienceOverviewVersionComparisonTable');
    expect(table).toHaveTextContent('4.11.0');
    // Same LCP and errors as 4.11.0, so no metric got clearly worse
    expect(screen.getByTestId('digitalExperienceOverviewVersionSummary')).toHaveTextContent(
      '2 new JS error groups'
    );
    expect(screen.getByTestId('digitalExperienceOverviewVersionTrends')).toHaveAttribute(
      'data-baseline',
      '4.11.0'
    );
  });

  it('colors the versions of the table before it as the pooled baseline', () => {
    mockData({ response: RESPONSE });
    renderFlyout('4.13.0', {
      versions: [
        rowOf('4.14.0', Date.UTC(2026, 11, 9)),
        rowOf('4.13.0', Date.UTC(2026, 11, 8)),
        rowOf('4.12.0', Date.UTC(2026, 11, 1)),
        rowOf('4.11.0', Date.UTC(2026, 10, 20)),
      ],
    });

    fireEvent.change(baselinePicker(), { target: { value: 'all' } });

    expect(screen.getByTestId('digitalExperienceOverviewVersionTrends')).toHaveAttribute(
      'data-baseline',
      '4.11.0,4.12.0'
    );
  });

  it('closes from the footer, and links to the dashboard where there is one to open', () => {
    mockData({ response: RESPONSE });
    const onClose = jest.fn();
    const { unmount } = renderFlyout('4.13.0', { onClose, dashboardHref: '/versions' });

    expect(
      screen.getByTestId('digitalExperienceOverviewVersionComparisonDashboardLink')
    ).toHaveAttribute('href', '/versions');
    fireEvent.click(screen.getByTestId('digitalExperienceOverviewVersionComparisonClose'));
    expect(onClose).toHaveBeenCalled();
    unmount();

    // On the versions page, which is the dashboard
    renderFlyout();
    expect(
      screen.queryByTestId('digitalExperienceOverviewVersionComparisonDashboardLink')
    ).toBeNull();
  });

  it('compares with all the versions before it when asked', () => {
    mockData({ response: RESPONSE });
    renderFlyout();

    fireEvent.change(baselinePicker(), { target: { value: 'all' } });

    // 3.0 s against 2.95 s is 1.7% more, within the noise
    expect(screen.getByTestId('digitalExperienceOverviewVersionVerdict-lcp')).toHaveTextContent(
      /About the same/
    );
  });

  it('lists the error groups that the version brought', () => {
    mockData({ response: RESPONSE });

    renderFlyout();

    const list = screen.getByTestId('digitalExperienceOverviewVersionNewErrors');
    expect(list).toHaveTextContent('TypeError');
    expect(list).toHaveTextContent('x is undefined');
    expect(list).toHaveTextContent('14');
    expect(list).toHaveTextContent('Unknown');
  });

  it('says so when the version brought no error group', () => {
    mockData({ response: { ...RESPONSE, newErrorGroups: [] } });

    renderFlyout();

    expect(screen.getByTestId('digitalExperienceOverviewVersionNoNewErrors')).toHaveTextContent(
      'No JS error group is new in this version.'
    );
  });

  it('gives no verdict, and says why, while a version has too few sessions', () => {
    mockData({
      response: {
        ...RESPONSE,
        version: rowOf('4.13.0', Date.UTC(2026, 11, 8), {
          sessions: 500,
          recordedSessions: 5,
          lcp: 9000,
        }),
      },
    });

    renderFlyout();

    expect(
      screen.getByTestId('digitalExperienceOverviewVersionLowSampleCallout')
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceOverviewVersionVerdict-lcp')
    ).not.toBeInTheDocument();
  });

  it('falls back to all the versions before it when the one before it has no traffic', () => {
    mockData({ response: { ...RESPONSE, previous: null } });

    renderFlyout();

    // The pooled baseline is what there is: no choice, and the table compares with it
    expect(screen.queryByTestId('digitalExperienceOverviewVersionBaseline')).toBeNull();
    expect(screen.getByTestId('digitalExperienceOverviewVersionComparisonTable')).toHaveTextContent(
      'All previous'
    );
    expect(
      screen.getByTestId('digitalExperienceOverviewVersionComparisonTable')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceOverviewVersionFirst')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceOverviewVersionVerdict-lcp')).toBeInTheDocument();
  });

  it('keeps the verdict of a change from zero, which has no share to show', () => {
    mockData({
      response: {
        ...RESPONSE,
        version: rowOf('4.13.0', Date.UTC(2026, 11, 8), { jsErrors: 40 }),
        previous: rowOf('4.12.0', Date.UTC(2026, 11, 1), { jsErrors: 0 }),
      },
    });

    renderFlyout();

    expect(
      screen.getByTestId('digitalExperienceOverviewVersionVerdict-jsErrorsPerLoad')
    ).toHaveTextContent(/^Worse$/);
  });

  it('has nothing to compare the first version with, and none of its groups are new', () => {
    mockData({
      response: {
        ...RESPONSE,
        previous: null,
        allPrevious: null,
        earlierVersions: 0,
        newErrorGroups: [],
      },
    });

    renderFlyout();

    expect(screen.getByTestId('digitalExperienceOverviewVersionFirst')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceOverviewVersionNoNewErrors')).toHaveTextContent(
      'first version'
    );
  });

  it('says that the versions before it have no data, rather than calling it the first version', () => {
    mockData({ response: { ...RESPONSE, previous: null, allPrevious: null } });

    renderFlyout();

    expect(
      screen.getByTestId('digitalExperienceOverviewVersionEarlierWithoutData')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceOverviewVersionFirst')).not.toBeInTheDocument();
  });

  it('does not call the first sighting of a version that was already running its release', () => {
    mockData({
      response: {
        ...RESPONSE,
        version: { ...RESPONSE.version!, isBaseline: true },
      },
    });

    renderFlyout();

    expect(screen.getByText(/Already running when the data starts/)).toBeInTheDocument();
    expect(screen.queryByText(/^First seen/)).not.toBeInTheDocument();
  });

  it('says that the version has no data in the time range', () => {
    mockData({
      response: { ...RESPONSE, version: null, previous: null, allPrevious: null },
    });

    renderFlyout();

    expect(screen.getByTestId('digitalExperienceOverviewVersionNoData')).toBeInTheDocument();
  });

  it('shows the error with a way to try again', () => {
    const refresh = jest.fn();
    mockData({ error: new Error('boom'), refresh });

    renderFlyout();
    fireEvent.click(screen.getByTestId('digitalExperienceOverviewVersionComparisonRetry'));

    expect(refresh).toHaveBeenCalled();
  });

  it('shows a skeleton while loading', () => {
    mockData({ isLoading: true });

    renderFlyout();

    expect(
      screen.getByTestId('digitalExperienceOverviewVersionComparisonLoading')
    ).toBeInTheDocument();
  });
});

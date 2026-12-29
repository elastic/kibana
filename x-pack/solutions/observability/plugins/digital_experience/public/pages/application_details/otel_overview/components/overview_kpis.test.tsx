/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ComponentProps } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../../../../../common/feature';
import type { OverviewPercentile } from '../../../../../common/overview_filters';
import type { ApplicationOverviewKpisResponse } from '../../../../../common/types/overview';
import type { OverviewDiscoverHrefs } from '../hooks/use_overview_discover_hrefs';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import {
  NO_PAGE_FILTER_SCOPE,
  type PageFilterScope,
} from '../../../../../common/page_filter_scope';
import { PageFilterScopeProvider } from '../../../../hooks/use_page_filter_scope';
import { OverviewKpis } from './overview_kpis';

jest.mock('../../../../hooks/use_kibana_services');

const mockOpenCreateAlert = jest.fn();
jest.mock('../../../alerts/create_alert_context', () => ({
  useCreateAlert: () => ({ canManageRules: true, openCreateAlert: mockOpenCreateAlert }),
}));
// The badge's color as an attribute, rather than EUI's generated class names.
jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  return {
    ...actual,
    EuiBadge: ({
      color,
      children,
      'data-test-subj': dataTestSubj,
    }: {
      color: string;
      children: React.ReactNode;
      'data-test-subj': string;
    }) => (
      <span data-test-subj={dataTestSubj} data-color={color}>
        {children}
      </span>
    ),
  };
});

const compared = (value: number | null, previous: number | null) => ({
  value,
  previous,
  delta: value !== null && previous !== null ? value - previous : null,
});

const KPIS: ApplicationOverviewKpisResponse = {
  percentile: 75,
  sessions: compared(400, 500),
  errorFreeSessions: compared(0.95, 0.9),
  pageLoads: compared(1533, 1533),
  loadTime: compared(2412.5, 2000),
  jsErrors: compared(42, 30),
  failedHttpRequests: compared(0.125, 0.1),
  requestLatency: compared(180.4, 200),
  experienceScore: compared(0.6, 0.7),
  apdexThreshold: { thresholdMs: 3000, isDefault: true },
  discover: {
    sessions: 'FROM sessions',
    errorFreeSessions: 'FROM errors',
    pageLoads: 'FROM page-loads',
    loadTime: 'FROM load-time',
    jsErrors: 'FROM js-errors',
    failedHttpRequests: 'FROM failed-requests',
    requestLatency: 'FROM latency',
  },
  counts: {
    sessionsWithErrors: 20,
    loadTimeSamples: 1500,
    experience: { good: 55, tolerating: 10, frustrated: 35 },
    experienceSamples: 100,
    httpRequests: 400,
    failedHttpRequests: 50,
  },
};

const renderKpis = ({
  kpis = KPIS,
  isLoading = false,
  isComparing = false,
  percentile = 75,
  discoverHrefs = {},
  alertContext,
  hasPageFilterOrQuery = false,
  pageFilterScope = NO_PAGE_FILTER_SCOPE,
  onApdexThresholdSaved = jest.fn(),
}: {
  pageFilterScope?: PageFilterScope;
  onApdexThresholdSaved?: () => void;
  hasPageFilterOrQuery?: boolean;
  alertContext?: ComponentProps<typeof OverviewKpis>['alertContext'];
  discoverHrefs?: OverviewDiscoverHrefs;
  kpis?: ApplicationOverviewKpisResponse;
  isLoading?: boolean;
  isComparing?: boolean;
  percentile?: OverviewPercentile;
} = {}) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <PageFilterScopeProvider value={pageFilterScope}>
          <OverviewKpis
            serviceName="shop"
            onApdexThresholdSaved={onApdexThresholdSaved}
            kpis={isLoading ? undefined : kpis}
            percentile={percentile}
            discoverHrefs={discoverHrefs}
            isComparing={isComparing}
            isLoading={isLoading}
            alertContext={alertContext}
            hasPageFilterOrQuery={hasPageFilterOrQuery}
          />
        </PageFilterScopeProvider>
      </EuiProvider>
    </I18nProvider>
  );

const mockCapabilities = (canSave: boolean) =>
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
    application: { capabilities: { [DIGITAL_EXPERIENCE_FEATURE_ID]: { save: canSave } } },
  } as unknown as ReturnType<typeof useKibanaServices>);

const kpi = (name: string) => screen.getByTestId(`digitalExperienceOverview${name}`);

beforeEach(() => {
  mockOpenCreateAlert.mockClear();
  mockCapabilities(true);
});

describe('OverviewKpis', () => {
  it("starts the alert of a tile from the view's filters and KQL query", () => {
    const alertContext = {
      serviceName: 'shop',
      environment: 'production',
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
      kuery: 'user_agent.name : "Chrome"',
    };
    renderKpis({ alertContext });

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewSessionsCreateAlert'));

    expect(mockOpenCreateAlert).toHaveBeenCalledWith({
      ...alertContext,
      templateId: 'traffic_drop',
      metric: 'sessions',
    });
  });

  it('opens the events behind a tile in Discover, where it has a link', () => {
    renderKpis({
      discoverHrefs: {
        pageLoads: '/app/discover#/?page-loads',
        jsErrors: '/app/discover#/?errors',
      },
    });

    expect(screen.getByTestId('digitalExperienceOverviewPageLoadsDiscover')).toHaveAttribute(
      'href',
      '/app/discover#/?page-loads'
    );
    expect(screen.getByTestId('digitalExperienceOverviewJsErrorsDiscover')).toHaveAttribute(
      'href',
      '/app/discover#/?errors'
    );
    expect(
      screen.queryByTestId('digitalExperienceOverviewSessionsDiscover')
    ).not.toBeInTheDocument();
  });

  it('shows no Discover button without a link', () => {
    renderKpis();

    expect(
      screen.queryByTestId('digitalExperienceOverviewPageLoadsDiscover')
    ).not.toBeInTheDocument();
  });

  it('shows every metric with its unit', () => {
    renderKpis();

    expect(kpi('Sessions')).toHaveTextContent('400');
    expect(kpi('ErrorFreeSessions')).toHaveTextContent('95%');
    expect(kpi('PageLoads')).toHaveTextContent('1,533');
    expect(kpi('LoadTime')).toHaveTextContent('2.41 s');
    expect(kpi('LoadTime')).toHaveTextContent('Load time (p75)');
    expect(kpi('JsErrors')).toHaveTextContent('42');
    expect(kpi('FailedHttp')).toHaveTextContent('12.5%');
    expect(kpi('RequestLatency')).toHaveTextContent('180 ms');
  });

  it('shows the Session Apdex first with two decimals, its change and the sessions by rating', () => {
    renderKpis({ isComparing: true });

    const tiles = screen.getByTestId('digitalExperienceOverviewKpis').children;
    expect(tiles[0]).toContainElement(kpi('ExperienceScore'));
    expect(kpi('ExperienceScore')).toHaveTextContent('Session Apdex');
    const value = screen.getByTestId('digitalExperienceOverviewExperienceScoreValue');
    expect(value).toHaveTextContent('0.60');
    expect(within(value).getByText('0.60')).toHaveAttribute('data-rating', 'poor');
    expect(screen.getByTestId('digitalExperienceOverviewExperienceScoreChange')).toHaveTextContent(
      '−0.10'
    );
    expect(screen.getByTestId('digitalExperienceOverviewExperienceScoreCounts')).toHaveTextContent(
      '35 frustrated · 10 tolerating · 55 good'
    );
  });

  it('leaves the Session Apdex unrated below 30 sessions', () => {
    renderKpis({
      kpis: {
        ...KPIS,
        counts: {
          ...KPIS.counts,
          experience: { good: 10, tolerating: 2, frustrated: 0 },
          experienceSamples: 12,
        },
      },
    });

    expect(
      within(screen.getByTestId('digitalExperienceOverviewExperienceScoreValue')).getByText('0.60')
    ).toHaveAttribute('data-rating', 'unrated');
  });

  it('counts recorded sessions for the floor: 10 recorded at a rate of 0.1 stay unrated', () => {
    renderKpis({
      kpis: {
        ...KPIS,
        counts: {
          ...KPIS.counts,
          experience: { good: 50, tolerating: 40, frustrated: 10 },
          experienceSamples: 10,
        },
      },
    });

    expect(
      within(screen.getByTestId('digitalExperienceOverviewExperienceScoreValue')).getByText('0.60')
    ).toHaveAttribute('data-rating', 'unrated');
  });

  it('rounds the weighted counts of the ratings line to integers', () => {
    renderKpis({
      kpis: {
        ...KPIS,
        counts: {
          ...KPIS.counts,
          experience: { good: 549.6, tolerating: 10.4, frustrated: 34.5 },
        },
      },
    });

    expect(screen.getByTestId('digitalExperienceOverviewExperienceScoreCounts')).toHaveTextContent(
      '35 frustrated · 10 tolerating · 550 good'
    );
  });

  it('says a page filter or a query does not apply to the Session Apdex', () => {
    renderKpis({
      kpis: { ...KPIS, experienceScore: compared(null, null) },
      hasPageFilterOrQuery: true,
    });

    expect(screen.getByTestId('digitalExperienceOverviewExperienceScoreValue')).toHaveTextContent(
      '—'
    );
    expect(screen.getByTestId('digitalExperienceOverviewExperienceScoreCounts')).toHaveTextContent(
      "Session Apdex is per application, so a page filter or a query doesn't apply to it. The Apdex of each page is in Top pages."
    );
  });

  it('says the sessions are not summarized without a page filter or a query', () => {
    renderKpis({ kpis: { ...KPIS, experienceScore: compared(null, null) } });

    const hint = screen.getByTestId('digitalExperienceOverviewExperienceScoreCounts');
    expect(hint).toHaveTextContent(
      "Sessions aren't summarized for the whole time range, so they can't be rated."
    );
    expect(hint).not.toHaveTextContent(/page filter/);
  });

  it('shows the T that rates the sessions under the Session Apdex, with no Apdex of the page loads', () => {
    renderKpis();

    expect(kpi('ExperienceScore')).toContainElement(
      screen.getByTestId('digitalExperienceOverviewApdexThreshold')
    );
    expect(screen.getByTestId('digitalExperienceOverviewApdexThreshold')).toHaveTextContent(
      'T = 3 s (default)'
    );
    expect(screen.queryByTestId('digitalExperienceOverviewApdex')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceOverviewApdexValue')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceOverviewApdexSamples')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceApdexInfo')).not.toBeInTheDocument();
    expect(kpi('ExperienceScore')).not.toHaveTextContent('page loads');
  });

  it('shows a set target without "default"', () => {
    renderKpis({
      kpis: { ...KPIS, apdexThreshold: { thresholdMs: 2500, isDefault: false } },
    });

    expect(screen.getByTestId('digitalExperienceOverviewApdexThreshold')).toHaveTextContent(
      /^T = 2\.5 s$/
    );
  });

  it('keeps the target and the edit button when there is no Session Apdex', () => {
    renderKpis({ kpis: { ...KPIS, experienceScore: compared(null, null) } });

    expect(screen.getByTestId('digitalExperienceOverviewApdexThreshold')).toHaveTextContent(
      'T = 3 s (default)'
    );
    expect(screen.getByTestId('digitalExperienceOverviewApdexEdit')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceOverviewApdexValue')).not.toBeInTheDocument();
  });

  it('explains the Session Apdex with the rule of this target in its info popover', () => {
    renderKpis({
      kpis: { ...KPIS, apdexThreshold: { thresholdMs: 2000, isDefault: false } },
    });

    fireEvent.click(screen.getByTestId('digitalExperienceExperienceScoreInfo'));

    expect(screen.getByTestId('digitalExperienceExperienceScoreInfoContent')).toHaveTextContent(
      'page load time (p75) above 8 s'
    );
  });

  it('shows the edit button only with the capability', () => {
    renderKpis();
    expect(screen.getByTestId('digitalExperienceOverviewApdexEdit')).toBeInTheDocument();
  });

  it('hides the edit button without the capability', () => {
    mockCapabilities(false);
    renderKpis();

    expect(screen.queryByTestId('digitalExperienceOverviewApdexEdit')).not.toBeInTheDocument();
  });

  it('names the percentile the load time is at', () => {
    renderKpis({ percentile: 95 });

    expect(kpi('LoadTime')).toHaveTextContent('Load time (p95)');
  });

  it('says there is not enough data where nothing was measured, not a zero', () => {
    renderKpis({
      kpis: {
        ...KPIS,
        loadTime: compared(null, null),
        failedHttpRequests: compared(null, null),
      },
    });

    expect(kpi('LoadTime')).toHaveTextContent('Not enough data');
    expect(kpi('FailedHttp')).toHaveTextContent('Not enough data');
  });

  it('shows no change while Compare is off', () => {
    renderKpis();

    expect(screen.queryByTestId('digitalExperienceOverviewSessionsChange')).not.toBeInTheDocument();
  });

  it('shows only the current values when the previous period was not retained', () => {
    renderKpis({
      isComparing: true,
      kpis: {
        ...KPIS,
        sessions: compared(400, null),
        errorFreeSessions: compared(0.95, null),
        pageLoads: compared(1533, null),
        loadTime: compared(2412.5, null),
        jsErrors: compared(42, null),
        failedHttpRequests: compared(0.125, null),
        requestLatency: compared(180.4, null),
      },
    });

    expect(kpi('Sessions')).toHaveTextContent('400');
    expect(screen.queryAllByTestId(/Previous$|Change$/)).toHaveLength(0);
  });

  it('colors each change by whether it went the better way', () => {
    renderKpis({ isComparing: true });

    // Traffic is neither better nor worse.
    expect(kpi('SessionsChange')).toHaveTextContent('-20%');
    expect(kpi('SessionsChange')).toHaveAttribute('data-color', 'hollow');
    // Shares change in percentage points.
    expect(kpi('ErrorFreeSessionsChange')).toHaveTextContent('+5 pp');
    expect(kpi('ErrorFreeSessionsChange')).toHaveAttribute('data-color', 'success');
    expect(kpi('LoadTimeChange')).toHaveAttribute('data-color', 'danger');
    expect(kpi('JsErrorsChange')).toHaveAttribute('data-color', 'danger');
    expect(kpi('FailedHttpChange')).toHaveTextContent('+2.5 pp');
    expect(kpi('RequestLatencyChange')).toHaveAttribute('data-color', 'success');
    // Unchanged reads as none.
    expect(kpi('PageLoadsChange')).toHaveTextContent('0%');
  });

  it('says what a page route leaves out: the requests belong to no page, and so do failed ones', () => {
    renderKpis({ pageFilterScope: { hasPageFilter: true, hasUrlText: false } });

    expect(kpi('SessionsScopeNote')).toHaveTextContent('Sessions that viewed the page.');
    expect(kpi('FailedHttpScopeNote')).toHaveTextContent('Not narrowed by the page filter');
    expect(kpi('RequestLatencyScopeNote')).toHaveTextContent('Not narrowed by the page filter');
    expect(kpi('ErrorFreeSessionsScopeNote')).toHaveTextContent(
      'Failed requests belong to no page'
    );
    // JS errors carry the route, so the route narrows them
    expect(
      screen.queryByTestId('digitalExperienceOverviewJsErrorsScopeNote')
    ).not.toBeInTheDocument();
  });

  it('says what URL contains leaves out: the JS errors carry no URL, so the share of error-free sessions is unknown', () => {
    renderKpis({ pageFilterScope: { hasPageFilter: true, hasUrlText: true } });

    expect(kpi('JsErrorsScopeNote')).toHaveTextContent('not narrowed by URL contains');
    expect(kpi('ErrorFreeSessionsScopeNote')).toHaveTextContent('Not known with URL contains');
  });

  it('has no notes without a page filter', () => {
    renderKpis();

    expect(screen.queryByTestId(/ScopeNote$/)).not.toBeInTheDocument();
  });

  it('shows no values while loading', () => {
    renderKpis({ isLoading: true });

    expect(screen.queryByText('1,533')).not.toBeInTheDocument();
    expect(screen.queryByText('2.41 s')).not.toBeInTheDocument();
  });
});

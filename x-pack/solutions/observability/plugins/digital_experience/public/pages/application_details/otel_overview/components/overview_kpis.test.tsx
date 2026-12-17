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
  apdex: compared(0.8, 0.84),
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
    apdexSamples: 1500,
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
  onApdexThresholdSaved = jest.fn(),
}: {
  onApdexThresholdSaved?: () => void;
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
        <OverviewKpis
          serviceName="shop"
          onApdexThresholdSaved={onApdexThresholdSaved}
          kpis={isLoading ? undefined : kpis}
          percentile={percentile}
          discoverHrefs={discoverHrefs}
          isComparing={isComparing}
          isLoading={isLoading}
          alertContext={alertContext}
        />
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

  it('shows the Apdex first with two decimals, its change and its target', () => {
    renderKpis({ isComparing: true });

    const tiles = screen.getByTestId('digitalExperienceOverviewKpis').children;
    expect(tiles[0]).toContainElement(kpi('Apdex'));
    expect(kpi('Apdex')).toHaveTextContent('Apdex');
    expect(screen.getByTestId('digitalExperienceOverviewApdexValue')).toHaveTextContent('0.80');
    expect(
      within(screen.getByTestId('digitalExperienceOverviewApdexValue')).getByText('0.80')
    ).toHaveAttribute('data-rating', 'fair');
    expect(screen.getByTestId('digitalExperienceOverviewApdexChange')).toHaveTextContent('−0.04');
    expect(screen.getByTestId('digitalExperienceOverviewApdexChange')).toHaveAttribute(
      'data-color',
      'danger'
    );
    expect(screen.getByTestId('digitalExperienceOverviewApdexThreshold')).toHaveTextContent(
      'T = 3 s (default)'
    );
    expect(screen.getByTestId('digitalExperienceOverviewApdexSamples')).toHaveTextContent(
      '1,500 page loads'
    );
  });

  it('shows a set target without "default" and a dash without a score', () => {
    renderKpis({
      kpis: {
        ...KPIS,
        apdex: compared(null, null),
        apdexThreshold: { thresholdMs: 2500, isDefault: false },
      },
    });

    expect(screen.getByTestId('digitalExperienceOverviewApdexValue')).toHaveTextContent('—');
    expect(screen.getByTestId('digitalExperienceOverviewApdexThreshold')).toHaveTextContent(
      /^T = 2\.5 s$/
    );
  });

  it('explains the Apdex with this target in its info popover', () => {
    renderKpis({
      kpis: { ...KPIS, apdexThreshold: { thresholdMs: 2000, isDefault: false } },
    });

    fireEvent.click(screen.getByTestId('digitalExperienceApdexInfo'));

    expect(screen.getByTestId('digitalExperienceApdexInfoContent')).toHaveTextContent(
      'Satisfied: load time up to 2 s (T)'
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

  it('shows no values while loading', () => {
    renderKpis({ isLoading: true });

    expect(screen.queryByText('1,533')).not.toBeInTheDocument();
    expect(screen.queryByText('2.41 s')).not.toBeInTheDocument();
  });
});

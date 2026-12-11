/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { useApiClient } from '../../hooks/use_api_client';
import { useEnvironment } from '../../hooks/use_environment';
import { useFormatters } from '../../hooks/use_formatters';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useCreateAlert } from './create_alert_context';
import { AlertsTab } from './alerts_tab';

jest.mock('../../hooks/use_api_client');
jest.mock('../../hooks/use_environment');
jest.mock('../../hooks/use_formatters');
jest.mock('../../hooks/use_kibana_services');
jest.mock('./create_alert_context');

const renderTab = (props: React.ComponentProps<typeof AlertsTab>) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <AlertsTab {...props} />
      </EuiProvider>
    </I18nProvider>
  );

const RULE = {
  id: 'rule-1',
  name: 'LCP p75 — otel-shop',
  description: 'p75 LCP > 4000 (min 5 samples)',
  enabled: true,
  templateId: 'web_vital',
  serviceName: 'otel-shop',
  every: '5m',
  lookback: '15m',
  groupingFields: ['application', 'page'],
  tags: ['digital-experience'],
  routingTags: ['digital-experience'],
  query: 'FROM logs-*.otel-*',
  createdAt: '2026-12-07T10:00:00.000Z',
  updatedAt: '2026-12-07T10:00:00.000Z',
};

describe('AlertsTab', () => {
  const fetch = jest.fn();
  const openCreateAlert = jest.fn();
  const addSuccess = jest.fn();
  const addDanger = jest.fn();
  const getRuleRedirectUrl = jest.fn(({ ruleId }: { ruleId: string }) => `/app/r?rule=${ruleId}`);
  const getEpisodeRedirectUrl = jest.fn(
    ({ episodeId }: { episodeId: string }) => `/app/a?episode=${episodeId}`
  );

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useApiClient).mockReturnValue({ fetch } as never);
    jest
      .mocked(useEnvironment)
      .mockReturnValue({ environment: 'production', setEnvironment: jest.fn() });
    jest.mocked(useFormatters).mockReturnValue({ formatDate: (value: string) => value } as never);
    jest.mocked(useKibanaServices).mockReturnValue({
      http: {
        basePath: {
          serverBasePath: '/kbn',
          prepend: (path: string) => `/kbn/s/obs${path}`,
        },
      },
      notifications: { toasts: { addSuccess, addDanger } },
      share: {
        url: {
          locators: {
            get: (id: string) => ({
              getRedirectUrl:
                id === 'ALERTING_V2_EPISODES_LOCATOR' ? getEpisodeRedirectUrl : getRuleRedirectUrl,
            }),
          },
        },
      },
      alertingVTwo: {
        createAlertingV2HostApp: (app: string, paths: { rules: string; alerts: string }) => ({
          rules: { app, pathPrefix: paths.rules },
          alerts: { app, pathPrefix: paths.alerts },
        }),
      },
    } as never);
    jest.mocked(useCreateAlert).mockReturnValue({
      available: true,
      canReadRules: true,
      canManageRules: true,
      canReadAlerts: true,
      isStatusLoading: false,
      openCreateAlert,
      rulesRevision: 0,
    });
  });

  it('shows unavailable prompt when Universal Alerting is disabled', () => {
    jest.mocked(useCreateAlert).mockReturnValue({
      available: false,
      canReadRules: false,
      canManageRules: false,
      canReadAlerts: false,
      isStatusLoading: false,
      openCreateAlert,
      rulesRevision: 0,
    });

    renderTab({ serviceName: 'otel-shop' });
    expect(screen.getByTestId('digitalExperienceAlertsUnavailable')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('renders active alerts with link-back view, sample sessions, replay badges, and rules table', async () => {
    fetch.mockImplementation(async (endpoint: string) => {
      if (endpoint === 'GET /internal/digital_experience/alerts') {
        return { available: true, rules: [RULE] };
      }
      if (endpoint === 'GET /internal/digital_experience/alerts/active') {
        return {
          available: true,
          countsByServiceName: { 'otel-shop': 1 },
          alerts: [
            {
              id: 'rule-1:hash-1',
              episodeId: 'ep-1',
              ruleId: 'rule-1',
              ruleName: 'LCP p75 — otel-shop',
              templateId: 'web_vital',
              serviceName: 'otel-shop',
              isMobile: false,
              episodeStatus: 'active',
              severity: 'high',
              reason: 'p75 LCP on otel-shop (page=/checkout) is 5200',
              timestamp: '2026-12-07T12:15:00.000Z',
              value: 5200,
              threshold: 4000,
              samples: 12,
              groupValues: { page: '/checkout' },
              rangeFrom: '2026-12-07T12:00:00.000Z',
              rangeTo: '2026-12-07T12:15:00.000Z',
              viewUrl: '/s/obs/app/digital_experience/otel-shop?source=otel&rangeFrom=1&rangeTo=2',
              sampleSessions: [
                {
                  sessionId: 'sess-replay-1234',
                  hasReplay: true,
                  sessionUrl: '/s/obs/app/digital_experience/otel-shop/sessions/sess-replay-1234',
                  replayUrl:
                    '/s/obs/app/digital_experience/otel-shop/sessions/sess-replay-1234?focus=replay',
                },
                {
                  sessionId: 'sess-plain-5678',
                  hasReplay: false,
                  sessionUrl: '/s/obs/app/digital_experience/otel-shop/sessions/sess-plain-5678',
                },
              ],
            },
          ],
        };
      }
      return {};
    });

    renderTab({ serviceName: 'otel-shop' });

    await waitFor(() => {
      expect(screen.getByTestId('digitalExperienceActiveAlertItem')).toBeInTheDocument();
    });

    expect(screen.getByTestId('digitalExperienceActiveAlertsCount')).toHaveTextContent('1');
    expect(screen.getByTestId('digitalExperienceActiveAlertOpenView')).toHaveAttribute(
      'href',
      '/kbn/s/obs/app/digital_experience/otel-shop?source=otel&rangeFrom=1&rangeTo=2'
    );
    expect(screen.getByTestId('digitalExperienceAlertsTabLink')).toHaveAttribute(
      'href',
      '/app/a?episode=ep-1'
    );
    expect(screen.getByTestId('digitalExperienceAlertsTabLink')).toHaveAttribute(
      'target',
      '_blank'
    );
    expect(screen.getByTestId('digitalExperienceAlertRuleLink')).toHaveAttribute(
      'href',
      '/app/r?rule=rule-1'
    );
    expect(screen.getByTestId('digitalExperienceAlertRuleLink')).toHaveAttribute(
      'target',
      '_blank'
    );
    expect(getRuleRedirectUrl).toHaveBeenCalledWith({
      ruleId: 'rule-1',
      host: { app: 'observabilityAlerting', pathPrefix: '/rules/universal' },
    });
    expect(screen.getAllByTestId('digitalExperienceAlertSampleSessionLink')).toHaveLength(2);
    expect(screen.getByTestId('digitalExperienceAlertSampleReplayLink')).toHaveAttribute(
      'href',
      '/kbn/s/obs/app/digital_experience/otel-shop/sessions/sess-replay-1234?focus=replay'
    );

    fireEvent.click(screen.getByTestId('digitalExperienceAlertsCreateButton'));
    expect(openCreateAlert).toHaveBeenCalledWith({
      serviceName: 'otel-shop',
      isMobile: false,
      environment: 'production',
    });
  });

  it('asks for the Universal Alerting Rules read privilege instead of showing empty lists', () => {
    jest.mocked(useCreateAlert).mockReturnValue({
      available: true,
      canReadRules: false,
      canManageRules: false,
      canReadAlerts: false,
      isStatusLoading: false,
      openCreateAlert,
      rulesRevision: 0,
    });

    renderTab({ serviceName: 'otel-shop' });

    expect(screen.getByTestId('digitalExperienceAlertsNoPrivileges')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('lists rules without fetching active alerts when the user cannot read alerts', async () => {
    jest.mocked(useCreateAlert).mockReturnValue({
      available: true,
      canReadRules: true,
      canManageRules: true,
      canReadAlerts: false,
      isStatusLoading: false,
      openCreateAlert,
      rulesRevision: 0,
    });
    fetch.mockResolvedValue({ available: true, rules: [RULE] });

    renderTab({ serviceName: 'otel-shop' });

    await waitFor(() => {
      expect(screen.getByTestId('digitalExperienceAlertRuleLink')).toBeInTheDocument();
    });
    expect(screen.getByTestId('digitalExperienceActiveAlertsNoPrivileges')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalledWith(
      'GET /internal/digital_experience/alerts/active',
      expect.anything()
    );
  });

  it('lists rules read-only without the Universal Alerting Rules all privilege', async () => {
    jest.mocked(useCreateAlert).mockReturnValue({
      available: true,
      canReadRules: true,
      canManageRules: false,
      canReadAlerts: true,
      isStatusLoading: false,
      openCreateAlert,
      rulesRevision: 0,
    });
    fetch.mockImplementation(async (endpoint: string) =>
      endpoint === 'GET /internal/digital_experience/alerts'
        ? { available: true, rules: [RULE] }
        : { available: true, countsByServiceName: {}, alerts: [] }
    );

    renderTab({ serviceName: 'otel-shop' });

    await waitFor(() => {
      expect(screen.getByTestId('digitalExperienceAlertRuleToggle-rule-1')).toBeDisabled();
    });
    expect(screen.queryByTestId('digitalExperienceAlertsCreateButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceAlertRuleDelete-rule-1')).not.toBeInTheDocument();
  });
});

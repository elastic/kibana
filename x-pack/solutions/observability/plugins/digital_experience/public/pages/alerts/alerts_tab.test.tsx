/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EPISODE_SOURCE_FILTER_UNIVERSAL } from '@kbn/alerting-v2-common-queries';
import { getBreachEsqlQuery } from '@kbn/alerting-v2-schemas';
import { I18nProvider } from '@kbn/i18n-react';
import { readDigitalExperienceViewArtifact } from '../../../common/alert_artifact';
import { buildAlertRuleData } from '../../../common/alert_templates';
import {
  DIGITAL_EXPERIENCE_ALERT_TAG,
  type CreateAlertRuleInput,
} from '../../../common/types/alerts';
import { useApiClient } from '../../hooks/use_api_client';
import { useEnvironment } from '../../hooks/use_environment';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { useCreateAlert } from './create_alert_context';
import { AlertsTab } from './alerts_tab';
import { RecommendedAlerts } from './recommended_alerts';

const mockEpisodesTable = jest.fn((_props: Record<string, unknown>) => (
  <div data-test-subj="mockEpisodesTable" />
));
const mockInvalidateEpisodeQueries = jest.fn();

jest.mock('@kbn/alerting-v2-episodes-ui/components/episodes_table', () => ({
  EpisodesTable: (props: Record<string, unknown>) => mockEpisodesTable(props),
}));
jest.mock('@kbn/alerting-v2-episodes-ui/hooks/use_invalidate_episode_queries', () => ({
  useInvalidateEpisodeQueries: () => mockInvalidateEpisodeQueries,
}));
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({ services: { mockedEmbedded: true } }),
}));
jest.mock('../../hooks/use_api_client');
jest.mock('../../hooks/use_environment');
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_time_range');
jest.mock('./create_alert_context');
jest.mock('./routing_tags_field', () => ({ RoutingTagsField: () => null }));

const renderTab = (props: React.ComponentProps<typeof AlertsTab>) =>
  render(<AlertsTab {...props} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });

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
  tags: [DIGITAL_EXPERIENCE_ALERT_TAG],
  routingTags: [DIGITAL_EXPERIENCE_ALERT_TAG],
  query: 'FROM logs-*.otel-*',
  createdAt: '2026-12-07T10:00:00.000Z',
  updatedAt: '2026-12-07T10:00:00.000Z',
};

const scopedRule = (id: string, input: CreateAlertRuleInput) => {
  const data = buildAlertRuleData({ ...input, environment: 'production' });
  return {
    ...RULE,
    id,
    name: data.metadata.name,
    templateId: input.templateId,
    lookback: data.schedule.lookback,
    groupingFields: ['application'],
    query: getBreachEsqlQuery(data.query),
    viewPath: readDigitalExperienceViewArtifact(data.artifacts)?.view_path,
  };
};

const configured = [
  scopedRule('lcp', { serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' }),
  scopedRule('inp', { serviceName: 'otel-shop', templateId: 'web_vital', vital: 'inp' }),
  scopedRule('js', { serviceName: 'otel-shop', templateId: 'js_error_rate' }),
  scopedRule('sessions', {
    serviceName: 'otel-shop',
    templateId: 'traffic_drop',
    metric: 'sessions',
  }),
];

describe('AlertsTab', () => {
  const fetch = jest.fn();
  const openCreateAlert = jest.fn();
  const getRuleRedirectUrl = jest.fn(
    (params: { ruleId?: string; page?: string; tags?: string[] }) =>
      params.ruleId
        ? `/app/r?rule=${params.ruleId}`
        : `/app/r?q=${encodeURIComponent((params.tags ?? []).map((t) => `tag:"${t}"`).join(' '))}`
  );

  beforeEach(() => {
    jest.clearAllMocks();
    fetch.mockReset();
    jest.mocked(useApiClient).mockReturnValue({ fetch } as never);
    jest
      .mocked(useEnvironment)
      .mockReturnValue({ environment: 'production', setEnvironment: jest.fn() });
    jest.mocked(useTimeRange).mockReturnValue({
      timeRange: { rangeFrom: 'now-15m', rangeTo: 'now' },
      isTimeRangeInUrl: true,
      setTimeRange: jest.fn(),
    });
    jest.mocked(useKibanaServices).mockReturnValue({
      http: {
        basePath: {
          serverBasePath: '/kbn',
          prepend: (path: string) => `/kbn/s/obs${path}`,
        },
      },
      notifications: { toasts: { addSuccess: jest.fn(), addDanger: jest.fn() } },
      share: {
        url: {
          locators: {
            get: () => ({ getRedirectUrl: getRuleRedirectUrl }),
          },
        },
      },
      alertingVTwo: {
        AlertsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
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

  const mockTrafficGap = (rules = configured) => {
    fetch.mockImplementation(async (endpoint: string) => {
      if (endpoint.endsWith('/history')) {
        return {
          series: {
            traffic: [22, null, null, null, null],
            inp: Array.from({ length: 672 }, (_, i) => (i % 96 === 0 ? 512 : 200)),
          },
        };
      }
      return { available: true, rules };
    });
  };

  it('embeds Universal Alerting EpisodesTable scoped to application ruleIds and links Manage rules filtered by DEX tag', async () => {
    fetch.mockResolvedValue({ available: true, rules: [RULE] });

    renderTab({ serviceName: 'otel-shop' });

    expect(await screen.findByTestId('mockEpisodesTable')).toBeInTheDocument();
    expect(mockEpisodesTable).toHaveBeenCalledWith(
      expect.objectContaining({
        filterState: {
          sources: [EPISODE_SOURCE_FILTER_UNIVERSAL],
          status: ['active'],
          ruleIds: ['rule-1'],
        },
        timeRange: { from: 'now-15m', to: 'now' },
      })
    );

    const manageRules = screen.getByTestId('digitalExperienceManageRulesButton');
    expect(manageRules).toHaveAttribute('target', '_blank');
    expect(manageRules).toHaveAttribute(
      'href',
      `/app/r?q=${encodeURIComponent(`tag:"${DIGITAL_EXPERIENCE_ALERT_TAG}"`)}`
    );
    expect(getRuleRedirectUrl).toHaveBeenCalledWith({
      page: 'list',
      tags: [DIGITAL_EXPERIENCE_ALERT_TAG],
      host: { app: 'observabilityAlerting', pathPrefix: '/rules/universal' },
    });

    // No custom rules table or active-alerts polling endpoint
    expect(screen.queryByTestId('digitalExperienceAlertRulesTable')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/alerts',
      expect.anything()
    );

    fireEvent.click(screen.getByTestId('digitalExperienceAlertsRefresh'));
    await waitFor(() => expect(mockInvalidateEpisodeQueries).toHaveBeenCalledTimes(1));
  });

  it('keeps active session drops covered without calling /active or showing missing coverage', async () => {
    mockTrafficGap();
    renderTab({ serviceName: 'otel-shop' });
    expect(await screen.findByTestId('mockEpisodesTable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Recommendations' }));
    expect(await screen.findByText('All recommended signals are covered.')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceSessionGapWarning')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceReviewRule')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceCreateRecommendedAlerts')
    ).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('checks only rule coverage when opened from the Applications list', async () => {
    mockTrafficGap();
    const onViewRules = jest.fn();
    render(
      <I18nProvider>
        <EuiProvider>
          <RecommendedAlerts
            serviceName="otel-shop"
            environment="production"
            isMobile={false}
            onCreated={jest.fn()}
            onViewRules={onViewRules}
          />
        </EuiProvider>
      </I18nProvider>
    );
    expect(await screen.findByText('All recommended signals are covered.')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/alerts',
      expect.anything()
    );
    fireEvent.click(screen.getByRole('button', { name: 'View rules' }));
    expect(onViewRules).toHaveBeenCalledTimes(1);
  });

  it('recomputes environment coverage without fetching the same application again', async () => {
    mockTrafficGap();
    const { rerender } = renderTab({ serviceName: 'otel-shop' });
    await screen.findByRole('button', { name: 'Recommendations' });
    jest.mocked(useEnvironment).mockReturnValue({ environment: 'test', setEnvironment: jest.fn() });
    rerender(<AlertsTab serviceName="otel-shop" />);
    expect(await screen.findByRole('button', { name: 'Recommendations (4)' })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('shows incomplete rule notice and hides recommendations for a truncated list', async () => {
    fetch.mockResolvedValue({
      available: true,
      rules: [configured[0]],
      truncated: true,
    });
    renderTab({ serviceName: 'otel-shop' });
    expect(await screen.findByTestId('mockEpisodesTable')).toBeInTheDocument();
    expect(screen.getByText(/rule list is incomplete/i)).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceRecommendationsButton')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not suggest duplicates from a truncated list in the Applications flyout', async () => {
    fetch.mockResolvedValue({ available: true, rules: [], truncated: true });
    render(
      <I18nProvider>
        <EuiProvider>
          <RecommendedAlerts
            serviceName="shop"
            isMobile={false}
            onCreated={jest.fn()}
            onViewRules={jest.fn()}
          />
        </EuiProvider>
      </I18nProvider>
    );
    expect(await screen.findByText(/rule list is incomplete/i)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('counts only a missing signal', async () => {
    mockTrafficGap(configured.filter(({ id }) => id !== 'js'));
    renderTab({ serviceName: 'otel-shop' });
    const button = await screen.findByRole('button', { name: 'Recommendations (1)' });
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(await screen.findByTestId('digitalExperienceSelect-js')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceSelect-traffic')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceReviewRule')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceSessionGapWarning')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('links to a disabled rule without a duplicate or a history request', async () => {
    mockTrafficGap(configured.map((rule) => ({ ...rule, enabled: rule.id !== 'inp' })));
    renderTab({ serviceName: 'otel-shop' });
    fireEvent.click(await screen.findByRole('button', { name: 'Recommendations (1)' }));
    const review = await screen.findByTestId('digitalExperienceReviewRule');
    expect(review).toHaveAttribute('href', '/app/r?rule=inp');
    expect(review).toHaveAttribute('target', '_blank');
    expect(
      screen.queryByTestId('digitalExperienceCreateRecommendedAlerts')
    ).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('reassesses coverage on refresh after a rule is removed', async () => {
    mockTrafficGap();
    renderTab({ serviceName: 'otel-shop' });
    fireEvent.click(await screen.findByRole('button', { name: 'Recommendations' }));
    expect(await screen.findByText('All recommended signals are covered.')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
    mockTrafficGap(configured.filter(({ id }) => id !== 'inp'));
    fireEvent.click(screen.getByTestId('digitalExperienceAlertsRefresh'));
    fireEvent.click(await screen.findByRole('button', { name: /Recommendations.*1/ }));
    expect(await screen.findByTestId('digitalExperienceThreshold-inp')).toHaveValue(520);
  });

  it('updates embedded EpisodesTable ruleIds when creating missing recommended rules', async () => {
    fetch.mockImplementation(async (endpoint: string) => {
      if (endpoint.startsWith('POST')) return configured[2];
      if (endpoint.endsWith('/history')) throw new Error('offline');
      return {
        available: true,
        rules: [{ ...configured[0], enabled: false }, configured[1], configured[3]],
      };
    });
    renderTab({ serviceName: 'otel-shop' });
    fireEvent.click(await screen.findByRole('button', { name: /Recommendations.*2/ }));
    expect(await screen.findByText(/history unavailable/i)).toBeInTheDocument();
    expect(screen.getByText(/this rule is disabled/i)).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceSelect-lcp')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create 1 rule' }));
    await waitFor(() =>
      expect(mockEpisodesTable).toHaveBeenLastCalledWith(
        expect.objectContaining({
          filterState: expect.objectContaining({
            ruleIds: ['lcp', 'inp', 'sessions', 'js'],
          }),
        })
      )
    );
    expect(
      screen.queryByTestId('digitalExperienceRecommendedAlertsFlyout')
    ).not.toBeInTheDocument();
    expect(fetch.mock.calls.filter(([method]) => method.startsWith('POST'))).toHaveLength(1);
  });

  it('keeps the flyout open during a batch and remembers successful saves after closing', async () => {
    mockTrafficGap([configured[0], configured[3]]);
    renderTab({ serviceName: 'otel-shop' });
    fireEvent.click(await screen.findByRole('button', { name: 'Recommendations (2)' }));
    const create = await screen.findByRole('button', { name: 'Create 2 rules' });
    fetch.mockResolvedValueOnce(configured[1]).mockRejectedValueOnce(new Error('Failed'));
    fireEvent.click(create);
    fireEvent.keyDown(create, { key: 'Escape', code: 'Escape' });
    expect(screen.getByTestId('digitalExperienceRecommendedAlertsFlyout')).toBeInTheDocument();
    expect(screen.queryByTestId('euiFlyoutCloseButton')).not.toBeInTheDocument();

    expect(await screen.findByText(/could not create/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
    fireEvent.click(screen.getByRole('button', { name: 'Recommendations (1)' }));
    expect(await screen.findByTestId('digitalExperienceSelect-js')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceSelect-inp')).not.toBeInTheDocument();
  });

  it('creates selected scoped recommendations and retries only failures', async () => {
    const week = Array(672).fill(120);
    const post = jest
      .fn()
      .mockResolvedValueOnce(RULE)
      .mockRejectedValueOnce(new Error('Failed'))
      .mockResolvedValueOnce({ ...RULE, id: 'rule-2', name: 'Traffic drop' });
    fetch.mockImplementation(async (endpoint: string, { params }) => {
      switch (endpoint) {
        case 'GET /internal/digital_experience/alerts/history':
          return { series: { traffic: week, lcp: week, inp: week, js: Array(672).fill(0) } };
        case 'POST /internal/digital_experience/alerts':
          return post(params.body);
        default:
          return { available: true, rules: [] };
      }
    });
    renderTab({ serviceName: 'otel-shop' });
    const create = await screen.findByRole('button', { name: 'Create 4 rules' });
    expect(fetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/alerts/history',
      expect.objectContaining({
        params: { query: { serviceName: 'otel-shop', environment: 'production', isMobile: false } },
      })
    );
    fireEvent.click(screen.getByTestId('digitalExperienceSelect-inp'));
    fireEvent.click(screen.getByTestId('digitalExperienceSelect-js'));
    fireEvent.change(screen.getByTestId('digitalExperienceThreshold-lcp'), {
      target: { value: '100' },
    });
    expect(screen.getByText(/may fire immediately/)).toHaveTextContent('LCP');
    fireEvent.change(screen.getByTestId('digitalExperienceThreshold-lcp'), {
      target: { value: '3500' },
    });
    expect(screen.queryByText(/may fire immediately/)).not.toBeInTheDocument();
    fireEvent.click(create);
    expect(await screen.findByText(/could not create/i)).toBeInTheDocument();
    expect(post).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        serviceName: 'otel-shop',
        environment: 'production',
        templateId: 'web_vital',
        vital: 'lcp',
        threshold: 3500,
      })
    );
    expect(post).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ templateId: 'traffic_drop', threshold: 60 })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create 1 rule' }));
    await waitFor(() => expect(screen.getByTestId('mockEpisodesTable')).toBeInTheDocument());
    expect(post).toHaveBeenCalledTimes(3);
    expect(post.mock.calls[2]).toEqual(post.mock.calls[1]);
  });

  it('uses seven-day platform evidence when the selected time range is quiet', async () => {
    const crash = scopedRule('crash', {
      serviceName: 'shop',
      templateId: 'mobile_crash_free_sessions',
    });
    fetch.mockImplementation(async (endpoint: string) =>
      endpoint.endsWith('/history')
        ? { series: { anr: [null] }, platforms: ['android'] }
        : { available: true, rules: [crash] }
    );
    renderTab({ serviceName: 'shop', isMobile: true, platforms: [] });
    fireEvent.click(await screen.findByRole('button', { name: 'Recommendations (1)' }));
    expect(await screen.findByTestId('digitalExperienceSelect-anr')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not claim complete coverage when the mobile platform is unknown', async () => {
    const crash = scopedRule('crash', {
      serviceName: 'shop',
      templateId: 'mobile_crash_free_sessions',
    });
    fetch.mockImplementation(async (endpoint: string) =>
      endpoint.endsWith('/history')
        ? { series: {}, platforms: [] }
        : { available: true, rules: [crash] }
    );
    renderTab({ serviceName: 'shop', isMobile: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Recommendations' }));
    expect(await screen.findByText(/could not determine the mobile platform/i)).toBeInTheDocument();
    expect(screen.queryByText('All recommended signals are covered.')).not.toBeInTheDocument();
  });

  it('keeps Android rates in percent in the editor and fractions in the API without history', async () => {
    fetch.mockImplementation(async (endpoint: string, { params }) => {
      if (endpoint.endsWith('/history')) {
        throw new Error('unavailable');
      }
      return endpoint.startsWith('POST')
        ? { ...RULE, id: params.body.templateId }
        : { available: true, rules: [] };
    });
    renderTab({ serviceName: 'shop', isMobile: true, platforms: ['android'] });
    const create = await screen.findByRole('button', { name: 'Create 2 rules' });
    expect(screen.getByTestId('digitalExperienceThreshold-anr')).toHaveValue(0.47);
    const field = screen.getByTestId('digitalExperienceThreshold-crash');
    fireEvent.change(field, { target: { value: '101' } });
    expect(create).toBeDisabled();
    fireEvent.change(field, { target: { value: '99.5' } });
    fireEvent.click(create);
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith('POST /internal/digital_experience/alerts', {
        params: {
          body: expect.objectContaining({
            templateId: 'mobile_crash_free_sessions',
            threshold: 0.995,
          }),
        },
      })
    );
    expect(fetch).toHaveBeenCalledWith('POST /internal/digital_experience/alerts', {
      params: {
        body: expect.objectContaining({ templateId: 'mobile_freeze_rate', threshold: 0.0047 }),
      },
    });
  });

  it('does not fetch history or offer recommendations to a read-only user with no rules', async () => {
    jest.mocked(useCreateAlert).mockReturnValue({
      available: true,
      canReadRules: true,
      canManageRules: false,
      canReadAlerts: true,
      isStatusLoading: false,
      openCreateAlert,
      rulesRevision: 0,
    });
    fetch.mockResolvedValue({ available: true, rules: [] });
    renderTab({ serviceName: 'otel-shop' });
    expect(await screen.findByText('No alert rules for this application yet.')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByTestId('digitalExperienceCreateRecommendedAlerts')
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('mockEpisodesTable')).not.toBeInTheDocument();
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

  it('hides the embedded episodes table when the user cannot read alerts', async () => {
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

    expect(
      await screen.findByTestId('digitalExperienceActiveAlertsNoPrivileges')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('mockEpisodesTable')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalledWith(
      'GET /internal/digital_experience/alerts/history',
      expect.anything()
    );
  });
});

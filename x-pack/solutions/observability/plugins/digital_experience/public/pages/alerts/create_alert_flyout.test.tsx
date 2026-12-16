/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import { I18nProvider } from '@kbn/i18n-react';
import { useApiClient } from '../../hooks/use_api_client';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useOverviewKuery } from '../../hooks/use_overview_search';
import type { CreateAlertPrefill } from './create_alert_context';
import { CreateAlertFlyout } from './create_alert_flyout';

jest.mock('../../hooks/use_api_client');
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_overview_search');

const PREVIEW_RESPONSE = {
  query: 'FROM logs-*.otel-*',
  threshold: 4000,
  minSamples: 5,
  lookback: '15m',
  rangeFrom: '2026-12-07T12:00:00.000Z',
  rangeTo: '2026-12-07T12:15:00.000Z',
  comparison: 'gt',
  rows: [
    {
      application: 'otel-shop',
      groupValues: { page: '/cart' },
      value: null,
      samples: 2,
      breaching: false,
      sampleSessionIds: [],
    },
    {
      application: 'otel-shop',
      groupValues: { page: '/checkout' },
      value: 5100,
      samples: 14,
      breaching: true,
      sampleSessionIds: ['sess-1'],
    },
  ],
};

describe('CreateAlertFlyout', () => {
  const fetch = jest.fn();
  const addSuccess = jest.fn();
  const getRedirectUrl = jest.fn(() => '/app/discover#/esql');
  const onCreated = jest.fn();
  const httpGet = jest.fn();
  const httpFetch = jest.fn();
  const CreateRuleOptionsFlyout = jest.fn(() => <div data-test-subj="platformCreateRuleFlyout" />);

  const renderFlyout = async (prefill: CreateAlertPrefill) => {
    render(
      <I18nProvider>
        <EuiProvider>
          <CreateAlertFlyout prefill={prefill} onClose={jest.fn()} onCreated={onCreated} />
        </EuiProvider>
      </I18nProvider>
    );
    await waitFor(() => {
      expect(
        screen.queryByTestId('digitalExperienceAlertRoutingMatchedPolicies') ??
          screen.queryByTestId('digitalExperienceAlertRoutingNoPolicies')
      ).toBeInTheDocument();
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useApiClient).mockReturnValue({ fetch } as never);
    jest.mocked(useKibanaServices).mockReturnValue({
      notifications: { toasts: { addSuccess } },
      share: { url: { locators: { get: () => ({ getRedirectUrl }) } } },
      application: { capabilities: { discover_v2: { show: true } } },
      http: {
        get: httpGet,
        fetch: httpFetch,
        basePath: { get: () => '/kbn/s/obs', serverBasePath: '/kbn' },
      },
      alertingVTwo: {
        CreateRuleOptionsFlyout,
        createAlertingV2HostApp: (app: string, paths: { actionPolicies: string }) => ({
          actionPolicies: { app, pathPrefix: paths.actionPolicies },
        }),
      },
    } as never);
    jest.mocked(useOverviewKuery).mockReturnValue({ kuery: undefined, setKuery: jest.fn() });
    httpGet.mockResolvedValue({
      items: [{ tag: 'oncall', policy_count: 1, policies: [{ id: 'p-1', name: 'Pager' }] }],
      total_tags: 1,
      is_truncated: false,
    });
    httpFetch.mockResolvedValue({
      items: [
        { action_policy: { id: 'p-2', name: 'Frontend Slack', enabled: true }, category: 'tags' },
      ],
      evaluated_count: 2,
      is_truncated: false,
    });
    fetch.mockImplementation(async (endpoint: string) => {
      if (endpoint === 'POST /internal/digital_experience/alerts/preview') {
        return PREVIEW_RESPONSE;
      }
      if (endpoint === 'POST /internal/digital_experience/alerts') {
        return { id: 'rule-99', name: 'LCP p75 — otel-shop' };
      }
      return {};
    });
  });

  it('shows prefilled context, generated ES|QL, live preview, and creates a rule on submit', async () => {
    await renderFlyout({
      serviceName: 'otel-shop',
      templateId: 'web_vital',
      vital: 'lcp',
      environment: 'production',
      filters: { pageUrl: [{ value: '/checkout', exclude: false }] },
    });

    expect(screen.getByTestId('digitalExperienceCreateAlertFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceAlertGeneratedQuery')).toHaveTextContent(
      'PERCENTILE(TO_DOUBLE(attributes.browser.web_vital.value), 75)'
    );

    await waitFor(() => {
      expect(screen.getByTestId('digitalExperienceAlertPreviewBreaching')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('digitalExperienceAlertCreateSubmit'));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledTimes(1);
    });
    expect(fetch).toHaveBeenCalledWith(
      'POST /internal/digital_experience/alerts',
      expect.objectContaining({
        params: {
          body: expect.objectContaining({
            serviceName: 'otel-shop',
            templateId: 'web_vital',
            vital: 'lcp',
            environment: 'production',
            filters: { pageUrl: [{ value: '/checkout', exclude: false }] },
            routingTags: ['digital-experience'],
          }),
        },
      })
    );
    expect(addSuccess).toHaveBeenCalledTimes(1);
  });

  it('switches to a release comparison without inheriting view filters or advanced settings', async () => {
    await renderFlyout({
      serviceName: 'otel-shop',
      environment: 'production',
      templateId: 'web_vital',
      filters: { appVersion: [{ value: '1.0', exclude: false }] },
      groupBy: ['page'],
      hasUnsupportedFilters: true,
    });
    fireEvent.click(screen.getByTestId('digitalExperienceAlertCustomRecoveryToggle'));
    fireEvent.click(screen.getByTestId('digitalExperienceAlertTemplateSelect'));
    fireEvent.click(await screen.findByText('Release regression'));

    const metric = screen.getByTestId('digitalExperienceAlertRegressionMetricSelect');
    expect(metric).toHaveValue('lcp');
    expect(
      within(metric)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['p75 LCP', 'p75 INP', 'p75 CLS', 'JS errors per page load']);
    expect(screen.queryByText('appVersion: 1.0')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceAlertFiltersIgnored')).not.toBeInTheDocument();
    expect(screen.getByText(/only in production/)).toBeInTheDocument();
    expect(screen.getByText(/ignores the selected version/)).toBeInTheDocument();
    expect(screen.getByText(/at least 50 recorded sessions/)).toHaveTextContent(/last 24 hours/);
    for (const control of [
      'CustomRecoveryToggle',
      'RecoveryThresholdInput',
      'MinSamplesInput',
      'EverySelect',
      'LookbackSelect',
      'GroupBy-page',
      'EditAsEsql',
    ]) {
      expect(screen.queryByTestId(`digitalExperienceAlert${control}`)).not.toBeInTheDocument();
    }

    const threshold = screen.getByTestId('digitalExperienceAlertThresholdInput');
    expect(threshold).toHaveValue(20);
    expect(screen.getByText('Alert when the increase is at least')).toBeInTheDocument();
    fireEvent.change(threshold, { target: { value: '0' } });
    expect(screen.getByTestId('digitalExperienceAlertCreateSubmit')).toBeDisabled();
    expect(screen.getByText('Enter an increase greater than 0%.')).toBeInTheDocument();
    fireEvent.change(metric, { target: { value: 'js_error_rate' } });
    fetch.mockResolvedValueOnce({ ...PREVIEW_RESPONSE, rows: [] });
    fireEvent.change(threshold, { target: { value: '25' } });
    const body = {
      serviceName: 'otel-shop',
      environment: 'production',
      templateId: 'release_regression',
      metric: 'js_error_rate',
      threshold: 0.25,
    };
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        'POST /internal/digital_experience/alerts/preview',
        expect.objectContaining({ params: { body } })
      )
    );
    fireEvent.click(screen.getByTestId('digitalExperienceAlertCreateSubmit'));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith('POST /internal/digital_experience/alerts', {
      params: { body: { ...body, routingTags: ['digital-experience'] } },
    });
  });

  it('previews each environment’s release pair and clears stale results on metric change', async () => {
    const row = {
      application: 'otel-shop',
      groupValues: { environment: 'production', previous_version: '1.9', current_version: '1.10' },
      value: 0.2,
      samples: 50,
      breaching: true,
      sampleSessionIds: [],
    };
    fetch.mockResolvedValueOnce({
      ...PREVIEW_RESPONSE,
      comparison: 'gte',
      lookback: '31d',
      threshold: 0.2,
      minSamples: 50,
      rows: [
        row,
        {
          ...row,
          groupValues: { ...row.groupValues, environment: 'test' },
          value: 0.1,
          breaching: false,
        },
        {
          ...row,
          groupValues: { ...row.groupValues, environment: 'dev' },
          value: null,
          breaching: false,
        },
      ],
    });
    await renderFlyout({
      serviceName: 'otel-shop',
      environment: ENVIRONMENT_ALL_VALUE,
      templateId: 'release_regression',
    });
    const table = await screen.findByTestId('digitalExperienceAlertPreviewTable');
    expect(screen.getByText(/each environment separately/)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      'POST /internal/digital_experience/alerts/preview',
      expect.objectContaining({
        params: {
          body: {
            serviceName: 'otel-shop',
            templateId: 'release_regression',
            metric: 'lcp',
            threshold: 0.2,
          },
        },
      })
    );
    expect(table).toHaveTextContent('production: 1.9 → 1.10');
    expect(table).toHaveTextContent('20.0%');
    expect(table).toHaveTextContent('Lower session count');
    expect(table).toHaveTextContent('Insufficient data');
    expect(screen.getByText(/Worst recent: 20.0%/)).toBeInTheDocument();
    expect(screen.getByText(/breaching \(last 24h\)/)).toBeInTheDocument();
    fetch.mockResolvedValueOnce({ ...PREVIEW_RESPONSE, rows: [] });
    fireEvent.change(screen.getByTestId('digitalExperienceAlertRegressionMetricSelect'), {
      target: { value: 'inp' },
    });
    expect(table).not.toBeInTheDocument();
    expect(await screen.findByText(/No eligible release pairs/)).toBeInTheDocument();
  });

  it('does not offer release regressions on mobile', async () => {
    await renderFlyout({ serviceName: 'otel-android', isMobile: true });
    fireEvent.click(screen.getByTestId('digitalExperienceAlertTemplateSelect'));
    const freezeOption = await screen.findByTestId(
      'digitalExperienceAlertTemplateOption-mobile_freeze_rate'
    );
    expect(screen.queryByText('Release regression')).not.toBeInTheDocument();
    fireEvent.click(freezeOption);
    expect(await screen.findByTestId('digitalExperienceAlertFreezeKindSelect')).toBeInTheDocument();
  });

  it('supports optional custom recovery threshold and validates its direction', async () => {
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    fireEvent.click(screen.getByTestId('digitalExperienceAlertCustomRecoveryToggle'));
    const recoveryInput = screen.getByTestId('digitalExperienceAlertRecoveryThresholdInput');
    expect(recoveryInput).toHaveValue(4000);

    fireEvent.change(recoveryInput, { target: { value: '5000' } });
    expect(screen.getByTestId('digitalExperienceAlertCreateSubmit')).toBeDisabled();

    fireEvent.change(recoveryInput, { target: { value: '2500' } });
    expect(screen.getByTestId('digitalExperienceAlertCreateSubmit')).toBeEnabled();

    fireEvent.click(screen.getByTestId('digitalExperienceAlertCreateSubmit'));
    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledTimes(1);
    });
    expect(fetch).toHaveBeenCalledWith(
      'POST /internal/digital_experience/alerts',
      expect.objectContaining({
        params: {
          body: expect.objectContaining({
            threshold: 4000,
            recoveryThreshold: 2500,
          }),
        },
      })
    );
  });

  it('scopes an error group alert to the fingerprint of the group', async () => {
    await renderFlyout({
      serviceName: 'otel-shop',
      templateId: 'error_group_spike',
      errorType: 'TypeError',
      errorGroupId: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
    });

    fireEvent.click(screen.getByTestId('digitalExperienceAlertCreateSubmit'));
    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledTimes(1);
    });
    expect(fetch).toHaveBeenCalledWith(
      'POST /internal/digital_experience/alerts',
      expect.objectContaining({
        params: {
          body: expect.objectContaining({
            errorType: 'TypeError',
            errorGroupId: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
          }),
        },
      })
    );
  });

  it('shows the vital ratings and the worst recent value next to the threshold', async () => {
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    expect(screen.getByText(/Good ≤ .*2,500.*, poor > .*4,000/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/Worst recent: .*5,100.* \(\/checkout\)/)).toBeInTheDocument();
    });
  });

  it('keeps the previous preview on screen while a grouping change re-evaluates it', async () => {
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });
    await waitFor(() => {
      expect(screen.getByTestId('digitalExperienceAlertPreviewTable')).toBeInTheDocument();
    });
    const table = screen.getByTestId('digitalExperienceAlertPreviewTable');
    fetch.mockImplementation(() => new Promise(() => {}));

    fireEvent.click(screen.getByTestId('digitalExperienceAlertGroupBy-environment'));

    await waitFor(() => {
      expect(screen.getByTestId('digitalExperienceAlertPreviewRefresh')).toBeDisabled();
    });
    expect(screen.getByTestId('digitalExperienceAlertPreviewTable')).toBe(table);
    expect(screen.getByText('1 of 2 breaching (last 15m)')).toBeInTheDocument();
  });

  it("drops the previous template's preview while the new one is evaluated", async () => {
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });
    await waitFor(() => {
      expect(screen.getByTestId('digitalExperienceAlertPreviewTable')).toBeInTheDocument();
    });
    fetch.mockImplementation(() => new Promise(() => {}));

    fireEvent.click(screen.getByTestId('digitalExperienceAlertTemplateSelect'));
    fireEvent.click(
      await screen.findByTestId('digitalExperienceAlertTemplateOption-js_error_rate')
    );

    expect(screen.queryByTestId('digitalExperienceAlertPreviewTable')).not.toBeInTheDocument();
    expect(
      screen.getByText('Evaluating recent telemetry against the threshold…')
    ).toBeInTheDocument();
  });

  it('links the generated query to Discover over the lookback window', async () => {
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    expect(screen.getByTestId('digitalExperienceAlertQueryOpenInDiscover')).toHaveAttribute(
      'href',
      '/app/discover#/esql'
    );
    expect(getRedirectUrl).toHaveBeenCalledWith({
      query: { esql: expect.stringContaining('PERCENTILE') },
      timeRange: { from: 'now-15m', to: 'now' },
    });
  });

  it('blocks submit when the lookback window is shorter than the check interval', async () => {
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    fireEvent.change(screen.getByTestId('digitalExperienceAlertEverySelect'), {
      target: { value: '1h' },
    });

    expect(screen.getByText(/Must be at least as long as the check interval/)).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceAlertCreateSubmit')).toBeDisabled();
  });

  it('labels the page dimension as Screen for mobile templates', async () => {
    await renderFlyout({ serviceName: 'otel-android', isMobile: true });

    expect(screen.getByTestId('digitalExperienceAlertGroupBy-page')).toHaveTextContent('Screen');
    expect(screen.getByText('Min sessions')).toBeInTheDocument();
  });

  it('shows which action policies match the routing tags and marks disabled policies', async () => {
    httpFetch.mockResolvedValue({
      items: [
        { action_policy: { id: 'p-2', name: 'Frontend Slack', enabled: true }, category: 'tags' },
        { action_policy: { id: 'p-3', name: 'PagerDuty', enabled: false }, category: 'tags' },
      ],
      evaluated_count: 2,
      is_truncated: false,
    });
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    await waitFor(() => {
      expect(screen.getByTestId('digitalExperienceAlertRoutingMatchedPolicies')).toHaveTextContent(
        'Matches 2 action policies: Frontend Slack, PagerDuty (disabled)'
      );
    });
    expect(httpFetch).toHaveBeenCalledWith(
      '/internal/alerting/v2/action_policies/_match',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ rule: { routing_tags: ['digital-experience'] } }),
      })
    );
  });

  it('notes when no tag-matched or catch-all action policy matches the routing tags', async () => {
    httpFetch.mockResolvedValue({ items: [], evaluated_count: 2, is_truncated: false });
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    await waitFor(() => {
      expect(screen.getByTestId('digitalExperienceAlertRoutingNoPolicies')).toHaveTextContent(
        'No tag-matched or catch-all action policy matches these tags'
      );
    });
  });

  it('allows JS error rate thresholds above 100% while capping mobile rate templates at 100%', async () => {
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'js_error_rate' });

    const thresholdInput = screen.getByTestId('digitalExperienceAlertThresholdInput');
    expect(thresholdInput).not.toHaveAttribute('max');

    fireEvent.change(thresholdInput, { target: { value: '200' } });
    expect(screen.getByTestId('digitalExperienceAlertCreateSubmit')).toBeEnabled();

    fireEvent.click(screen.getByTestId('digitalExperienceAlertCreateSubmit'));
    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledTimes(1);
    });
    expect(fetch).toHaveBeenCalledWith(
      'POST /internal/digital_experience/alerts',
      expect.objectContaining({
        params: {
          body: expect.objectContaining({
            templateId: 'js_error_rate',
            threshold: 2,
          }),
        },
      })
    );
  });

  it('submits the exact ANR fraction from the percentage field', async () => {
    await renderFlyout({
      serviceName: 'shop-mobile',
      isMobile: true,
      templateId: 'mobile_freeze_rate',
    });
    fireEvent.click(screen.getByTestId('digitalExperienceAlertCreateSubmit'));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        'POST /internal/digital_experience/alerts',
        expect.objectContaining({
          params: { body: expect.objectContaining({ threshold: 0.0047 }) },
        })
      )
    );
  });

  it('rejects thresholds above 100% on mobile fraction-based templates', async () => {
    await renderFlyout({
      serviceName: 'shop-mobile',
      isMobile: true,
      templateId: 'mobile_freeze_rate',
    });

    const thresholdInput = screen.getByTestId('digitalExperienceAlertThresholdInput');
    expect(thresholdInput).toHaveAttribute('max', '100');

    fireEvent.change(thresholdInput, { target: { value: '120' } });
    expect(screen.getByTestId('digitalExperienceAlertCreateSubmit')).toBeDisabled();
  });

  it('hands the generated query off to the Universal Alerting rule form', async () => {
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    fireEvent.click(screen.getByTestId('digitalExperienceAlertEditAsEsql'));

    expect(screen.getByTestId('platformCreateRuleFlyout')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceCreateAlertFlyout')).not.toBeInTheDocument();
    expect(CreateRuleOptionsFlyout).toHaveBeenCalledWith(
      expect.objectContaining({
        initialQuery: expect.stringContaining('PERCENTILE'),
        onClose: onCreated,
      }),
      expect.anything()
    );
    expect(CreateRuleOptionsFlyout).toHaveBeenCalledWith(
      expect.objectContaining({
        initialQuery: expect.stringContaining('/s/obs/app/digital_experience/otel-shop'),
      }),
      expect.anything()
    );
  });

  it('warns that the KQL search of the view is not applied', async () => {
    jest
      .mocked(useOverviewKuery)
      .mockReturnValue({ kuery: 'user_agent.name : "Chrome"', setKuery: jest.fn() });
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    expect(screen.getByTestId('digitalExperienceAlertKueryIgnored')).toBeInTheDocument();
  });

  it.each([
    ['warns about', 'release : "1.0.0"', true],
    ['says nothing of the URL query without', undefined, false],
  ])("%s a mobile view's own KQL query", async (_, kuery, warns) => {
    jest
      .mocked(useOverviewKuery)
      .mockReturnValue({ kuery: 'os.name : "Android"', setKuery: jest.fn() });
    await renderFlyout({
      serviceName: 'shop-mobile',
      isMobile: true,
      templateId: 'mobile_crash_free_sessions',
      kuery,
    });

    expect(screen.queryByTestId('digitalExperienceAlertKueryIgnored') !== null).toBe(warns);
  });

  it('warns when the view has filters alert rules cannot apply', async () => {
    await renderFlyout({
      serviceName: 'otel-shop',
      templateId: 'traffic_drop',
      metric: 'sessions',
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
      hasUnsupportedFilters: true,
    });

    expect(screen.getByTestId('digitalExperienceAlertFiltersIgnored')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceAlertKueryIgnored')).not.toBeInTheDocument();
  });

  it.each([
    ['says it is mobile', { isMobile: true }],
    ['has only a mobile template', {}],
  ])(
    'says a mobile rule applies a single OS and release only, when the view has more filters and %s',
    async (_, prefill) => {
      await renderFlyout({
        serviceName: 'shop-mobile',
        ...prefill,
        templateId: 'mobile_crash_free_sessions',
        osName: 'iOS',
        hasUnsupportedFilters: true,
      });

      expect(screen.getByTestId('digitalExperienceAlertFiltersIgnored')).toHaveTextContent(
        'Alert rules can only apply a single OS and release of this view'
      );
    }
  );

  it('scopes mobile alerts to the selected release', async () => {
    await renderFlyout({
      serviceName: 'shop-mobile',
      isMobile: true,
      templateId: 'mobile_crash_free_sessions',
      release: '8.4.0',
    });

    expect(screen.queryByTestId('digitalExperienceAlertKueryIgnored')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceAlertGeneratedQuery')).toHaveTextContent(
      'service.version == "8.4.0"'
    );
  });

  it('hides the sample floor for templates that do not use one', async () => {
    await renderFlyout({ serviceName: 'otel-shop', templateId: 'error_group_spike' });

    expect(screen.queryByTestId('digitalExperienceAlertMinSamplesInput')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceAlertCreateSubmit')).toBeEnabled();
  });
});

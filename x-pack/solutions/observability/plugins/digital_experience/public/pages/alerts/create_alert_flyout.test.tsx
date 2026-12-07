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
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { CreateAlertFlyout } from './create_alert_flyout';
import type { CreateAlertPrefill } from './create_alert_context';

jest.mock('../../hooks/use_api_client');
jest.mock('../../hooks/use_kibana_services');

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

  const renderFlyout = (prefill: CreateAlertPrefill) =>
    render(
      <I18nProvider>
        <EuiProvider>
          <CreateAlertFlyout prefill={prefill} onClose={jest.fn()} onCreated={onCreated} />
        </EuiProvider>
      </I18nProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useApiClient).mockReturnValue({ fetch } as never);
    jest.mocked(useKibanaServices).mockReturnValue({
      notifications: { toasts: { addSuccess } },
      share: { url: { locators: { get: () => ({ getRedirectUrl }) } } },
      application: { capabilities: { discover_v2: { show: true } } },
    } as never);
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
    renderFlyout({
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

  it('shows the vital ratings and the worst recent value next to the threshold', async () => {
    renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    expect(screen.getByText(/Good ≤ .*2,500.*, poor > .*4,000/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/Worst recent: .*5,100.* \(\/checkout\)/)).toBeInTheDocument();
    });
  });

  it('links the generated query to Discover over the lookback window', () => {
    renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    expect(screen.getByTestId('digitalExperienceAlertQueryOpenInDiscover')).toHaveAttribute(
      'href',
      '/app/discover#/esql'
    );
    expect(getRedirectUrl).toHaveBeenCalledWith({
      query: { esql: expect.stringContaining('PERCENTILE') },
      timeRange: { from: 'now-15m', to: 'now' },
    });
  });

  it('blocks submit when the lookback window is shorter than the check interval', () => {
    renderFlyout({ serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' });

    fireEvent.change(screen.getByTestId('digitalExperienceAlertEverySelect'), {
      target: { value: '1h' },
    });

    expect(screen.getByText(/Must be at least as long as the check interval/)).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceAlertCreateSubmit')).toBeDisabled();
  });

  it('labels the page dimension as Screen for mobile templates', () => {
    renderFlyout({ serviceName: 'otel-android', isMobile: true });

    expect(screen.getByTestId('digitalExperienceAlertGroupBy-page')).toHaveTextContent('Screen');
    expect(screen.getByText('Min sessions')).toBeInTheDocument();
  });

  it('hides the sample floor for templates that do not use one', () => {
    renderFlyout({ serviceName: 'otel-shop', templateId: 'error_group_spike' });

    expect(screen.queryByTestId('digitalExperienceAlertMinSamplesInput')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceAlertCreateSubmit')).toBeEnabled();
  });
});

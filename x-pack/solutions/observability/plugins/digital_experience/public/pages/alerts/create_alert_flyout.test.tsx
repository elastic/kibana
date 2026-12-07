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

jest.mock('../../hooks/use_api_client');
jest.mock('../../hooks/use_kibana_services');

describe('CreateAlertFlyout', () => {
  const fetch = jest.fn();
  const addSuccess = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useApiClient).mockReturnValue({ fetch } as never);
    jest.mocked(useKibanaServices).mockReturnValue({
      notifications: { toasts: { addSuccess } },
    } as never);
  });

  it('shows prefilled context, generated ES|QL, live preview, and creates a rule on submit', async () => {
    fetch.mockImplementation(async (endpoint: string) => {
      if (endpoint === 'POST /internal/digital_experience/alerts/preview') {
        return {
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
              groupValues: { page: '/checkout' },
              value: 5100,
              samples: 14,
              breaching: true,
              sampleSessionIds: ['sess-1'],
            },
          ],
        };
      }
      if (endpoint === 'POST /internal/digital_experience/alerts') {
        return { id: 'rule-99', name: 'LCP p75 — otel-shop' };
      }
      return {};
    });

    const onClose = jest.fn();
    const onCreated = jest.fn();

    render(
      <I18nProvider>
        <EuiProvider>
          <CreateAlertFlyout
            prefill={{
              serviceName: 'otel-shop',
              templateId: 'web_vital',
              vital: 'lcp',
              environment: 'production',
              filters: { pageUrl: [{ value: '/checkout', exclude: false }] },
            }}
            onClose={onClose}
            onCreated={onCreated}
          />
        </EuiProvider>
      </I18nProvider>
    );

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
          }),
        },
      })
    );
    expect(addSuccess).toHaveBeenCalledTimes(1);
  });
});

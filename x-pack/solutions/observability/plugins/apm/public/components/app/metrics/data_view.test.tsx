/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { Metrics } from '.';
import { ServiceMetrics } from './service_metrics';
import { JsonMetricsDashboard } from './static_dashboard';
import { hasDashboard } from './static_dashboard/helper';

let mockAgentName = 'java';
const mockCreate = jest.fn();
const mockAddDanger = jest.fn();
const mockCallApmApi = jest.fn();
const mockServices = {
  dataViews: { create: mockCreate },
  notifications: { toasts: { addDanger: mockAddDanger } },
};

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({ services: mockServices }),
}));
jest.mock('../../../services/rest/create_call_apm_api', () => ({
  callApmApi: () => mockCallApmApi(),
}));
jest.mock('../../../context/apm_service/use_apm_service_context', () => ({
  useApmServiceContext: () => ({ agentName: mockAgentName, serviceAgentStatus: 'success' }),
}));
jest.mock('../../../hooks/use_apm_params', () => ({ useApmParams: () => ({ query: {} }) }));
jest.mock('../../../hooks/use_time_range', () => ({ useTimeRange: () => ({}) }));
jest.mock('../../../hooks/use_service_mixed_ingestion_fetcher', () => ({
  useServiceMixedIngestionFetcher: () => ({ data: { hasMultipleAgentTypes: true } }),
}));
jest.mock('../../../hooks/use_fetcher', () => ({
  FETCH_STATUS: { LOADING: 'loading', SUCCESS: 'success', FAILURE: 'failure' },
}));
jest.mock('./static_dashboard/helper', () => ({ hasDashboard: jest.fn() }));
jest.mock('./static_dashboard', () => ({ JsonMetricsDashboard: jest.fn(() => null) }));
jest.mock('./service_metrics', () => ({ ServiceMetrics: jest.fn(() => null) }));
jest.mock('./serverless_metrics', () => ({}));
jest.mock('./jvm_metrics_overview', () => ({}));
jest.mock('./metrics_callouts', () => ({ MixedAgentCallout: () => <div>Mixed agents</div> }));

describe('Metrics with the ad hoc APM data view', () => {
  const apmIndices = { metric: 'metrics*' };

  beforeEach(() => {
    jest.clearAllMocks();
    mockAgentName = 'java';
    jest.mocked(hasDashboard).mockReturnValue(true);
    mockCallApmApi.mockResolvedValue({ apmDataViewIndexPattern: 'metrics*', apmIndices });
  });

  it('waits for field discovery before mounting the dashboard', async () => {
    const dataView = { id: 'apm' };
    const pending = Promise.withResolvers<typeof dataView>();
    mockCreate.mockReturnValueOnce(pending.promise);

    render(<Metrics />);
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.getByText('Loading metrics')).toBeInTheDocument();
    expect(screen.getByText('Mixed agents')).toBeInTheDocument();
    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(JsonMetricsDashboard).not.toHaveBeenCalled();

    pending.resolve(dataView);
    await waitFor(() => expect(JsonMetricsDashboard).toHaveBeenCalled());
    expect(jest.mocked(JsonMetricsDashboard).mock.calls[0][0]).toMatchObject({
      dataView,
      apmIndices,
    });
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(ServiceMetrics).not.toHaveBeenCalled();
  });

  it.each([
    { stage: 'index lookup', request: mockCallApmApi, message: 'Request failed', toastCount: 1 },
    { stage: 'field discovery', request: mockCreate, message: 'Request failed', toastCount: 1 },
    {
      stage: 'missing indices',
      request: mockCreate,
      message: 'No matching indices found',
      toastCount: 0,
    },
  ])('shows an error for $stage', async ({ request, message, toastCount }) => {
    mockAgentName = 'opentelemetry/nodejs/elastic';
    request.mockRejectedValueOnce(new Error(message));
    render(<Metrics />);

    const error = await screen.findByText(
      'Unable to load the data view for the metrics dashboard.'
    );
    expect(error.closest('[data-test-subj="apmMetricsDataViewError"]')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByText('Mixed agents')).toBeInTheDocument();
    expect(mockAddDanger).toHaveBeenCalledTimes(toastCount);
    expect(ServiceMetrics).not.toHaveBeenCalled();
    expect(JsonMetricsDashboard).not.toHaveBeenCalled();
  });

  it.each(['java', 'nodejs'])('keeps classic %s charts below the error', async (agentName) => {
    mockAgentName = agentName;
    mockCreate.mockRejectedValueOnce(new Error('Request failed'));
    render(<Metrics />);

    expect(
      await screen.findByText('Unable to load the data view for the metrics dashboard.')
    ).toBeInTheDocument();
    expect(ServiceMetrics).toHaveBeenCalled();
    expect(JsonMetricsDashboard).not.toHaveBeenCalled();
  });

  it('renders classic metrics immediately when there is no dashboard', () => {
    jest.mocked(hasDashboard).mockReturnValue(false);
    mockCallApmApi.mockReturnValueOnce(Promise.withResolvers().promise);

    render(<Metrics />);
    expect(ServiceMetrics).toHaveBeenCalled();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(JsonMetricsDashboard).not.toHaveBeenCalled();
  });
});

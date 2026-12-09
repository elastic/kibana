/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { GenericEntity } from '.';
import { useGetGenericEntity } from './hooks/use_get_generic_entity';
import { useEntityAnalyticsRoutes } from '../../../../entity_analytics/api/api';

jest.mock('./hooks/use_get_generic_entity');
jest.mock('../../../../entity_analytics/api/api');
jest.mock('../../../../entity_analytics/api/hooks/use_risk_score', () => ({
  useRiskScore: () => ({ refetch: jest.fn() }),
}));
jest.mock('../../../../entity_analytics/api/hooks/use_refetch_query_by_id', () => ({
  useRefetchQueryById: () => jest.fn(),
}));
jest.mock('../../../../entity_analytics/api/hooks/use_calculate_entity_risk_score', () => ({
  useCalculateEntityRiskScore: () => ({ calculateEntityRiskScore: jest.fn() }),
}));
jest.mock('../../../use_flyout_api', () => ({
  useFlyoutApi: () => ({}),
}));
jest.mock('@kbn/cloud-security-posture-common/utils/ui_metrics', () => ({
  GENERIC_ENTITY_FLYOUT_OPENED: 'generic-entity-flyout-opened',
  uiMetricService: { trackUiMetric: jest.fn() },
}));
jest.mock('./header', () => ({
  GenericEntityFlyoutHeader: () => <div data-test-subj="generic-header" />,
}));
jest.mock('./content', () => ({
  GenericEntityFlyoutContent: () => <div data-test-subj="generic-content" />,
}));
jest.mock('./footer', () => ({
  GenericEntityFlyoutFooter: () => <div data-test-subj="generic-footer" />,
}));

const mockUseGetGenericEntity = useGetGenericEntity as jest.Mock;
const mockFetchAssetCriticality = jest.fn();

const entityHit = {
  _id: 'doc-id',
  _index: 'entities',
  _source: { entity: { id: 'entity-id', name: 'entity-name', type: 'host' } },
  fields: {},
};

const renderGenericEntity = () => {
  // Real react-query client so that the asset criticality query (which is disabled
  // until the entity is found) reports its actual loading state.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <IntlProvider locale="en">
      <QueryClientProvider client={queryClient}>
        <GenericEntity scopeId="scope" entityId="entity-id" />
      </QueryClientProvider>
    </IntlProvider>
  );
};

describe('GenericEntity', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useEntityAnalyticsRoutes as jest.Mock).mockReturnValue({
      fetchAssetCriticality: mockFetchAssetCriticality,
      createAssetCriticality: jest.fn(),
      deleteAssetCriticality: jest.fn(),
    });
  });

  it('shows the loading spinner while the entity is loading', () => {
    mockUseGetGenericEntity.mockReturnValue({
      getGenericEntity: { isLoading: true, isError: false, data: undefined },
    });

    renderGenericEntity();

    expect(screen.getByTestId('generic-flyout-loading')).toBeInTheDocument();
    expect(mockFetchAssetCriticality).not.toHaveBeenCalled();
  });

  it('shows the error prompt when the entity is not found', () => {
    mockUseGetGenericEntity.mockReturnValue({
      getGenericEntity: { isLoading: false, isError: false, data: undefined },
    });

    renderGenericEntity();

    expect(screen.getByTestId('generic-right-flyout-error-prompt')).toBeInTheDocument();
    expect(screen.queryByTestId('generic-flyout-loading')).not.toBeInTheDocument();
    expect(mockFetchAssetCriticality).not.toHaveBeenCalled();
  });

  it('shows the error prompt when fetching the entity fails', () => {
    mockUseGetGenericEntity.mockReturnValue({
      getGenericEntity: { isLoading: false, isError: true, data: undefined },
    });

    renderGenericEntity();

    expect(screen.getByTestId('generic-right-flyout-error-prompt')).toBeInTheDocument();
    expect(screen.queryByTestId('generic-flyout-loading')).not.toBeInTheDocument();
  });

  it('shows the loading spinner while the asset criticality loads, then the entity', async () => {
    let resolveCriticality: (value: null) => void = () => {};
    mockFetchAssetCriticality.mockReturnValue(
      new Promise((resolve) => {
        resolveCriticality = resolve;
      })
    );
    mockUseGetGenericEntity.mockReturnValue({
      getGenericEntity: { isLoading: false, isError: false, data: entityHit },
    });

    renderGenericEntity();

    expect(screen.getByTestId('generic-flyout-loading')).toBeInTheDocument();
    expect(mockFetchAssetCriticality).toHaveBeenCalledWith({
      idField: 'entity.id',
      idValue: 'entity-id',
    });

    resolveCriticality(null);

    await waitFor(() => expect(screen.getByTestId('generic-header')).toBeInTheDocument());
    expect(screen.queryByTestId('generic-flyout-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('generic-content')).toBeInTheDocument();
    expect(screen.getByTestId('generic-footer')).toBeInTheDocument();
  });
});

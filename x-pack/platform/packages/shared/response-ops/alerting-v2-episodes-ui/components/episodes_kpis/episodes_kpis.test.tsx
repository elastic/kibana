/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TimeRange } from '@kbn/es-query';
import type { EpisodesFilterState } from '@kbn/alerting-v2-common-queries';
import { useEpisodesKpisQuery } from '../../hooks/use_episodes_kpis_query';
import { TagRuleIdsLimitError } from '../../utils/fetch_tag_rule_ids';
import { EpisodesKpis } from './episodes_kpis';

jest.mock('../../hooks/use_episodes_kpis_query');

const mockUseEpisodesKpisQuery = jest.mocked(useEpisodesKpisQuery);

const mockServices = {} as React.ComponentProps<typeof EpisodesKpis>['services'];
const mockFilterState: EpisodesFilterState = {};
const mockTimeRange: TimeRange = { from: 'now-24h', to: 'now' };
const mockRefetch = jest.fn();

const mockKpisData = {
  alertsCount: 2,
  firingRules: 2,
  assignedToMe: 0,
  unassigned: 2,
  acknowledged: 0,
  snoozed: 0,
};

const mockQueryResult = (
  overrides: Partial<ReturnType<typeof useEpisodesKpisQuery>> = {}
): ReturnType<typeof useEpisodesKpisQuery> => ({
  data: undefined,
  isLoading: false,
  isError: false,
  error: undefined,
  sourceErrors: [],
  refetch: mockRefetch,
  ...overrides,
});

const mockHttpError = (status: number, message: string) =>
  Object.assign(new Error(message), { response: { status } });

const renderKpis = () =>
  render(
    <EpisodesKpis services={mockServices} filterState={mockFilterState} timeRange={mockTimeRange} />
  );

describe('EpisodesKpis', () => {
  it('renders loading state with skeleton stats', () => {
    mockUseEpisodesKpisQuery.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      sourceErrors: [],
      error: undefined,
      refetch: mockRefetch,
    });

    render(
      <EpisodesKpis
        services={mockServices}
        filterState={mockFilterState}
        timeRange={mockTimeRange}
      />
    );

    // Panel titles are always visible
    expect(screen.getByText('Alerts')).toBeInTheDocument();
    expect(screen.getByText('Alert actions')).toBeInTheDocument();

    // Stat descriptions are always visible even during loading
    expect(screen.getByText('Alerts count')).toBeInTheDocument();
    expect(screen.getByText('Firing rules')).toBeInTheDocument();
    expect(screen.getByText('Assigned to me')).toBeInTheDocument();
    expect(screen.getByText('Unassigned alerts')).toBeInTheDocument();
    expect(screen.getByText('Acknowledged')).toBeInTheDocument();
    expect(screen.getByText('Snoozed')).toBeInTheDocument();
  });

  it('renders data when the query succeeds', () => {
    mockUseEpisodesKpisQuery.mockReturnValue({
      data: {
        alertsCount: 42,
        firingRules: 5,
        assignedToMe: 3,
        unassigned: 12,
        acknowledged: 8,
        snoozed: 2,
      },
      isLoading: false,
      isError: false,
      sourceErrors: [],
      error: undefined,
      refetch: mockRefetch,
    });

    render(
      <EpisodesKpis
        services={mockServices}
        filterState={mockFilterState}
        timeRange={mockTimeRange}
      />
    );

    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('8')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('replaces the stats with an error callout when the query fails without data', () => {
    mockUseEpisodesKpisQuery.mockReturnValue(
      mockQueryResult({ isError: true, error: new Error('failed') })
    );

    renderKpis();

    expect(screen.getByTestId('episodesKpisError')).toHaveTextContent(
      'Unable to load alert statistics'
    );
    expect(screen.queryByTestId('episodesKpisAlertsPanel')).not.toBeInTheDocument();
  });

  it('shows the error callout above the stats when a source fails', () => {
    mockUseEpisodesKpisQuery.mockReturnValue(
      mockQueryResult({
        data: mockKpisData,
        sourceErrors: [{ sourceId: 'v1', error: mockHttpError(500, 'classic failed') }],
      })
    );

    renderKpis();

    expect(screen.getByTestId('episodesKpisError')).toBeInTheDocument();
    expect(screen.getByTestId('episodesKpisAlertsPanel')).toBeInTheDocument();
  });

  it('keeps the previous stats when a refetch fails', () => {
    mockUseEpisodesKpisQuery.mockReturnValue(
      mockQueryResult({ data: mockKpisData, isError: true, error: new Error('failed') })
    );

    renderKpis();

    expect(screen.getByTestId('episodesKpisError')).toBeInTheDocument();
    expect(screen.getByTestId('episodesKpisAlertsPanel')).toBeInTheDocument();
  });

  it('does not show the error callout for swallowed source errors', () => {
    mockUseEpisodesKpisQuery.mockReturnValue(
      mockQueryResult({
        data: mockKpisData,
        sourceErrors: [{ sourceId: 'v1', error: mockHttpError(403, 'Forbidden') }],
      })
    );

    renderKpis();

    expect(screen.queryByTestId('episodesKpisError')).not.toBeInTheDocument();
  });

  it('tells the user to narrow the tags instead of offering a retry when they match too many rules', () => {
    mockUseEpisodesKpisQuery.mockReturnValue(
      mockQueryResult({
        sourceErrors: [{ sourceId: 'alerting_v2', error: new TagRuleIdsLimitError() }],
      })
    );

    renderKpis();

    expect(screen.getByTestId('episodesKpisError')).toHaveTextContent(
      'Select fewer or more specific tags.'
    );
    expect(screen.queryByTestId('episodesKpisError-retry')).not.toBeInTheDocument();
  });

  it('refetches when clicking retry', async () => {
    mockUseEpisodesKpisQuery.mockReturnValue(
      mockQueryResult({ isError: true, error: new Error('failed') })
    );

    renderKpis();
    await userEvent.click(screen.getByTestId('episodesKpisError-retry'));

    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it('passes filterState and timeRange to the hook', () => {
    mockUseEpisodesKpisQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
      sourceErrors: [],
      error: undefined,
      refetch: mockRefetch,
    });

    const specificTimeRange: TimeRange = { from: 'now-7d', to: 'now' };
    const specificFilterState: EpisodesFilterState = { status: ['active'] };

    render(
      <EpisodesKpis
        services={mockServices}
        filterState={specificFilterState}
        timeRange={specificTimeRange}
      />
    );

    expect(mockUseEpisodesKpisQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        filterState: specificFilterState,
        timeRange: specificTimeRange,
      })
    );
  });
});

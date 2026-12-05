/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { TrailRange, TrailSummary } from '@kbn/alertzero-common';
import { useTrailSummary } from '../../hooks/use_trails_api';
import { TrailRangePanel } from './trail_range_panel';

jest.mock('../../hooks/use_trails_api');
const mockUseTrailSummary = useTrailSummary as jest.Mock;

const summary: TrailSummary = {
  range: '24h',
  unit: 'alerts',
  truePositive: 3,
  falsePositive: 41,
  inconclusive: 5,
  failed: 2,
  pendingProposals: 7,
};

const renderPanel = (range: TrailRange = '24h') => {
  const onRangeChange = jest.fn();
  render(
    <I18nProvider>
      <EuiProvider>
        <TrailRangePanel range={range} onRangeChange={onRangeChange} />
      </EuiProvider>
    </I18nProvider>
  );
  return { onRangeChange };
};

const TILE_IDS = [
  'truePositive',
  'falsePositive',
  'inconclusive',
  'failed',
  'pendingProposals',
] as const;

beforeEach(() => {
  mockUseTrailSummary.mockReturnValue({ data: summary, isLoading: false, error: null });
});

describe('trail_range_panel', () => {
  it('renders the three range options with 24h selected by default and five tiles', () => {
    renderPanel();

    const selector = screen.getByTestId('trailRangeSelector');
    expect(within(selector).getAllByRole('button')).toHaveLength(3);
    expect(within(selector).getByRole('button', { name: 'Last 24 hours' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(within(selector).getByRole('button', { name: 'Last 7 days' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(within(selector).getByRole('button', { name: 'Last 30 days' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    TILE_IDS.forEach((id) => expect(screen.getByTestId(`trailSummaryTile-${id}`)).toBeVisible());
    expect(
      within(screen.getByTestId('trailSummaryTile-falsePositive')).getByText('41')
    ).toBeVisible();
  });

  it('asks the summary hook for the selected range', () => {
    renderPanel('30d');

    expect(mockUseTrailSummary).toHaveBeenCalledWith('30d');
    expect(screen.getByTestId('trailRange-30d')).toHaveAttribute('aria-pressed', 'true');
  });

  it('calls onRangeChange with 7d', () => {
    const { onRangeChange } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));

    expect(onRangeChange).toHaveBeenCalledWith('7d');
  });

  it('shows the unit on each alert-based tile', () => {
    renderPanel();

    (['truePositive', 'falsePositive', 'inconclusive', 'failed'] as const).forEach((id) => {
      expect(screen.getByTestId(`trailSummaryTile-${id}`)).toHaveTextContent('alerts');
    });
    expect(screen.getByTestId('trailSummaryTile-pendingProposals')).toHaveTextContent('proposals');
    expect(screen.getByTestId('trailSummaryTile-pendingProposals')).not.toHaveTextContent('alerts');
  });

  it('shows a loading state on every tile while the summary loads', () => {
    mockUseTrailSummary.mockReturnValue({ data: undefined, isLoading: true, error: null });
    renderPanel();

    TILE_IDS.forEach((id) => {
      expect(screen.getByTestId(`trailSummaryTile-${id}`)).toBeVisible();
      expect(
        within(screen.getByTestId(`trailSummaryTile-${id}`)).getByLabelText('Statistic is loading')
      ).toBeInTheDocument();
    });
    expect(screen.queryByTestId('trailSummaryError')).not.toBeInTheDocument();
  });

  it('shows an inline callout and keeps the selector and tiles when the summary fails', () => {
    mockUseTrailSummary.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('boom'),
    });
    renderPanel();

    expect(screen.getByTestId('trailSummaryError')).toBeVisible();
    expect(screen.getByTestId('trailRangeSelector')).toBeVisible();
    TILE_IDS.forEach((id) => {
      expect(within(screen.getByTestId(`trailSummaryTile-${id}`)).getByText('—')).toBeVisible();
    });
  });
});

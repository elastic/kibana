/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { VersionTrendsResponse } from '../../../../../common/types/versions';
import { VersionTrendCharts } from './version_trend_charts';

const HOUR = 3_600_000;

const TRENDS: VersionTrendsResponse = {
  histogram: { interval: { value: 600, unit: 's' }, start: 0, end: 2 * HOUR },
  lcp: [
    { time: 0, version: '1.0.0', value: 2400 },
    { time: HOUR, version: '1.1.0', value: 3100 },
    { time: HOUR, version: '1.2.0-canary', value: 2500 },
  ],
  jsErrorsPerLoad: [{ time: HOUR, version: '1.1.0', value: 0.08 }],
};

const renderCharts = (props: Partial<React.ComponentProps<typeof VersionTrendCharts>> = {}) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <VersionTrendCharts
          trends={TRENDS}
          isLoading={false}
          version="1.1.0"
          baselineVersions={['1.0.0']}
          baselineLabel="1.0.0"
          {...props}
        />
      </EuiProvider>
    </I18nProvider>
  );

describe('VersionTrendCharts', () => {
  it('names the compared version, its baseline and the other versions it draws in grey', () => {
    renderCharts();

    expect(
      screen.getByTestId('digitalExperienceOverviewVersionTrendsLegend-selected')
    ).toHaveTextContent('1.1.0');
    expect(
      screen.getByTestId('digitalExperienceOverviewVersionTrendsLegend-baseline')
    ).toHaveTextContent('1.0.0');
    expect(
      screen.getByTestId('digitalExperienceOverviewVersionTrendsLegend-other')
    ).toHaveTextContent('Other versions');
    expect(screen.getByTestId('digitalExperienceOverviewVersionTrend-lcp')).toBeInTheDocument();
  });

  it('leaves the other versions out of the legend when it draws none', () => {
    renderCharts({
      baselineVersions: ['1.0.0', '1.2.0-canary'],
      baselineLabel: 'Previous versions',
    });

    expect(screen.queryByTestId('digitalExperienceOverviewVersionTrendsLegend-other')).toBeNull();
  });

  it('says so when a metric has no data in the time range', () => {
    renderCharts({ trends: { ...TRENDS, jsErrorsPerLoad: [] } });

    expect(
      screen.getByTestId('digitalExperienceOverviewVersionTrend-jsErrorsPerLoad')
    ).toHaveTextContent('No data in the time range');
  });

  it('says that the trends failed, with a way to try again, and leaves the charts out', () => {
    const onRetry = jest.fn();
    renderCharts({ trends: undefined, error: new Error('boom'), onRetry });

    expect(screen.getByTestId('digitalExperienceOverviewVersionTrendsError')).toHaveTextContent(
      'Could not load the trends'
    );
    expect(screen.queryByTestId('digitalExperienceOverviewVersionTrend-lcp')).toBeNull();
    fireEvent.click(screen.getByTestId('digitalExperienceOverviewVersionTrendsRetry'));
    expect(onRetry).toHaveBeenCalled();
  });

  it('shows a placeholder while the trends load', () => {
    renderCharts({ trends: undefined, isLoading: true });

    expect(screen.queryByTestId('digitalExperienceOverviewVersionTrend-lcp')).toBeNull();
  });
});

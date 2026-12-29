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
import { createFormatters, useFormatters } from '../../../hooks/use_formatters';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { SessionsOverTimeChart, SessionsHistogram, issueLegendLabel } from './sessions_histogram';

jest.mock('@kbn/charts-theme', () => ({ useElasticChartsTheme: () => ({}) }));
jest.mock('../../../hooks/use_formatters', () => ({
  ...jest.requireActual('../../../hooks/use_formatters'),
  useFormatters: jest.fn(),
}));

const LABELS = { crashes: 'crashes', failedRequests: 'failed requests', errors: 'errors' };
const DEFAULT_LABEL = 'With crashes or errors';

const renderChart = (props: Partial<React.ComponentProps<typeof SessionsOverTimeChart>> = {}) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <SessionsOverTimeChart
          histogram={undefined}
          issueLabel="With crashes"
          isLoading={false}
          error={new Error('failed')}
          onRetry={jest.fn()}
          isCollapsed={false}
          onToggle={jest.fn()}
          onTimeRangeSelect={jest.fn()}
          {...props}
        />
      </EuiProvider>
    </I18nProvider>
  );

describe('issueLegendLabel', () => {
  it('lists the selected issues', () => {
    expect(issueLegendLabel(['crashes', 'failedRequests'], LABELS, DEFAULT_LABEL)).toBe(
      'With crashes and failed requests'
    );
  });

  it('gives the default label when no issue is selected', () => {
    expect(issueLegendLabel([], LABELS, DEFAULT_LABEL)).toBe(DEFAULT_LABEL);
  });
});

describe('SessionsOverTimeChart', () => {
  beforeEach(() => {
    jest.mocked(useFormatters).mockReturnValue(createFormatters(createUiSettingsMock()));
  });

  it('names its parts after the test subject it is given, so each tab keeps its own', () => {
    renderChart({ 'data-test-subj': 'digitalExperienceMobileSessionsChart' });

    expect(screen.getByTestId('digitalExperienceMobileSessionsChart')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobileSessionsChartToggle')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobileSessionsChartLegend')).toHaveTextContent(
      'With crashes'
    );
    expect(screen.getByTestId('digitalExperienceMobileSessionsChartError')).toBeInTheDocument();
  });

  it('retries and collapses', () => {
    const onRetry = jest.fn();
    const onToggle = jest.fn();
    renderChart({ onRetry, onToggle });

    fireEvent.click(screen.getByTestId('digitalExperienceSessionsChartRetry'));
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsChartToggle'));

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

describe('SessionsHistogram', () => {
  it('labels the web sessions with the selected web issues', () => {
    jest.mocked(useFormatters).mockReturnValue(createFormatters(createUiSettingsMock()));
    render(
      <I18nProvider>
        <EuiProvider>
          <SessionsHistogram
            histogram={undefined}
            selected={['jsErrors']}
            isLoading={false}
            error={new Error('failed')}
            onRetry={jest.fn()}
            isCollapsed={false}
            onToggle={jest.fn()}
            onTimeRangeSelect={jest.fn()}
          />
        </EuiProvider>
      </I18nProvider>
    );

    expect(screen.getByTestId('digitalExperienceSessionsChartLegend')).toHaveTextContent(
      'With JS errors'
    );
  });
});

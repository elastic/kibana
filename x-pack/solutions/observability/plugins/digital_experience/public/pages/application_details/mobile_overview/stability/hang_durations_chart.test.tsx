/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { BarSeriesProps } from '@elastic/charts';
import type { MobileFreezeRatesResponse } from '../../../../../common/types/mobile';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { ChartPanel } from '../chart_panel';
import { HangDurationsChart } from './hang_durations_chart';

const mockBars: BarSeriesProps[] = [];

// jsdom draws no canvas, so the test reads the series the chart is given.
jest.mock('@elastic/charts', () => {
  const actual = jest.requireActual('@elastic/charts');
  return {
    ...actual,
    BarSeries: (props: BarSeriesProps) => {
      mockBars.push(props);
      return null;
    },
  };
});

jest.mock('../../../../hooks/use_kibana_services');
jest.mock('../chart_panel', () => ({
  ChartPanel: jest.fn(
    ({
      title,
      hasData,
      emptyMessage,
      children,
    }: {
      title: string;
      hasData: boolean;
      emptyMessage: string;
      children: React.ReactNode;
    }) => (
      <>
        <h3>{title}</h3>
        {hasData ? children : emptyMessage}
      </>
    )
  ),
}));

const HANG_DURATIONS: MobileFreezeRatesResponse['hangDurations'] = [
  { bin: 'under_1s', hangs: 7 },
  { bin: '1s_to_2s', hangs: 0 },
  { bin: '2s_to_5s', hangs: 2 },
  { bin: '5s_and_over', hangs: 1 },
];

const renderChart = (
  hangDurations: MobileFreezeRatesResponse['hangDurations'] = HANG_DURATIONS,
  hangThresholds: number[] = [250, 2000]
) =>
  render(<HangDurationsChart hangDurations={hangDurations} hangThresholds={hangThresholds} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });

beforeEach(() => {
  mockBars.length = 0;
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('HangDurationsChart', () => {
  it('bars the hangs of every duration bin, in order', () => {
    renderChart();

    expect(screen.getByRole('heading', { name: 'Hang durations' })).toBeInTheDocument();
    expect(mockBars.map(({ data }) => data)).toEqual([
      [
        { bin: 'Under 1 s', hangs: 7 },
        { bin: '1 to 2 s', hangs: 0 },
        { bin: '2 to 5 s', hangs: 2 },
        { bin: '5 s and over', hangs: 1 },
      ],
    ]);
  });

  it('names the hang thresholds the app reported in its tooltip', () => {
    renderChart();

    expect(jest.mocked(ChartPanel).mock.calls.at(-1)?.[0].tooltip).toContain(
      'Hang thresholds reported: 250 ms, 2.00 s.'
    );
  });

  it('names no threshold when the app reported none', () => {
    renderChart(HANG_DURATIONS, []);

    expect(jest.mocked(ChartPanel).mock.calls.at(-1)?.[0].tooltip).not.toContain('reported');
  });

  it('says there were no hangs with a duration', () => {
    renderChart(
      HANG_DURATIONS.map(({ bin }) => ({ bin, hangs: 0 })),
      []
    );

    expect(
      screen.getByText('No hangs with a duration in the time range and filters.')
    ).toBeInTheDocument();
    expect(mockBars).toEqual([]);
  });
});

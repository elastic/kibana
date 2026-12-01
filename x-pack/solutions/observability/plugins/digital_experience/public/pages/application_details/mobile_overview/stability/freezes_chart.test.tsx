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
import type { AxisProps, BarSeriesProps } from '@elastic/charts';
import type { MobileFreezesResponse } from '../../../../../common/types/mobile';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { FreezesChart } from './freezes_chart';

const mockBars: BarSeriesProps[] = [];
const mockAxes: AxisProps[] = [];

// jsdom draws no canvas, so the test reads the series and axes the chart is given.
jest.mock('@elastic/charts', () => {
  const actual = jest.requireActual('@elastic/charts');
  return {
    ...actual,
    BarSeries: (props: BarSeriesProps) => {
      mockBars.push(props);
      return null;
    },
    Axis: (props: AxisProps) => {
      mockAxes.push(props);
      return null;
    },
  };
});

jest.mock('../../../../hooks/use_kibana_services');

const HOUR = 3_600_000;

const POINTS: MobileFreezesResponse['points'] = [
  { timestamp: 0, anr: 3, hang: 1 },
  { timestamp: HOUR, anr: 0, hang: 0 },
  { timestamp: 2 * HOUR, anr: 1, hang: 0 },
];

const renderChart = ({
  points = POINTS,
  totals,
}: Partial<Pick<MobileFreezesResponse, 'points' | 'totals'>> = {}) =>
  render(
    <FreezesChart
      points={points}
      totals={totals ?? { anr: 4, hang: 1 }}
      histogram={{ interval: { value: 3600, unit: 's' }, start: 0, end: 3 * HOUR }}
      onTimeRangeSelect={jest.fn()}
    />,
    {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>{children}</EuiProvider>
        </I18nProvider>
      ),
    }
  );

beforeEach(() => {
  mockBars.length = 0;
  mockAxes.length = 0;
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('FreezesChart', () => {
  it('stacks a bar per kind over every bucket', () => {
    renderChart();

    expect(screen.getByRole('heading', { name: 'ANRs and hangs over time' })).toBeInTheDocument();
    expect(mockBars.map(({ name, yAccessors }) => ({ name, yAccessors }))).toEqual([
      { name: 'ANRs (Android)', yAccessors: ['anr'] },
      { name: 'Hangs (iOS)', yAccessors: ['hang'] },
    ]);
    mockBars.forEach(({ data, stackAccessors }) => {
      expect(data).toBe(POINTS);
      expect(stackAccessors).toEqual(['timestamp']);
    });
  });

  it('ticks the count axis on whole freezes only, as a sparse range would show 0.5', () => {
    renderChart();

    expect(mockAxes.find(({ id }) => id === 'freezesAxis')).toMatchObject({
      maximumFractionDigits: 0,
    });
  });

  it('leaves out a kind without freezes in the range, e.g. hangs on an Android-only app', () => {
    renderChart({ totals: { anr: 4, hang: 0 } });

    expect(mockBars.map(({ name }) => name)).toEqual(['ANRs (Android)']);
  });

  it('says there were no freezes when neither kind has any', () => {
    renderChart({ totals: { anr: 0, hang: 0 } });

    expect(screen.getByText('No ANRs or hangs in the time range and filters.')).toBeInTheDocument();
    expect(mockBars).toEqual([]);
  });
});

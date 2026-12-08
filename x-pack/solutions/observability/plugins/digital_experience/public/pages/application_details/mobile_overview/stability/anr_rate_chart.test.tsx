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
import type { AxisProps, BarSeriesProps, LineAnnotationProps } from '@elastic/charts';
import { ANR_RATE_THRESHOLD } from '../../../../../common/mobile/freezes';
import type { MobileFreezeRatesResponse } from '../../../../../common/types/mobile';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { AnrRateChart } from './anr_rate_chart';

const mockAxes: AxisProps[] = [];
const mockBars: BarSeriesProps[] = [];
const mockAnnotations: LineAnnotationProps[] = [];

jest.mock('@elastic/charts', () => {
  const actual = jest.requireActual('@elastic/charts');
  return {
    ...actual,
    Axis: (props: AxisProps) => {
      mockAxes.push(props);
      return null;
    },
    BarSeries: (props: BarSeriesProps) => {
      mockBars.push(props);
      return null;
    },
    LineAnnotation: (props: LineAnnotationProps) => {
      mockAnnotations.push(props);
      return null;
    },
  };
});

jest.mock('../../../../hooks/use_kibana_services');

const DAY = 24 * 3_600_000;

const ANR: MobileFreezeRatesResponse['anr'] = {
  hasUsers: true,
  isReported: true,
  isDaily: true,
  histogram: { interval: { value: 1, unit: 'd' }, start: 0, end: 3 * DAY },
  points: [
    { timestamp: 0, users: 1000, anrUsers: 2, rate: 0.002 },
    { timestamp: DAY, users: 500, anrUsers: 4, rate: 0.008 },
  ],
  rate: 0.005,
};

const renderChart = (anr: MobileFreezeRatesResponse['anr'] = ANR) =>
  render(<AnrRateChart anr={anr} onTimeRangeSelect={jest.fn()} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });

beforeEach(() => {
  mockAxes.length = 0;
  mockBars.length = 0;
  mockAnnotations.length = 0;
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('AnrRateChart', () => {
  it("bars the daily rate against Google Play's bad behavior threshold", () => {
    renderChart();

    expect(
      screen.getByRole('heading', { name: 'Daily user-perceived ANR rate' })
    ).toBeInTheDocument();
    expect(mockBars.map(({ data, yAccessors }) => ({ data, yAccessors }))).toEqual([
      { data: ANR.points, yAccessors: ['rate'] },
    ]);
    expect(mockAnnotations.map(({ dataValues }) => dataValues[0].dataValue)).toEqual([
      ANR_RATE_THRESHOLD,
    ]);
  });

  it('keeps the threshold in view when every day is far below it', () => {
    renderChart();

    const rateAxis = mockAxes.find(({ id }) => id === 'anrRateAxis');
    expect(rateAxis?.domain).toEqual(
      expect.objectContaining({ includeDataFromIds: [mockAnnotations[0].id] })
    );
    expect(rateAxis?.tickFormat?.(ANR_RATE_THRESHOLD)).toBe('0.47%');
  });

  it('asks for a longer range when the rate covers the whole range, not each day', () => {
    renderChart({ ...ANR, isDaily: false, points: [] });

    expect(screen.getByText(/Pick a time range of two days or more/)).toBeInTheDocument();
    expect(mockBars).toEqual([]);
  });

  it('says no day had enough Android users over a daily range without points', () => {
    renderChart({ ...ANR, points: [], rate: null });

    expect(
      screen.getByText('No day in the time range and filters has at least 10 Android users.')
    ).toBeInTheDocument();
  });
});

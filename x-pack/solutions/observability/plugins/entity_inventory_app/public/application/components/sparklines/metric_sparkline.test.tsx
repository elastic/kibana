/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render as rtlRender, screen } from '@testing-library/react';
import { LineSeries } from '@elastic/charts';
import { chartPluginMock } from '@kbn/charts-plugin/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { MetricSeriesPoint } from '@kbn/entity-inventory-plugin/common';
import { MetricSparkline } from './metric_sparkline';

// The series reaches @elastic/charts as the `data` of its LineSeries; the charts service only supplies themes.
jest.mock('@elastic/charts', () => ({
  ...jest.requireActual<typeof import('@elastic/charts')>('@elastic/charts'),
  LineSeries: jest.fn(() => null),
}));

const SERIES: MetricSeriesPoint[] = [
  { x: '2026-12-08T00:00:00.000Z', y: 0.5 },
  { x: '2026-12-08T00:01:00.000Z', y: 0.95 },
];

const render = (ui: React.ReactElement) =>
  rtlRender(
    <KibanaContextProvider services={{ charts: chartPluginMock.createStartContract() }}>
      {ui}
    </KibanaContextProvider>
  );

// jsdom draws no canvas, so the chart is observable only as its container.
const queryShown = () => ({
  chart: screen.queryByRole('graphics-document'),
  loading: screen.queryByRole('progressbar'),
  noData: screen.queryByTestId('entityInventoryMetricSparklineNoData'),
});

const drawnPoints = () => jest.mocked(LineSeries).mock.calls.map(([{ data }]) => data);

describe('MetricSparkline', () => {
  beforeEach(() => {
    jest.mocked(LineSeries).mockClear();
  });

  it('shows the chart of the series', () => {
    render(<MetricSparkline series={SERIES} isLoading={false} />);

    expect(queryShown()).toEqual({
      chart: expect.anything(),
      loading: null,
      noData: null,
    });
  });

  it('draws each point of the series at its timestamp', () => {
    render(<MetricSparkline series={SERIES} isLoading={false} />);

    expect(drawnPoints().at(-1)).toEqual([
      { x: 1796688000000, y: 0.5 },
      { x: 1796688060000, y: 0.95 },
    ]);
  });

  it('shows a loading chart while loading without a series', () => {
    render(<MetricSparkline series={undefined} isLoading={true} />);

    expect(queryShown()).toEqual({
      chart: null,
      loading: expect.anything(),
      noData: null,
    });
  });

  it('keeps the series while it is requested again', () => {
    render(<MetricSparkline series={SERIES} isLoading={true} />);

    expect(queryShown()).toEqual({
      chart: expect.anything(),
      loading: null,
      noData: null,
    });
  });

  it.each([undefined, []])('shows the no-data icon for the loaded series %p', (series) => {
    render(<MetricSparkline series={series} isLoading={false} />);

    expect(queryShown()).toEqual({
      chart: null,
      loading: null,
      noData: expect.anything(),
    });
  });
});

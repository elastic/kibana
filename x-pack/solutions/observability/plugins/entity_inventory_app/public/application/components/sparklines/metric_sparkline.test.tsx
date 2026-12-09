/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render as rtlRender, screen } from '@testing-library/react';
import { chartPluginMock } from '@kbn/charts-plugin/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { MetricSeriesPoint } from '@kbn/entity-inventory-plugin/common';
import { MetricSparkline } from './metric_sparkline';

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
const queryShown = (container: HTMLElement) => ({
  chart: screen.queryByRole('graphics-document'),
  loading: screen.queryByRole('progressbar'),
  noData: container.querySelector('[data-euiicon-type="chartLine"]'),
});

describe('MetricSparkline', () => {
  it('shows the chart of the series', () => {
    const { container } = render(<MetricSparkline series={SERIES} isLoading={false} />);

    expect(queryShown(container)).toEqual({
      chart: expect.anything(),
      loading: null,
      noData: null,
    });
  });

  it('shows a loading chart while loading without a series', () => {
    const { container } = render(<MetricSparkline series={undefined} isLoading={true} />);

    expect(queryShown(container)).toEqual({
      chart: null,
      loading: expect.anything(),
      noData: null,
    });
  });

  it('keeps the series while it is requested again', () => {
    const { container } = render(<MetricSparkline series={SERIES} isLoading={true} />);

    expect(queryShown(container)).toEqual({
      chart: expect.anything(),
      loading: null,
      noData: null,
    });
  });

  it.each([undefined, []])('shows the no-data icon for the loaded series %p', (series) => {
    const { container } = render(<MetricSparkline series={series} isLoading={false} />);

    expect(queryShown(container)).toEqual({
      chart: null,
      loading: null,
      noData: expect.anything(),
    });
  });
});

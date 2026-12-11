/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { ChartsPluginStart } from '@kbn/charts-plugin/public';
import { SparklineChart } from './sparkline_chart';

jest.mock('@elastic/charts', () => ({
  Chart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  BarSeries: ({ color }: { color: string }) => (
    <div data-test-subj="sparklineBars" data-color={color} />
  ),
  Settings: () => null,
  Tooltip: () => null,
  ScaleType: { Time: 'time', Linear: 'linear' },
  TooltipType: { None: 'none' },
}));

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useEuiTheme: () => ({
    euiTheme: {
      colors: {
        vis: {
          euiColorVis0: '#default',
          euiColorVisGrey1: '#grey',
          euiColorVis8: '#gold',
        },
      },
    },
  }),
  EuiScreenReaderOnly: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const charts = {
  theme: { useChartsBaseTheme: () => ({}) },
} as ChartsPluginStart;

describe('SparklineChart', () => {
  const barColor = () =>
    document.querySelector('[data-test-subj="sparklineBars"]')?.getAttribute('data-color');

  it('keeps the default bar color when no comparison is offered', () => {
    render(<SparklineChart charts={charts} values={[1, 2]} />);

    expect(barColor()).toBe('#default');
  });

  it('uses gray bars for other rows and gold bars for the compared row', () => {
    const { rerender } = render(
      <SparklineChart charts={charts} values={[1, 2]} comparison="unselected" />
    );

    expect(barColor()).toBe('#grey');

    rerender(<SparklineChart charts={charts} values={[1, 2]} comparison="selected" />);

    expect(barColor()).toBe('#gold');
  });
});

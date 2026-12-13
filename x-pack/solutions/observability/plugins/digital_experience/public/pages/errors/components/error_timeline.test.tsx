/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { BarSeriesProps, SettingsProps } from '@elastic/charts';
import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import type { JsErrorGroup } from '../../../../common/types/errors';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { ErrorTimeline } from './error_timeline';

const mockUiSettings = createUiSettingsMock({ 'dateFormat:tz': 'Europe/Berlin' });
jest.mock('../../../hooks/use_kibana_services', () => ({
  useKibanaServices: () => ({ uiSettings: mockUiSettings }),
}));

const mockSeries: BarSeriesProps[] = [];
const mockSettings: SettingsProps[] = [];
jest.mock('@elastic/charts', () => ({
  ...jest.requireActual('@elastic/charts'),
  Chart: ({ children }: { children: React.ReactNode }) => children,
  Axis: () => null,
  Tooltip: () => null,
  Settings: (props: SettingsProps) => {
    mockSettings.push(props);
    return null;
  },
  BarSeries: (props: BarSeriesProps) => {
    mockSeries.push(props);
    return null;
  },
}));

const range = { start: '2026-12-13T20:00:00Z', end: '2026-12-13T21:00:00Z' };
const start = Date.parse(range.start);
const interval = 15 * 60 * 1000;
const histogram = [0, 8, 5, 1];
const group: JsErrorGroup = {
  fingerprint: 'type-error',
  type: 'TypeError',
  stacktrace: null,
  message: null,
  count: 4,
  lastSeen: null,
  histogram: [0, 1, 3, 0],
};

describe('ErrorTimeline', () => {
  beforeEach(() => {
    mockSeries.length = 0;
    mockSettings.length = 0;
  });

  it('plots every bucket and reports the peak interval in the configured time zone', () => {
    render(<ErrorTimeline histogram={histogram} range={range} />, { wrapper: EuiProvider });
    expect(screen.getByText('Peak · 8 errors · 21:15:00–21:30:00')).toBeInTheDocument();
    expect(mockSettings[0].xDomain).toEqual({
      min: start,
      max: start + 3 * interval,
      minInterval: interval,
    });
    expect(mockSeries).toHaveLength(1);
    expect(mockSeries[0]).toMatchObject({
      name: 'All groups',
      timeZone: 'Europe/Berlin',
      enableHistogramMode: true,
      data: histogram.map((count, index) => ({ timestamp: start + index * interval, count })),
    });
  });

  it('stacks the highlighted group with the remainder and shows its own peak', () => {
    render(<ErrorTimeline histogram={histogram} range={range} highlightedError={group} />, {
      wrapper: EuiProvider,
    });
    expect(screen.getByText('Peak · 3 errors · 21:30:00–21:45:00')).toBeInTheDocument();
    expect(mockSeries).toMatchObject([
      { name: 'TypeError', yAccessors: ['count'], stackAccessors: ['timestamp'] },
      { name: 'Other groups', yAccessors: ['other'], stackAccessors: ['timestamp'] },
    ]);
    expect(mockSeries[0].data).toMatchObject([
      { count: 0, other: 0 },
      { count: 1, other: 7 },
      { count: 3, other: 2 },
      { count: 0, other: 1 },
    ]);
  });

  it('labels the compact chart as the history of one group', () => {
    render(<ErrorTimeline histogram={group.histogram} range={range} compact />, {
      wrapper: EuiProvider,
    });
    expect(screen.getByRole('heading', { name: 'Occurrence history' })).toBeInTheDocument();
    expect(mockSeries[0].name).toBe('Occurrences');
  });

  it('does not call an empty bucket a peak', () => {
    render(<ErrorTimeline histogram={[0, 0]} range={range} />, { wrapper: EuiProvider });
    expect(screen.queryByText(/Peak/)).not.toBeInTheDocument();
  });
});

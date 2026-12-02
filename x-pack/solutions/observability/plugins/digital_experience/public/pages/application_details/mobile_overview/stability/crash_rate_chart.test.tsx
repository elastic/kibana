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
import type { AxisProps, LineSeriesProps, TooltipProps } from '@elastic/charts';
import type { MobileCrashRatePoint } from '../../../../../common/types/mobile';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { CrashRateChart } from './crash_rate_chart';

const mockAxes: AxisProps[] = [];
const mockLines: LineSeriesProps[] = [];
const mockTooltips: TooltipProps[] = [];

jest.mock('@elastic/charts', () => {
  const actual = jest.requireActual('@elastic/charts');
  return {
    ...actual,
    Axis: (props: AxisProps) => {
      mockAxes.push(props);
      return null;
    },
    LineSeries: (props: LineSeriesProps) => {
      mockLines.push(props);
      return null;
    },
    Tooltip: (props: TooltipProps) => {
      mockTooltips.push(props);
      return null;
    },
  };
});

jest.mock('../../../../hooks/use_kibana_services');

const HOUR = 3_600_000;

const POINTS: MobileCrashRatePoint[] = [
  { timestamp: 0, sessions: 200, crashedSessions: 1, crashRate: 0.005 },
  { timestamp: HOUR, sessions: 0, crashedSessions: 0, crashRate: null },
  { timestamp: 2 * HOUR, sessions: 1000, crashedSessions: 9, crashRate: 0.009 },
];

const renderChart = (points = POINTS) =>
  render(
    <CrashRateChart
      points={points}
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
  mockAxes.length = 0;
  mockLines.length = 0;
  mockTooltips.length = 0;
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('CrashRateChart', () => {
  it('draws the crash rate on a zoomed two-decimal percent y-axis, leaving gaps on empty buckets', () => {
    renderChart();

    const [line] = mockLines;
    expect(line.name).toBe('Crash rate');
    expect(line.data).toEqual(POINTS);
    const yAxis = mockAxes.find(({ id }) => id === 'crashRateAxis');
    expect(yAxis?.tickFormat?.(0.005)).toBe('0.50%');
    expect(yAxis?.domain).toEqual({ min: 0, max: expect.closeTo(0.0099) });
  });

  it('explains the 10-session bucket floor and that ANRs and hangs are not counted as crashes', async () => {
    renderChart();

    fireEvent.mouseOver(screen.getByText('Info'));
    const tooltip = await screen.findByText(
      /ANRs, hangs, handled exceptions and fatal JavaScript errors are not counted as crashes\./
    );
    expect(tooltip).toHaveTextContent(
      'Share of distinct sessions (session.id) with a native crash reported by EDOT Android or EDOT iOS in each time bucket.'
    );
    expect(tooltip).toHaveTextContent('Time buckets with fewer than 10 sessions are left out.');
  });

  it('explains why no line is drawn when every bucket is below 10 sessions', () => {
    renderChart([{ timestamp: 0, sessions: 5, crashedSessions: 1, crashRate: null }]);

    expect(
      screen.getByText(
        'No time bucket has enough sessions to show a crash rate over time: it takes 10 sessions in a time bucket.'
      )
    ).toBeInTheDocument();
  });

  it('shows the crashed and total sessions of the bucket in the hover tooltip footer', () => {
    renderChart();

    const Footer = mockTooltips.at(-1)?.footer as React.ComponentType<{
      items: Array<{ datum: MobileCrashRatePoint }>;
      header: null;
    }>;
    render(<Footer items={[{ datum: POINTS[0] }]} header={null} />, {
      wrapper: I18nProvider,
    });
    expect(screen.getByTestId('digitalExperienceMobileCrashRateSessions')).toHaveTextContent(
      '1 of 200 sessions crashed'
    );
  });
});

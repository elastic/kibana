/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { AxisProps, BarSeriesProps } from '@elastic/charts';
import type { FreezeKind } from '../../../../../common/mobile/fields';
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

const CHART_TEST_SUBJECTS: Readonly<Record<FreezeKind, string>> = {
  anr: 'digitalExperienceMobileAnrsChart',
  hang: 'digitalExperienceMobileHangsChart',
};

const totalOf = (kind: FreezeKind, points: MobileFreezesResponse['points']) =>
  points.reduce((sum, point) => sum + point[kind], 0);

const discoverHrefOf = (kind: FreezeKind) => `/app/discover#/?kind=${kind}`;

const renderChart = (
  kind: FreezeKind,
  points = POINTS,
  { canOpenDiscover = true }: { canOpenDiscover?: boolean } = {}
) =>
  render(
    <FreezesChart
      kind={kind}
      points={points}
      total={totalOf(kind, points)}
      histogram={{ interval: { value: 3600, unit: 's' }, start: 0, end: 3 * HOUR }}
      discoverHref={canOpenDiscover ? discoverHrefOf(kind) : undefined}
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
  it.each([
    ['anr', 'ANRs over time', 'ANRs (Android)'],
    ['hang', 'Hangs over time', 'Hangs (iOS)'],
  ] as const)('draws the %s bars alone, unstacked, over every bucket', (kind, title, name) => {
    renderChart(kind);

    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(mockBars).toHaveLength(1);
    const [bar] = mockBars;
    expect(bar).toMatchObject({ name, yAccessors: [kind], data: POINTS });
    expect(bar.stackAccessors).toBeUndefined();
  });

  it('gives each kind the same accessors on every render, so the chart is not redrawn', () => {
    const { rerender } = renderChart('anr');
    rerender(
      <FreezesChart
        kind="anr"
        points={POINTS}
        total={totalOf('anr', POINTS)}
        histogram={{ interval: { value: 3600, unit: 's' }, start: 0, end: 3 * HOUR }}
        discoverHref={discoverHrefOf('anr')}
        onTimeRangeSelect={jest.fn()}
      />
    );

    expect(mockBars).toHaveLength(2);
    expect(mockBars[1].yAccessors).toBe(mockBars[0].yAccessors);
  });

  it('colours the ANRs and the hangs differently', () => {
    renderChart('anr');
    renderChart('hang');

    const [anr, hang] = mockBars;
    expect(anr.color).toBeTruthy();
    expect(anr.color).not.toBe(hang.color);
  });

  it('ticks the count axis on whole freezes only, as a sparse range would show 0.5', () => {
    renderChart('anr');

    expect(mockAxes.find(({ id }) => id === 'anrAxis')).toMatchObject({
      maximumFractionDigits: 0,
    });
  });

  it.each([
    ['anr', '4 ANRs'],
    ['hang', '1 hang'],
  ] as const)('heads the %s chart with its total in the range, %s', (kind, total) => {
    renderChart(kind);

    expect(screen.getByTestId('digitalExperienceMobileFreezesTotal')).toHaveTextContent(total);
  });

  it.each([
    ['anr', 'digitalExperienceMobileAnrsOpenInDiscover', 'ANRs over time'],
    ['hang', 'digitalExperienceMobileHangsOpenInDiscover', 'Hangs over time'],
  ] as const)('links the %s panel to its freezes in Discover', (kind, testSubj, title) => {
    renderChart(kind);

    const link = within(screen.getByTestId(CHART_TEST_SUBJECTS[kind])).getByTestId(testSubj);
    expect(link).toHaveAttribute('href', discoverHrefOf(kind));
    expect(link).toHaveAccessibleName(`Open in Discover: ${title}`);
  });

  it('has no Discover link without access to Discover', () => {
    renderChart('anr', POINTS, { canOpenDiscover: false });

    expect(screen.getByTestId('digitalExperienceMobileFreezesTotal')).toBeInTheDocument();

    expect(screen.queryByTestId('digitalExperienceMobileAnrsOpenInDiscover')).toBeNull();
  });

  it('has no Discover link without freezes of its kind to open', () => {
    renderChart('hang', [{ timestamp: 0, anr: 3, hang: 0 }]);

    expect(screen.queryByTestId('digitalExperienceMobileHangsOpenInDiscover')).toBeNull();
  });

  it('says there were none when its kind has no freezes, e.g. hangs on an Android-only app', () => {
    renderChart('hang', [
      { timestamp: 0, anr: 3, hang: 0 },
      { timestamp: HOUR, anr: 1, hang: 0 },
    ]);

    expect(screen.getByText('No hangs in the time range and filters.')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileFreezesTotal')).toBeNull();
    expect(mockBars).toEqual([]);
  });

  it('says there were none in its bordered panel when the range has no freezes at all', () => {
    renderChart('anr', []);

    const panel = within(screen.getByTestId('digitalExperienceMobileAnrsChart'));
    expect(panel.getByRole('heading', { name: 'ANRs over time' })).toBeInTheDocument();
    expect(panel.getByText('No ANRs in the time range and filters.')).toBeInTheDocument();
  });
});

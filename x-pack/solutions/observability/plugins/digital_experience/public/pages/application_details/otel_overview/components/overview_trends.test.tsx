/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { BrushEndListener, RectAnnotationProps, SettingsProps } from '@elastic/charts';
import type { OverviewPercentile } from '../../../../../common/overview_filters';
import type { OverviewTrendPoint } from '../../../../../common/types/overview';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import type { OverviewDiscoverHrefs } from '../hooks/use_overview_discover_hrefs';
import { OverviewTrends } from './overview_trends';

const mockBrushEndListeners: BrushEndListener[] = [];
const mockShadedZones: RectAnnotationProps['dataValues'][] = [];
const mockXDomains: SettingsProps['xDomain'][] = [];

// jsdom draws no canvas to drag over, so the test calls the listener each chart registers, and
// reads the zones `Endzones` hands to the annotation and the domain each chart is drawn over.
jest.mock('@elastic/charts', () => {
  const actual = jest.requireActual('@elastic/charts');
  const { createElement } = jest.requireActual('react');
  return {
    ...actual,
    RectAnnotation: (props: RectAnnotationProps) => {
      mockShadedZones.push(props.dataValues);
      return null;
    },
    Settings: (props: SettingsProps) => {
      if (props.onBrushEnd) {
        mockBrushEndListeners.push(props.onBrushEnd);
      }
      mockXDomains.push(props.xDomain);
      return createElement(actual.Settings, props);
    },
  };
});

jest.mock('../../../../hooks/use_kibana_services');

const POINTS: OverviewTrendPoint[] = [
  { timestamp: 1_000, pageLoads: 2, loadTimePercentileMs: 1500.5, experienceScore: 0.8 },
  { timestamp: 2_000, pageLoads: 0, loadTimePercentileMs: null, experienceScore: null },
];

// The buckets of `POINTS` are one second wide, so this range matches their edges.
const MATCHING_RANGE = { start: 1_000, end: 3_000 };

const renderTrends = (
  points: OverviewTrendPoint[] = POINTS,
  isLoading = false,
  onTimeRangeSelect = jest.fn(),
  percentile: OverviewPercentile = 75,
  onPercentileChange = jest.fn(),
  range = MATCHING_RANGE,
  discoverHrefs: OverviewDiscoverHrefs = {}
) =>
  render(
    <OverviewTrends
      points={points}
      histogram={{ interval: { value: 1, unit: 's' }, ...range }}
      pageLoads={points.reduce((sum, { pageLoads }) => sum + pageLoads, 0)}
      loadTimePercentileMs={1500.5}
      apdexThresholdMs={3000}
      percentile={percentile}
      onPercentileChange={onPercentileChange}
      discoverHrefs={discoverHrefs}
      isLoading={isLoading}
      onTimeRangeSelect={onTimeRangeSelect}
    />,
    { wrapper: EuiProvider }
  );

const pageLoadsChart = () => screen.getByTestId('digitalExperienceOverviewPageLoadsTrend');
const loadTimeChart = () => screen.getByTestId('digitalExperienceOverviewLoadTimeTrend');
const sessionApdexChart = () => screen.getByTestId('digitalExperienceOverviewExperienceScoreTrend');

const NO_DATA_MESSAGE = 'No page loads in the selected time range';
const NO_LOAD_TIMES_MESSAGE = 'No page load reported a load time in the selected time range';

// The chart renders as an accessible graphics document, whose canvas jsdom does not draw.
const hasChart = (panel: HTMLElement) => within(panel).queryByRole('graphics-document') !== null;

beforeEach(() => {
  mockBrushEndListeners.length = 0;
  mockShadedZones.length = 0;
  window.localStorage.clear();
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('OverviewTrends', () => {
  it('opens the page loads and the load time in Discover, where there are links', () => {
    renderTrends(undefined, false, undefined, 75, undefined, undefined, {
      pageLoads: '/discover/page-loads',
      loadTime: '/discover/load-time',
    });

    expect(
      within(pageLoadsChart()).getByTestId('digitalExperienceOverviewPageLoadsTrendDiscover')
    ).toHaveAttribute('href', '/discover/page-loads');
    expect(
      within(loadTimeChart()).getByTestId('digitalExperienceOverviewLoadTimeTrendDiscover')
    ).toHaveAttribute('href', '/discover/load-time');
  });

  it('has a hint on how each metric is calculated', () => {
    renderTrends();

    expect(screen.getByTestId('digitalExperienceOverviewPageLoadsTrendHint')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceOverviewLoadTimeTrendHint')).toBeInTheDocument();
  });

  it('draws the page loads and the load time on the buckets of the response', () => {
    renderTrends();

    expect(hasChart(pageLoadsChart())).toBe(true);
    expect(hasChart(loadTimeChart())).toBe(true);
  });

  it('shows the page loads and the load time of the whole range above their charts', () => {
    renderTrends();

    expect(pageLoadsChart()).toHaveTextContent('Page loadsInfo2');
    expect(loadTimeChart()).toHaveTextContent('Load time (p75)Info1.50 s');
  });

  it('names the percentile in the load time, and offers the others', () => {
    const onPercentileChange = jest.fn();
    renderTrends(POINTS, false, jest.fn(), 95, onPercentileChange);

    expect(loadTimeChart()).toHaveTextContent('Load time (p95)Info1.50 s');
    const select = screen.getByTestId('digitalExperienceOverviewPercentile');
    expect(select).toHaveValue('95');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['p50', 'p75', 'p90', 'p95', 'p99']);

    fireEvent.change(select, { target: { value: '50' } });

    expect(onPercentileChange).toHaveBeenCalledWith(50);
  });

  it('says when there are no page loads in the time range', () => {
    renderTrends([
      { timestamp: 1_000, pageLoads: 0, loadTimePercentileMs: null, experienceScore: null },
    ]);

    expect(within(pageLoadsChart()).getByText(NO_DATA_MESSAGE)).toBeInTheDocument();
    expect(within(loadTimeChart()).getByText(NO_DATA_MESSAGE)).toBeInTheDocument();
  });

  it('draws the page loads even when nothing was timed, and says no load time was reported', () => {
    renderTrends([
      { timestamp: 1_000, pageLoads: 3, loadTimePercentileMs: null, experienceScore: null },
    ]);

    expect(hasChart(pageLoadsChart())).toBe(true);
    expect(within(loadTimeChart()).getByText(NO_LOAD_TIMES_MESSAGE)).toBeInTheDocument();
    expect(within(loadTimeChart()).queryByText(NO_DATA_MESSAGE)).not.toBeInTheDocument();
  });

  it('selects the range dragged over a chart', () => {
    const onTimeRangeSelect = jest.fn();
    renderTrends(POINTS, false, onTimeRangeSelect);

    mockBrushEndListeners[0]({ x: [1_000, 2_000] });

    expect(onTimeRangeSelect).toHaveBeenCalledWith({
      rangeFrom: '1970-01-01T00:00:01.000Z',
      rangeTo: '1970-01-01T00:00:02.000Z',
    });
  });

  it('draws areas by default and keeps the chart type the user picks', () => {
    const { unmount } = renderTrends();
    expect(screen.getByRole('button', { name: 'Area' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Bar' }));
    expect(screen.getByRole('button', { name: 'Bar' })).toHaveAttribute('aria-pressed', 'true');
    unmount();

    renderTrends();
    expect(screen.getByRole('button', { name: 'Bar' })).toHaveAttribute('aria-pressed', 'true');
  });

  // As in Lens, both shade from the range's edges; the areas' domain reaches the last bucket's end,
  // as their last point is at its start.
  it.each([
    [
      'area',
      { min: 1_000, max: 3_000, minInterval: 1_000 },
      [{ coordinates: { x1: 1_500 } }, { coordinates: { x0: 2_500 } }],
    ],
    [
      'bar',
      { min: 1_000, max: 2_000, minInterval: 1_000 },
      [{ coordinates: { x1: 1_500 } }, { coordinates: { x0: 2_500 } }],
    ],
  ])(
    'marks the partial first and last buckets of both %s charts as Lens does',
    (chartType, xDomain, zones) => {
      window.localStorage.setItem(
        'xpack.digitalExperience.overview.trendChartType',
        JSON.stringify(chartType)
      );
      renderTrends(POINTS, false, jest.fn(), 75, jest.fn(), { start: 1_500, end: 2_500 });

      expect(mockShadedZones.slice(-2)).toEqual([zones, zones]);
      expect(mockXDomains.slice(-2)).toEqual([
        expect.objectContaining(xDomain),
        expect.objectContaining(xDomain),
      ]);
    }
  );

  it('shades nothing on bars when the range matches the bucket edges', () => {
    window.localStorage.setItem(
      'xpack.digitalExperience.overview.trendChartType',
      JSON.stringify('bar')
    );
    renderTrends();

    expect(mockShadedZones.slice(-2)).toEqual([[], []]);
  });

  it('shows the loading state of both charts, not their values or empty message', () => {
    renderTrends([], true);

    expect(screen.queryByText(NO_DATA_MESSAGE)).not.toBeInTheDocument();
    expect(screen.queryByText('1.50 s')).not.toBeInTheDocument();
    expect(screen.getAllByRole('progressbar')).toHaveLength(3);
  });

  it('draws the Session Apdex on its own row, with the target in its label', () => {
    renderTrends();

    expect(sessionApdexChart()).toHaveTextContent('Session Apdex (T = 3 s)');
    expect(hasChart(sessionApdexChart())).toBe(true);
    expect(
      screen.getByTestId('digitalExperienceOverviewExperienceScoreTrendHint')
    ).toBeInTheDocument();
  });

  it('says why the chart is empty when no bucket has a Session Apdex', () => {
    renderTrends([
      { timestamp: 1_000, pageLoads: 3, loadTimePercentileMs: 900, experienceScore: null },
    ]);

    expect(hasChart(sessionApdexChart())).toBe(false);
    expect(within(sessionApdexChart()).getByText(/^No Session Apdex to chart/)).toBeInTheDocument();
  });
});

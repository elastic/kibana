/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { OverviewFilters } from '../../../../../common/overview_filters';
import type { Breakdowns } from '../../../../../common/types/usage';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { SegmentsPanel } from './segments_panel';

jest.mock('../../../../hooks/use_kibana_services');

const NO_SIGNALS = { lcpP75Ms: null, inpP75Ms: null, jsErrors: null };

const BREAKDOWNS: Breakdowns = {
  pageLoads: 40,
  regions: [],
  cities: [],
  browsers: [
    { name: 'Chrome', pageLoads: 30, lcpP75Ms: 2100, inpP75Ms: 150, jsErrors: 3 },
    { name: 'Safari', pageLoads: 10, lcpP75Ms: 4800, inpP75Ms: 620, jsErrors: 5 },
    // Outside the segments with the most vitals and errors: nothing is known about it.
    { name: 'Firefox', pageLoads: 2, ...NO_SIGNALS },
  ],
  operatingSystems: [{ name: 'macOS', pageLoads: 40, lcpP75Ms: 2500, inpP75Ms: 200, jsErrors: 8 }],
  devices: [{ name: 'Mobile', pageLoads: 40, ...NO_SIGNALS }],
  countries: [
    { name: 'DE', pageLoads: 30, lcpP75Ms: 2300, inpP75Ms: 180, jsErrors: 0 },
    { name: 'FR', pageLoads: 10, lcpP75Ms: 3100, inpP75Ms: 240, jsErrors: 1 },
  ],
};

const EMPTY: Breakdowns = {
  pageLoads: 0,
  regions: [],
  cities: [],
  browsers: [],
  operatingSystems: [],
  devices: [],
  countries: [],
};

const onSelectFilter = jest.fn();

const renderPanel = (breakdowns = BREAKDOWNS, isLoading = false, filters: OverviewFilters = {}) => {
  return render(
    <SegmentsPanel
      breakdowns={breakdowns}
      isLoading={isLoading}
      filters={filters}
      onSelectFilter={onSelectFilter}
    />,
    { wrapper: EuiProvider }
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('SegmentsPanel', () => {
  it('lists the browsers by default, with their page loads, vitals and JS errors per page load', () => {
    renderPanel();

    const row = (name: string) => within(screen.getByRole('row', { name: new RegExp(`^${name}`) }));
    const chrome = row('Chrome');
    expect(chrome.getByText('30')).toBeInTheDocument();
    expect(chrome.getByTestId('digitalExperienceSegmentVital-lcp')).toHaveTextContent('2.10 s');
    expect(chrome.getByTestId('digitalExperienceSegmentVital-inp')).toHaveTextContent('150 ms');
    // 3 errors in 30 page loads, a ratio: it says so, and its hover names the counts.
    expect(chrome.getByText('0.10')).toBeInTheDocument();
    expect(chrome.getByText('/ load')).toBeInTheDocument();
    expect(chrome.getByTitle('3 JS errors in 30 page loads')).toBeInTheDocument();
  });

  it('formats the counts of the hover, and says one for one', () => {
    renderPanel({
      ...BREAKDOWNS,
      browsers: [
        { name: 'Edge', pageLoads: 9467, lcpP75Ms: 2100, inpP75Ms: 150, jsErrors: 2272 },
        { name: 'Opera', pageLoads: 1, lcpP75Ms: 2100, inpP75Ms: 150, jsErrors: 1 },
      ],
    });

    expect(screen.getByTitle('2,272 JS errors in 9,467 page loads')).toBeInTheDocument();
    expect(screen.getByTitle('1 JS error in 1 page load')).toBeInTheDocument();
  });

  it('rates the vitals of a segment, so the slow one stands out', () => {
    renderPanel();

    const [safariLcp] = within(screen.getByRole('row', { name: /^Safari/ })).getAllByTestId(
      'digitalExperienceSegmentVital-lcp'
    );
    expect(safariLcp).toHaveAttribute('data-rating', 'poor');
  });

  it('shows no value for a segment without vitals or errors', () => {
    renderPanel();

    const firefox = within(screen.getByRole('row', { name: /^Firefox/ }));
    expect(firefox.queryByTestId('digitalExperienceSegmentVital-lcp')).not.toBeInTheDocument();
    expect(firefox.queryByTestId('digitalExperienceSegmentVital-inp')).not.toBeInTheDocument();
  });

  it('lists the segment picked, countries by name, and keeps it for the next visit', () => {
    const { unmount } = renderPanel();

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewSegments-country'));
    expect(screen.getByText('Germany')).toBeInTheDocument();
    expect(screen.queryByText('Chrome')).not.toBeInTheDocument();
    unmount();

    renderPanel();
    expect(screen.getByText('Germany')).toBeInTheDocument();
  });

  it('filters by the segment of a row when it is clicked', () => {
    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Filter by Safari' }));
    fireEvent.click(screen.getByTestId('digitalExperienceOverviewSegments-country'));
    fireEvent.click(screen.getByRole('button', { name: 'Filter by France' }));

    expect(onSelectFilter.mock.calls).toEqual([
      ['browser', 'Safari'],
      ['country', 'FR'],
    ]);
  });

  it('shows the rows the Overview is filtered by as pressed', () => {
    renderPanel(BREAKDOWNS, false, { browser: [{ value: 'Chrome', exclude: false }] });

    expect(screen.getByRole('button', { name: 'Stop filtering by Chrome' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Filter by Safari' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('leaves the JS error rate out while the URL text filter narrows only the page loads', () => {
    renderPanel(BREAKDOWNS, false, { pageContains: [{ value: '/checkout', exclude: false }] });

    const chrome = within(screen.getByRole('row', { name: /^Chrome/ }));
    // The vitals carry no URL either, so they are those of every page as before.
    expect(chrome.getByTestId('digitalExperienceSegmentVital-lcp')).toBeInTheDocument();
    expect(chrome.queryByText('0.10')).not.toBeInTheDocument();
  });

  it('says there is nothing to show without segments', () => {
    renderPanel(EMPTY);

    expect(screen.getByTestId('digitalExperienceOverviewSegmentsEmpty')).toBeInTheDocument();
  });

  it('shows a skeleton while loading', () => {
    renderPanel(EMPTY, true);

    expect(screen.getByTestId('digitalExperienceOverviewSegmentsLoading')).toBeInTheDocument();
  });

  it('offers Region and City segments only when GeoIP data provides them', () => {
    const { rerender } = renderPanel(BREAKDOWNS);
    expect(
      screen.queryByTestId('digitalExperienceOverviewSegments-region')
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceOverviewSegments-city')).not.toBeInTheDocument();

    rerender(
      <SegmentsPanel
        breakdowns={{
          ...BREAKDOWNS,
          regions: [{ name: 'Bavaria', pageLoads: 20, lcpP75Ms: 2200, inpP75Ms: 160, jsErrors: 2 }],
          cities: [{ name: 'Munich', pageLoads: 15, lcpP75Ms: 2000, inpP75Ms: 150, jsErrors: 1 }],
        }}
        isLoading={false}
        filters={{}}
        onSelectFilter={onSelectFilter}
      />
    );

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewSegments-region'));
    const bavaria = within(screen.getByRole('row', { name: /^Bavaria/ }));
    expect(bavaria.getByTestId('digitalExperienceSegmentVital-lcp')).toHaveTextContent('2.20 s');
    expect(bavaria.queryByRole('button')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewSegments-city'));
    const munich = within(screen.getByRole('row', { name: /^Munich/ }));
    expect(munich.getByTestId('digitalExperienceSegmentVital-lcp')).toHaveTextContent('2.00 s');
  });
});

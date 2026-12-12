/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { MobileFilters } from '../../../../common/mobile/mobile_filters';
import type { MobileFilterOptions } from '../../../../common/types/mobile';
import { MultiFacetFilter } from '../../../components/multi_facet_filter';
import { useEnvironment } from '../../../hooks/use_environment';
import { useFormatters } from '../../../hooks/use_formatters';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';
import { OverviewSearchBar } from '../otel_overview/components/overview_search_bar';
import { MOBILE_KUERY_SOURCES, MobileToolbar, useMobileFilterState } from './mobile_toolbar';
import { useMobileKuery } from './use_mobile_kuery';

jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_formatters');
jest.mock('../../../hooks/use_mobile_filters');
jest.mock('./use_mobile_kuery', () => ({
  ...jest.requireActual('./use_mobile_kuery'),
  useMobileKuery: jest.fn(),
}));
jest.mock('../../../hooks/use_update_url_query');
jest.mock('../otel_overview/components/overview_search_bar', () => ({
  OverviewSearchBar: jest.fn(() => null),
}));
jest.mock('../../../components/multi_facet_filter', () => ({
  MultiFacetFilter: jest.fn(() => null),
  NO_COUNTRY_VALUES: 'No countries',
}));
jest.mock('../../../components/application_tab_toolbar', () => ({
  ApplicationTabToolbar: ({
    searchBar,
    filters,
    clearFilters,
  }: {
    searchBar: ReactNode;
    filters: ReactNode;
    clearFilters: ReactNode;
  }) => (
    <>
      {searchBar}
      {filters}
      {clearFilters}
    </>
  ),
}));

const OPTIONS: MobileFilterOptions = {
  release: [{ key: '8.5.0', count: 40 }],
  os: [{ key: 'iOS', count: 40 }],
  osVersion: [{ key: 'iOS 18', count: 30 }],
  device: [{ key: 'iPhone15,2', count: 25 }],
  network: [{ key: 'wifi', count: 20 }],
  country: [{ key: 'ES', count: 10 }],
};

const setFilter = jest.fn();
const setKuery = jest.fn();
const clearFilters = jest.fn();
const updateUrlQuery = jest.fn();

const filterProps = (testSubj: string) =>
  jest
    .mocked(MultiFacetFilter)
    .mock.calls.map(([props]) => props)
    .filter((props) => props['data-test-subj'] === testSubj)
    .at(-1);

const releaseFilterProps = () => filterProps('digitalExperienceMobileReleaseFilter');

const mockFilters = (filters: MobileFilters, environment?: string, kuery?: string) => {
  jest.mocked(useEnvironment).mockReturnValue({ environment } as ReturnType<typeof useEnvironment>);
  jest.mocked(useMobileKuery).mockReturnValue({ kuery, setKuery });
  jest.mocked(useMobileFilters).mockReturnValue({
    filters,
    param: undefined,
    setFilter,
    setFilters: jest.fn(),
    clearFilters,
    hasActiveFilters: Object.keys(filters).length > 0,
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useFormatters).mockReturnValue({} as ReturnType<typeof useFormatters>);
  jest.mocked(useUpdateUrlQuery).mockReturnValue(updateUrlQuery);
  mockFilters({});
});

const renderToolbar = ({
  filterOptions = OPTIONS,
  isLoading = false,
}: { filterOptions?: MobileFilterOptions; isLoading?: boolean } = {}) =>
  render(
    <MobileToolbar
      tab="overview"
      filterOptions={filterOptions}
      environments={['production']}
      isLoading={isLoading}
      onRefresh={jest.fn()}
    />
  );

describe('MobileToolbar', () => {
  it("gives the KQL bar the tab's summaries and query", () => {
    const { rerender } = renderToolbar();
    expect(jest.mocked(OverviewSearchBar).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        source: MOBILE_KUERY_SOURCES.overview,
        kueryState: { kuery: undefined, setKuery },
      })
    );
    expect(useMobileKuery).toHaveBeenLastCalledWith('overview');

    rerender(
      <MobileToolbar
        tab="crashes"
        filterOptions={OPTIONS}
        environments={['production']}
        isLoading={false}
        onRefresh={jest.fn()}
      />
    );
    expect(jest.mocked(OverviewSearchBar).mock.calls.at(-1)?.[0].source).toBe(
      MOBILE_KUERY_SOURCES.crashes
    );
    expect(useMobileKuery).toHaveBeenLastCalledWith('crashes');
  });

  it('lists the options in a filter each: release, OS, OS version, device, network and country', () => {
    renderToolbar();

    expect(releaseFilterProps()).toEqual(
      expect.objectContaining({ buckets: OPTIONS.release, isLoading: false })
    );
    expect(filterProps('digitalExperienceMobileOsFilter')?.buckets).toBe(OPTIONS.os);
    expect(filterProps('digitalExperienceMobileOsVersionFilter')?.buckets).toBe(OPTIONS.osVersion);
    expect(filterProps('digitalExperienceMobileDeviceFilter')?.buckets).toBe(OPTIONS.device);
    expect(filterProps('digitalExperienceMobileNetworkFilter')?.buckets).toBe(OPTIONS.network);
    expect(filterProps('digitalExperienceMobileCountryFilter')?.buckets).toBe(OPTIONS.country);
  });

  it('notes how the network filter counts a session, and only that one', () => {
    renderToolbar();

    expect(filterProps('digitalExperienceMobileNetworkFilter')?.note).toContain('last one');
    expect(releaseFilterProps()?.note).toBeUndefined();
  });

  it("selects the URL's values, and sets a filter's values when they change", () => {
    const release = [{ value: '8.5.0', exclude: false }];
    mockFilters({ release });
    renderToolbar();

    expect(releaseFilterProps()?.values).toBe(release);
    expect(filterProps('digitalExperienceMobileOsFilter')?.values).toEqual([]);

    const excluded = [{ value: 'cell', exclude: true }];
    filterProps('digitalExperienceMobileNetworkFilter')?.onChange(excluded);
    expect(setFilter).toHaveBeenCalledWith('network', excluded);
    const device = [{ value: 'Pixel 8', exclude: false }];
    filterProps('digitalExperienceMobileDeviceFilter')?.onChange(device);
    expect(setFilter).toHaveBeenCalledWith('device', device);
  });

  it('loads every filter until the options load, and none once they fail', () => {
    const { rerender } = render(
      <MobileToolbar
        tab="overview"
        filterOptions={undefined}
        environments={undefined}
        isLoading
        onRefresh={jest.fn()}
      />
    );
    expect(releaseFilterProps()).toEqual(expect.objectContaining({ buckets: [], isLoading: true }));
    // The country shows while it isn't known whether any session has one
    expect(filterProps('digitalExperienceMobileCountryFilter')).toBeDefined();

    rerender(
      <MobileToolbar
        tab="overview"
        filterOptions={undefined}
        environments={undefined}
        isLoading={false}
        onRefresh={jest.fn()}
      />
    );
    expect(releaseFilterProps()).toEqual(
      expect.objectContaining({ buckets: [], isLoading: false })
    );
  });

  it('shows the country without a session that has one, saying it needs GeoIP', () => {
    renderToolbar({ filterOptions: { ...OPTIONS, country: [] } });

    expect(filterProps('digitalExperienceMobileCountryFilter')).toEqual(
      expect.objectContaining({ buckets: [], emptyMessage: 'No countries' })
    );
    expect(releaseFilterProps()?.emptyMessage).toBeUndefined();
  });

  it('keeps Clear filters in the row, disabled without a filter', () => {
    renderToolbar();

    expect(screen.getByTestId('digitalExperienceMobileToolbarClearFilters')).toBeDisabled();
  });

  it('clears the filters and keeps the environment', () => {
    mockFilters({ os: [{ value: 'iOS', exclude: false }] }, 'production');
    renderToolbar();

    fireEvent.click(screen.getByTestId('digitalExperienceMobileToolbarClearFilters'));

    expect(clearFilters).toHaveBeenCalledTimes(1);
    expect(updateUrlQuery).not.toHaveBeenCalled();
  });
});

describe('useMobileFilterState', () => {
  const renderState = (tab: 'overview' | 'crashes' = 'overview') =>
    renderHook(() => useMobileFilterState(tab), {
      wrapper: ({ children }) => <I18nProvider>{children}</I18nProvider>,
    }).result.current;

  it('is not filtered without an environment or a filter, and has no button', () => {
    expect(renderState()).toEqual({ isFiltered: false, clearFiltersButton: undefined });
  });

  it.each([
    ['an environment', {}, 'production', undefined],
    ['a filter', { network: [{ value: 'cell', exclude: true }] }, undefined, undefined],
    ['a KQL query', {}, undefined, 'device.model : "Pixel 8"'],
  ])(
    'is filtered by %s, with a button that clears everything',
    (_, filters, environment, kuery) => {
      mockFilters(filters, environment, kuery);
      const { isFiltered, clearFiltersButton } = renderState();

      expect(isFiltered).toBe(true);
      render(<I18nProvider>{clearFiltersButton}</I18nProvider>);
      fireEvent.click(screen.getByTestId('digitalExperienceMobileClearFilters'));
      expect(updateUrlQuery).toHaveBeenCalledWith({
        environment: undefined,
        mobileFilters: undefined,
        kuery: undefined,
      });
    }
  );

  it("clears the Crashes tab's own query, and reads it", () => {
    mockFilters({}, undefined, 'kind : "crash"');
    const { clearFiltersButton } = renderState('crashes');

    expect(useMobileKuery).toHaveBeenLastCalledWith('crashes');
    render(<I18nProvider>{clearFiltersButton}</I18nProvider>);
    fireEvent.click(screen.getByTestId('digitalExperienceMobileClearFilters'));
    expect(updateUrlQuery).toHaveBeenCalledWith({
      environment: undefined,
      mobileFilters: undefined,
      crashesKuery: undefined,
    });
  });
});

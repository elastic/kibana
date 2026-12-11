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
import { FilterPills } from '../../../components/filter_pills';
import { MultiFacetFilter } from '../../../components/multi_facet_filter';
import { useEnvironment } from '../../../hooks/use_environment';
import { useFormatters } from '../../../hooks/use_formatters';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';
import { MobileToolbar, useMobileFilterState } from './mobile_toolbar';

jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_formatters');
jest.mock('../../../hooks/use_mobile_filters');
jest.mock('../../../hooks/use_update_url_query');
jest.mock('../../../components/multi_facet_filter', () => ({
  MultiFacetFilter: jest.fn(() => null),
}));
jest.mock('../../../components/filter_pills', () => ({ FilterPills: jest.fn(() => null) }));
jest.mock('../../../components/application_tab_toolbar', () => ({
  ApplicationTabToolbar: ({ filters }: { filters: ReactNode }) => <>{filters}</>,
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
const updateUrlQuery = jest.fn();

const filterProps = (testSubj: string) =>
  jest
    .mocked(MultiFacetFilter)
    .mock.calls.map(([props]) => props)
    .filter((props) => props['data-test-subj'] === testSubj)
    .at(-1);

const releaseFilterProps = () => filterProps('digitalExperienceMobileReleaseFilter');

const mockFilters = (filters: MobileFilters, environment?: string) => {
  jest.mocked(useEnvironment).mockReturnValue({ environment } as ReturnType<typeof useEnvironment>);
  jest.mocked(useMobileFilters).mockReturnValue({
    filters,
    param: undefined,
    setFilter,
    setFilters: jest.fn(),
    clearFilters: jest.fn(),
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
      filterOptions={filterOptions}
      environments={['production']}
      isLoading={isLoading}
      onRefresh={jest.fn()}
    />
  );

describe('MobileToolbar', () => {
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

  it('hides the country without a session that has one, unless it filters by one', () => {
    renderToolbar({ filterOptions: { ...OPTIONS, country: [] } });
    expect(filterProps('digitalExperienceMobileCountryFilter')).toBeUndefined();

    mockFilters({ country: [{ value: 'ES', exclude: true }] });
    renderToolbar({ filterOptions: { ...OPTIONS, country: [] } });
    expect(filterProps('digitalExperienceMobileCountryFilter')?.values).toEqual([
      { value: 'ES', exclude: true },
    ]);
  });

  it('shows no pills without a filter', () => {
    renderToolbar();

    expect(FilterPills).not.toHaveBeenCalled();
  });

  it('shows the selected values as pills, whose Clear drops the filters and the environment', () => {
    const filters = { os: [{ value: 'iOS', exclude: false }] };
    mockFilters(filters, 'production');
    renderToolbar();

    const [[props]] = jest.mocked(FilterPills).mock.calls;
    expect(props).toEqual(
      expect.objectContaining({
        filters,
        setFilter,
        testSubjPrefix: 'digitalExperienceMobileToolbar',
      })
    );
    props.onClear();
    // One history entry, so Back restores them all.
    expect(updateUrlQuery).toHaveBeenCalledTimes(1);
    expect(updateUrlQuery).toHaveBeenCalledWith({
      environment: undefined,
      mobileFilters: undefined,
    });
  });
});

describe('useMobileFilterState', () => {
  const renderState = () =>
    renderHook(() => useMobileFilterState(), {
      wrapper: ({ children }) => <I18nProvider>{children}</I18nProvider>,
    }).result.current;

  it('is not filtered without an environment or a filter, and has no button', () => {
    expect(renderState()).toEqual({ isFiltered: false, clearFiltersButton: undefined });
  });

  it.each([
    ['an environment', {}, 'production'],
    ['a filter', { network: [{ value: 'cell', exclude: true }] }, undefined],
  ])('is filtered by %s, with a button that clears everything', (_, filters, environment) => {
    mockFilters(filters, environment);
    const { isFiltered, clearFiltersButton } = renderState();

    expect(isFiltered).toBe(true);
    render(<I18nProvider>{clearFiltersButton}</I18nProvider>);
    fireEvent.click(screen.getByTestId('digitalExperienceMobileClearFilters'));
    expect(updateUrlQuery).toHaveBeenCalledWith({
      environment: undefined,
      mobileFilters: undefined,
    });
  });
});

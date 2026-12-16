/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import {
  MOBILE_FILTER_MAX_LENGTHS,
  type MobileFilters,
} from '../../../../common/mobile/mobile_filters';
import type { MobileFilterOptions } from '../../../../common/types/mobile';
import { MultiFacetFilter } from '../../../components/multi_facet_filter';
import { useEnvironment } from '../../../hooks/use_environment';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';
import { OverviewSearchBar } from '../otel_overview/components/overview_search_bar';
import { LOCAL_INDICES } from '../../../../common/indices';
import {
  MOBILE_KUERY_SOURCES,
  MobileToolbar,
  useMobileFilterState,
  type MobileToolbarTab,
} from './mobile_toolbar';
import { useMobileKuery } from './use_mobile_kuery';

jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_formatters', () => ({
  useFormatters: () => ({ formatNumber: String }),
}));
jest.mock('../../../hooks/use_mobile_filters');
jest.mock('../../../hooks/use_query_param');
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
}));
jest.mock('../../../components/time_range_picker', () => ({
  TimeRangePicker: () => null,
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
const setFilters = jest.fn();
const setEnvironment = jest.fn();
const setKuery = jest.fn();
const clearFilters = jest.fn();
const updateUrlQuery = jest.fn();

const filterProps = (testSubj: string) =>
  jest
    .mocked(MultiFacetFilter)
    .mock.calls.map(([props]) => props)
    .filter((props) => props['data-test-subj'] === testSubj)
    .at(-1);

const releaseFilterProps = () => filterProps('digitalExperienceMobileFilter-release');

const mockFilters = (filters: MobileFilters, environment?: string, kuery?: string) => {
  jest.mocked(useEnvironment).mockReturnValue({ environment, setEnvironment });
  jest.mocked(useMobileKuery).mockReturnValue({ kuery, setKuery });
  jest.mocked(useMobileFilters).mockReturnValue({
    filters,
    param: undefined,
    setFilter,
    setFilters,
    clearFilters,
    hasActiveFilters: Object.keys(filters).length > 0,
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useQueryParam)
    .mockReturnValue({ value: undefined, setValue: jest.fn() } as never);
  jest.mocked(useUpdateUrlQuery).mockReturnValue(updateUrlQuery);
  mockFilters({});
});

const renderToolbar = ({
  tab = 'overview',
  filterOptions = OPTIONS,
  isLoading = false,
}: { tab?: MobileToolbarTab; filterOptions?: MobileFilterOptions; isLoading?: boolean } = {}) =>
  render(
    <MobileToolbar
      tab={tab}
      filterOptions={filterOptions}
      environments={['production']}
      isLoading={isLoading}
      onRefresh={jest.fn()}
    />,
    { wrapper: EuiProvider }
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

    rerender(
      <MobileToolbar
        tab="network"
        filterOptions={OPTIONS}
        environments={['production']}
        isLoading={false}
        onRefresh={jest.fn()}
      />
    );
    expect(jest.mocked(OverviewSearchBar).mock.calls.at(-1)?.[0].source).toBe(
      MOBILE_KUERY_SOURCES.network
    );
    expect(useMobileKuery).toHaveBeenLastCalledWith('network');
  });

  it("queries each tab's own data: the sessions, the crash groups and the request spans", () => {
    const indices = LOCAL_INDICES;
    expect(MOBILE_KUERY_SOURCES.overview.indexPattern(indices)).toBe(indices.mobileSessions);
    expect(MOBILE_KUERY_SOURCES.crashes.indexPattern(indices)).toBe(indices.mobileCrashGroups);
    expect(MOBILE_KUERY_SOURCES.network.indexPattern(indices)).toBe(indices.traces);
    expect(MOBILE_KUERY_SOURCES.network.timeFieldName).toBe('@timestamp');
  });

  it('lists the options in a filter each: release, OS, OS version, device, network and country', () => {
    renderToolbar();

    expect(releaseFilterProps()).toEqual(
      expect.objectContaining({ buckets: OPTIONS.release, isLoading: false })
    );
    expect(filterProps('digitalExperienceMobileFilter-os')?.buckets).toBe(OPTIONS.os);
    expect(filterProps('digitalExperienceMobileFilter-osVersion')?.buckets).toBe(OPTIONS.osVersion);
    expect(filterProps('digitalExperienceMobileFilter-device')?.buckets).toBe(OPTIONS.device);
    expect(filterProps('digitalExperienceMobileFilter-network')?.buckets).toBe(OPTIONS.network);
    expect(filterProps('digitalExperienceMobileFilter-country')?.buckets).toBe(OPTIONS.country);
  });

  it('notes how the network filter counts a session, and only that one', () => {
    renderToolbar();

    expect(filterProps('digitalExperienceMobileFilter-network')?.note).toContain('last one');
    expect(releaseFilterProps()?.note).toBeUndefined();
  });

  it("has no session note on the Network tab's network filter, which filters each request", () => {
    renderToolbar({ tab: 'network' });

    expect(filterProps('digitalExperienceMobileFilter-network')?.note).toBeUndefined();
  });

  it("selects the URL's values, and sets a filter's values when they change", () => {
    const release = [{ value: '8.5.0', exclude: false }];
    mockFilters({ release });
    renderToolbar();

    expect(releaseFilterProps()?.values).toBe(release);
    expect(filterProps('digitalExperienceMobileFilter-os')?.values).toEqual([]);

    const excluded = [{ value: 'cell', exclude: true }];
    filterProps('digitalExperienceMobileFilter-network')?.onChange(excluded);
    expect(setFilter).toHaveBeenCalledWith('network', excluded);
    const device = [{ value: 'Pixel 8', exclude: false }];
    filterProps('digitalExperienceMobileFilter-device')?.onChange(device);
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
    expect(filterProps('digitalExperienceMobileFilter-country')).toBeDefined();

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

  it('explains missing countries in All filters instead of pinning an empty button', async () => {
    renderToolbar({ filterOptions: { ...OPTIONS, country: [] } });

    expect(filterProps('digitalExperienceMobileFilter-country')).toBeUndefined();
    fireEvent.click(screen.getByTestId('digitalExperienceMobileToolbarAllFilters'));
    fireEvent.change(
      await screen.findByTestId('digitalExperienceMobileToolbarFiltersFlyoutSearch'),
      { target: { value: 'country' } }
    );
    expect(await screen.findByText(/GeoIP processing/)).toBeInTheDocument();
  });

  it('shows Views but no Clear filters without a selection', () => {
    renderToolbar();

    expect(screen.getByTestId('digitalExperienceMobileOverviewSavedViews')).toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceMobileToolbarClearFilters')
    ).not.toBeInTheDocument();
  });

  it("has no saved views on the Network tab, which they can't keep the query of yet", () => {
    render(
      <MobileToolbar
        tab="network"
        filterOptions={OPTIONS}
        environments={['production']}
        isLoading={false}
        onRefresh={jest.fn()}
      />,
      { wrapper: EuiProvider }
    );

    expect(
      screen.queryByTestId('digitalExperienceMobileCrashesSavedViews')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceMobileOverviewSavedViews')
    ).not.toBeInTheDocument();
  });

  it('removes a single environment or exclusion without clearing other filters', () => {
    mockFilters({ os: [{ value: 'iOS', exclude: true }] }, 'production');
    renderToolbar();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Environment: production' }));
    expect(setEnvironment).toHaveBeenCalledWith(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Remove NOT OS: iOS' }));
    expect(setFilter).toHaveBeenCalledWith('os', []);
    expect(clearFilters).not.toHaveBeenCalled();
  });

  it('can remove the environment even when it is the only selection', () => {
    mockFilters({}, 'production');
    renderToolbar();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Environment: production' }));
    expect(setEnvironment).toHaveBeenCalledWith(undefined);
    expect(
      screen.queryByTestId('digitalExperienceMobileToolbarClearFilters')
    ).not.toBeInTheDocument();
  });

  it('applies a reset and a new selection together without restoring the old values', async () => {
    mockFilters({ release: [{ value: '8.5.0', exclude: false }] });
    renderToolbar();
    const prefix = 'digitalExperienceMobileToolbarFilters';
    fireEvent.click(screen.getByTestId('digitalExperienceMobileToolbarAllFilters'));
    fireEvent.click(await screen.findByTestId(`${prefix}FlyoutOverlay`));
    fireEvent.click(await screen.findByTestId(`${prefix}Reset`));
    fireEvent.click(screen.getByTestId(`${prefix}Flyout-osOption-iOS`));
    expect(setFilters).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId(`${prefix}Apply`));
    expect(setFilters).toHaveBeenCalledWith(
      expect.objectContaining({ release: [], os: [{ value: 'iOS', exclude: false }] })
    );
  });

  it('blocks an oversized draft without losing the applied release', async () => {
    const os = 'x'.repeat(MOBILE_FILTER_MAX_LENGTHS.os + 1);
    mockFilters({ release: [{ value: '8.5.0', exclude: false }] });
    renderToolbar({ filterOptions: { ...OPTIONS, os: [{ key: os, count: 1 }] } });
    const prefix = 'digitalExperienceMobileToolbarFilters';
    fireEvent.click(screen.getByTestId('digitalExperienceMobileToolbarAllFilters'));
    fireEvent.click(await screen.findByTestId(`${prefix}FlyoutOverlay`));
    fireEvent.click(await screen.findByTestId(`${prefix}Flyout-osOption-${os}`));
    expect(screen.getByText(/too long for a URL/)).toBeInTheDocument();
    expect(screen.getByTestId(`${prefix}Apply`)).toBeDisabled();
    expect(screen.getByTestId(`${prefix}Flyout-releaseOption-8.5.0`)).toBeChecked();
    expect(setFilters).not.toHaveBeenCalled();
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
  const renderState = (tab: MobileToolbarTab = 'overview') =>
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

  it("clears the Network tab's own query, and reads it", () => {
    mockFilters({}, undefined, 'host : "api.example.com"');
    const { clearFiltersButton } = renderState('network');

    expect(useMobileKuery).toHaveBeenLastCalledWith('network');
    render(<I18nProvider>{clearFiltersButton}</I18nProvider>);
    fireEvent.click(screen.getByTestId('digitalExperienceMobileClearFilters'));
    expect(updateUrlQuery).toHaveBeenCalledWith({
      environment: undefined,
      mobileFilters: undefined,
      networkKuery: undefined,
    });
  });
});

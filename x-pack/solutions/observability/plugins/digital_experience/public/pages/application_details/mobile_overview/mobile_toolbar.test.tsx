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
import type { MobileKpisResponse } from '../../../../common/types/mobile';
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

const KPIS = {
  releases: [{ key: '8.5.0', count: 40 }],
  osNames: [{ key: 'iOS', count: 40 }],
  osVersions: [{ key: 'iOS 18', count: 30 }],
  networkTypes: [{ key: 'wifi', count: 20 }],
} as unknown as MobileKpisResponse;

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

describe('MobileToolbar', () => {
  it("lists the KPIs' values in a filter each, the release, OS version and network included", () => {
    render(<MobileToolbar kpis={KPIS} isLoading={false} onRefresh={jest.fn()} />);

    expect(releaseFilterProps()).toEqual(
      expect.objectContaining({ buckets: KPIS.releases, isLoading: false })
    );
    expect(filterProps('digitalExperienceMobileOsFilter')?.buckets).toBe(KPIS.osNames);
    expect(filterProps('digitalExperienceMobileOsVersionFilter')?.buckets).toBe(KPIS.osVersions);
    expect(filterProps('digitalExperienceMobileNetworkFilter')?.buckets).toBe(KPIS.networkTypes);
  });

  it('notes what the network filter leaves out, and only that one', () => {
    render(<MobileToolbar kpis={KPIS} isLoading={false} onRefresh={jest.fn()} />);

    expect(filterProps('digitalExperienceMobileNetworkFilter')?.note).toContain('error rate');
    expect(releaseFilterProps()?.note).toBeUndefined();
  });

  it("selects the URL's values, and sets a filter's values when they change", () => {
    const release = [{ value: '8.5.0', exclude: false }];
    mockFilters({ release });
    render(<MobileToolbar kpis={KPIS} isLoading={false} onRefresh={jest.fn()} />);

    expect(releaseFilterProps()?.values).toBe(release);
    expect(filterProps('digitalExperienceMobileOsFilter')?.values).toEqual([]);

    const excluded = [{ value: 'cell', exclude: true }];
    filterProps('digitalExperienceMobileNetworkFilter')?.onChange(excluded);
    expect(setFilter).toHaveBeenCalledWith('network', excluded);
  });

  it("lists a tab's own values instead, per filter", () => {
    const buckets = [{ key: '8.4.0', count: 1 }];
    const networkBuckets = [{ key: 'cell', count: 1 }];
    render(
      <MobileToolbar
        kpis={KPIS}
        options={{ release: { buckets }, network: { buckets: networkBuckets } }}
        isLoading={false}
        onRefresh={jest.fn()}
      />
    );

    expect(releaseFilterProps()).toEqual(expect.objectContaining({ buckets }));
    expect(filterProps('digitalExperienceMobileNetworkFilter')?.buckets).toBe(networkBuckets);
    expect(filterProps('digitalExperienceMobileOsVersionFilter')?.buckets).toBe(KPIS.osVersions);
  });

  it("never falls back to the KPIs' releases while a tab's own load, or when they fail", () => {
    const { rerender } = render(
      <MobileToolbar
        kpis={KPIS}
        options={{ release: { buckets: undefined } }}
        isLoading
        onRefresh={jest.fn()}
      />
    );
    expect(releaseFilterProps()).toEqual(expect.objectContaining({ buckets: [], isLoading: true }));

    rerender(
      <MobileToolbar
        kpis={KPIS}
        options={{ release: { buckets: undefined } }}
        isLoading={false}
        onRefresh={jest.fn()}
      />
    );
    expect(releaseFilterProps()).toEqual(
      expect.objectContaining({ buckets: [], isLoading: false })
    );
  });

  it('shows no pills without a filter', () => {
    render(<MobileToolbar kpis={KPIS} isLoading={false} onRefresh={jest.fn()} />);

    expect(FilterPills).not.toHaveBeenCalled();
  });

  it('shows the selected values as pills, whose Clear drops the filters and the environment', () => {
    const filters = { os: [{ value: 'iOS', exclude: false }] };
    mockFilters(filters, 'production');
    render(<MobileToolbar kpis={KPIS} isLoading={false} onRefresh={jest.fn()} />);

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

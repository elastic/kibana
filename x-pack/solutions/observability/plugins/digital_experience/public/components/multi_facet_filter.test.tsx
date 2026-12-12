/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiFilterGroup, EuiProvider } from '@elastic/eui';
import { FILTER_VALUE_CAP } from '../../common/filter_values';
import type { FilterValue } from '../../common/filter_values';
import {
  facetRows,
  facetSelectableOptions,
  MultiFacetFilter,
  NO_COUNTRY_VALUES,
  withCheckedFacetValue,
} from './multi_facet_filter';

const include = (...values: string[]): FilterValue[] =>
  values.map((value) => ({ value, exclude: false }));
const exclude = (...values: string[]): FilterValue[] =>
  values.map((value) => ({ value, exclude: true }));

const BUCKETS = [
  { key: 'Chrome', count: 1200 },
  { key: 'Firefox', count: 333 },
  { key: 'Safari', count: 12 },
];

describe('facetRows', () => {
  it('lists the values with their counts', () => {
    expect(facetRows(BUCKETS, [])).toEqual([
      { value: 'Chrome', count: 1200 },
      { value: 'Firefox', count: 333 },
      { value: 'Safari', count: 12 },
    ]);
  });

  it('lists a selected value outside the top values first, without a count', () => {
    expect(facetRows(BUCKETS, [...include('Edge'), ...exclude('Chrome')])).toEqual([
      { value: 'Edge' },
      { value: 'Chrome', count: 1200 },
      { value: 'Firefox', count: 333 },
      { value: 'Safari', count: 12 },
    ]);
  });
});

describe('facetSelectableOptions', () => {
  const formatNumber = (value: number) => value.toLocaleString('en-US');
  const optionsFor = (selected: FilterValue[]) =>
    facetSelectableOptions({
      rows: facetRows(BUCKETS, selected),
      selected,
      formatNumber,
      ebtElement: 'test',
      'data-test-subj': 'filter',
    });

  it('checks an included value on and an excluded one off', () => {
    const options = optionsFor([...include('Chrome'), ...exclude('Safari')]);

    expect(options.map(({ label, checked }) => ({ label, checked }))).toEqual([
      { label: 'Chrome', checked: 'on' },
      { label: 'Firefox', checked: undefined },
      { label: 'Safari', checked: 'off' },
    ]);
  });

  it('disables only the values left out once the selection is full', () => {
    const selected = include(
      ...Array.from({ length: FILTER_VALUE_CAP }, (_, index) => `v${index}`)
    );
    const options = optionsFor(selected);

    expect(options.find(({ label }) => label === 'Chrome')?.disabled).toBe(true);
    expect(options.find(({ label }) => label === 'v0')?.disabled).toBe(false);
  });
});

describe('withCheckedFacetValue', () => {
  it('includes a value checked on, at the end', () => {
    expect(withCheckedFacetValue(include('Chrome'), { label: 'Firefox', checked: 'on' })).toEqual(
      include('Chrome', 'Firefox')
    );
  });

  it('excludes a value checked off', () => {
    expect(withCheckedFacetValue(include('Chrome'), { label: 'Chrome', checked: 'off' })).toEqual(
      exclude('Chrome')
    );
  });

  it('takes off a value no longer checked', () => {
    expect(
      withCheckedFacetValue([...include('Chrome'), ...exclude('Safari')], {
        label: 'Safari',
        checked: undefined,
      })
    ).toEqual(include('Chrome'));
  });
});

describe('MultiFacetFilter', () => {
  const formatters = { formatNumber: (value: number) => value.toLocaleString('en-US') };

  const renderFilter = (
    values: FilterValue[] = [],
    onChange = jest.fn(),
    props: Partial<React.ComponentProps<typeof MultiFacetFilter>> = {}
  ) => {
    render(
      <EuiFilterGroup>
        <MultiFacetFilter
          label="Browser"
          buckets={BUCKETS}
          values={values}
          onChange={onChange}
          formatters={formatters}
          isLoading={false}
          ebtElement="test"
          data-test-subj="filter"
          {...props}
        />
      </EuiFilterGroup>,
      { wrapper: EuiProvider }
    );
    fireEvent.click(screen.getByTestId('filter'));
    return onChange;
  };

  it('lists the values with their counts', async () => {
    renderFilter();

    const list = await screen.findByTestId('filterList');
    expect(within(list).getByText('Chrome')).toBeInTheDocument();
    expect(within(list).getByText('1,200')).toBeInTheDocument();
    expect(screen.queryByTestId('filterClear')).not.toBeInTheDocument();
  });

  it('includes a value when it is clicked', async () => {
    const onChange = renderFilter(include('Chrome'));

    fireEvent.click(await screen.findByTestId('filterOption-Firefox'));

    expect(onChange).toHaveBeenLastCalledWith(include('Chrome', 'Firefox'));
  });

  it('excludes an included value when it is clicked again, and takes an excluded one off', async () => {
    const onChange = renderFilter([...include('Chrome'), ...exclude('Safari')]);

    fireEvent.click(await screen.findByTestId('filterOption-Chrome'));
    expect(onChange).toHaveBeenLastCalledWith(exclude('Safari', 'Chrome'));

    fireEvent.click(screen.getByTestId('filterOption-Safari'));
    expect(onChange).toHaveBeenLastCalledWith(include('Chrome'));
  });

  it('shows an included value checked', async () => {
    renderFilter(include('Chrome'));

    expect(await screen.findByTestId('filterOption-Chrome')).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(screen.getByTestId('filterOption-Firefox')).toHaveAttribute('aria-checked', 'false');
  });

  it('clears the selection', async () => {
    const onChange = renderFilter(include('Chrome', 'Firefox'));

    fireEvent.click(await screen.findByTestId('filterClear'));

    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('narrows the list to the values that match the search, in any case', async () => {
    renderFilter();

    fireEvent.change(await screen.findByTestId('filterSearch'), { target: { value: 'FIRE' } });

    expect(screen.getByTestId('filterOption-Firefox')).toBeInTheDocument();
    expect(screen.queryByTestId('filterOption-Chrome')).not.toBeInTheDocument();
  });

  it('says when no value matches the search', async () => {
    renderFilter();

    fireEvent.change(await screen.findByTestId('filterSearch'), { target: { value: 'zzz' } });

    // The list says it, and so does its screen reader announcement.
    expect(screen.getAllByText('No values')).not.toHaveLength(0);
  });

  it('says why the list is empty when the time range has no values', async () => {
    renderFilter([], jest.fn(), { buckets: [], emptyMessage: NO_COUNTRY_VALUES });

    expect(await screen.findAllByText(NO_COUNTRY_VALUES)).not.toHaveLength(0);
  });

  it('shows the filter and how many values it selects on the button, not the values', () => {
    renderFilter([...include('Chrome', 'Firefox'), ...exclude('Safari')]);

    expect(screen.getByTestId('filter')).toHaveTextContent('Browser');
    expect(screen.getByTestId('filter')).toHaveTextContent('3');
    expect(screen.getByTestId('filter')).not.toHaveTextContent('Chrome');
  });

  it('shows no count without a selection', () => {
    renderFilter();

    expect(screen.getByTestId('filter')).toHaveTextContent(/^Browser$/);
  });

  it('says why a value cannot be picked once the filter has all the values it takes', async () => {
    const selected = include(
      ...Array.from({ length: FILTER_VALUE_CAP }, (_, index) => `v${index}`)
    );
    const onChange = renderFilter(selected);

    expect(await screen.findByTestId('filterLimitNote')).toBeInTheDocument();
    // The ones picked can still be undone; another value cannot be picked.
    fireEvent.click(screen.getByTestId('filterOption-v0'));
    expect(onChange).toHaveBeenLastCalledWith([...selected.slice(1), ...exclude('v0')]);
    fireEvent.change(screen.getByTestId('filterSearch'), { target: { value: 'Chrome' } });
    fireEvent.click(screen.getByTestId('filterOption-Chrome'));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('says nothing about a limit below the cap', async () => {
    renderFilter(include('Chrome'));

    expect(await screen.findByTestId('filterOption-Firefox')).toBeInTheDocument();
    expect(screen.queryByTestId('filterLimitNote')).not.toBeInTheDocument();
  });
});

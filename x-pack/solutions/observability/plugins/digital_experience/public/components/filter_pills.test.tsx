/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { FilterValue } from '../../common/filter_values';
import type { FilterSelection } from '../../common/filters_param';
import { FilterPills, filterPillText, filterSelectionTexts } from './filter_pills';

const include = (...values: string[]): FilterValue[] =>
  values.map((value) => ({ value, exclude: false }));
const exclude = (...values: string[]): FilterValue[] =>
  values.map((value) => ({ value, exclude: true }));

describe('filterPillText', () => {
  it('names the filter and its values', () => {
    expect(filterPillText({ label: 'Browser', values: ['Chrome'], exclude: false })).toBe(
      'Browser: Chrome'
    );
    expect(filterPillText({ label: 'Browser', values: ['Chrome', 'Edge'], exclude: false })).toBe(
      'Browser: Chrome, Edge'
    );
  });

  it('puts "NOT" before the filter of an exclusion', () => {
    expect(filterPillText({ label: 'Browser', values: ['Chrome', 'Edge'], exclude: true })).toBe(
      'NOT Browser: Chrome, Edge'
    );
  });
});

describe('filterSelectionTexts', () => {
  it("names a filter's included values, then its excluded ones", () => {
    expect(filterSelectionTexts('Browser', [...exclude('Safari'), ...include('Chrome', 'Edge')])).toEqual(
      ['Browser: Chrome, Edge', 'NOT Browser: Safari']
    );
  });

  it('has no text without a value', () => {
    expect(filterSelectionTexts('Browser', [])).toEqual([]);
  });
});

describe('FilterPills', () => {
  const NAMES = ['browser', 'os'] as const;
  type Name = (typeof NAMES)[number];

  const renderPills = (
    filters: FilterSelection<Name>,
    setFilter = jest.fn(),
    onClear = jest.fn()
  ) => {
    render(
      <FilterPills
        names={NAMES}
        labels={{ browser: 'Browser', os: 'OS' }}
        ebtElements={{ browser: 'browser', os: 'os' }}
        clearEbtElement="clear"
        testSubjPrefix="test"
        filters={filters}
        setFilter={setFilter}
        onClear={onClear}
      />,
      { wrapper: EuiProvider }
    );
    return { setFilter, onClear };
  };

  it('shows a pill per filter for its included values and one for its excluded ones', () => {
    renderPills({
      browser: [...include('Chrome', 'Firefox'), ...exclude('Safari')],
      os: exclude('Linux'),
    });

    const pills = screen.getByTestId('testPills');
    expect(within(pills).getByText('Browser: Chrome, Firefox')).toBeInTheDocument();
    expect(within(pills).getByText('NOT Browser: Safari')).toBeInTheDocument();
    expect(within(pills).getByText('NOT OS: Linux')).toBeInTheDocument();
  });

  it('removes the values of a pill, and keeps the other values of the filter', () => {
    const { setFilter } = renderPills({
      browser: [...include('Chrome', 'Firefox'), ...exclude('Safari')],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove Browser: Chrome, Firefox' }));
    expect(setFilter).toHaveBeenLastCalledWith('browser', exclude('Safari'));

    fireEvent.click(screen.getByRole('button', { name: 'Remove NOT Browser: Safari' }));
    expect(setFilter).toHaveBeenLastCalledWith('browser', include('Chrome', 'Firefox'));
  });

  it('lists the first values on a pill and the others in its title', () => {
    renderPills({ browser: include('Chrome', 'Edge', 'Safari', 'Firefox', 'Opera') });

    const pill = screen.getByTestId('testPill-browser');
    expect(pill).toHaveTextContent('Browser: Chrome, Edge, Safari');
    expect(within(pill).getByTestId('testPillMore')).toHaveTextContent('+2');
    expect(pill).toHaveAttribute('title', 'Browser: Chrome, Edge, Safari, Firefox, Opera');
  });

  it('clears the filters', () => {
    const { onClear } = renderPills({ os: include('macOS') });

    fireEvent.click(screen.getByTestId('testClearFilters'));

    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('shows nothing while no filter has a value', () => {
    renderPills({ browser: [] });

    expect(screen.queryByTestId('testPills')).not.toBeInTheDocument();
  });
});

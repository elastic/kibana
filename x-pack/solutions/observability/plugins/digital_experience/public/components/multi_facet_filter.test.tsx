/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiFilterGroup, EuiProvider } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { FILTER_VALUE_CAP } from '../../common/filter_values';
import type { FilterValue } from '../../common/filter_values';
import {
  facetRows,
  facetSelectableOptions,
  MultiFacetFilter,
  NO_COUNTRY_VALUES,
  withCheckedFacetValue,
} from './multi_facet_filter';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';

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

  it('names the click on an included value an exclusion in telemetry', () => {
    const options = optionsFor([...include('Chrome'), ...exclude('Safari')]);
    const ebtOf = (action: string) =>
      expect.objectContaining(getEbtProps({ action, element: 'test' }));

    expect(options).toEqual([
      ebtOf(DIGITAL_EXPERIENCE_EBT_ACTIONS.EXCLUDE_FILTER_VALUE),
      ebtOf(DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER),
      ebtOf(DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER),
    ]);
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

  const closePopover = () => fireEvent.click(screen.getByTestId('filter'));

  it('lists the values with their counts', async () => {
    renderFilter();

    const list = await screen.findByTestId('filterList');
    expect(within(list).getByText('Chrome')).toBeInTheDocument();
    expect(within(list).getByText('1,200')).toBeInTheDocument();
    expect(screen.queryByTestId('filterClear')).not.toBeInTheDocument();
  });

  it('includes a clicked value once the popover closes', async () => {
    const onChange = renderFilter(include('Chrome'));

    fireEvent.click(await screen.findByTestId('filterOption-Firefox'));
    expect(screen.getByTestId('filterOption-Firefox')).toHaveAttribute('aria-checked', 'true');
    expect(onChange).not.toHaveBeenCalled();

    closePopover();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(include('Chrome', 'Firefox'));
  });

  it('excludes a value with a second click, applied once without the include on the way', async () => {
    const onChange = renderFilter();

    fireEvent.click(await screen.findByTestId('filterOption-Safari'));
    fireEvent.click(screen.getByTestId('filterOption-Safari'));
    closePopover();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(exclude('Safari'));
  });

  it('excludes an included value when it is clicked again, and takes an excluded one off', async () => {
    const onChange = renderFilter([...include('Chrome'), ...exclude('Safari')]);

    fireEvent.click(await screen.findByTestId('filterOption-Chrome'));
    fireEvent.click(screen.getByTestId('filterOption-Safari'));
    closePopover();

    expect(onChange).toHaveBeenLastCalledWith(exclude('Chrome'));
  });

  it('changes nothing when the picks end as they were, in any order', async () => {
    const onChange = renderFilter(include('Chrome', 'Firefox'));

    // Chrome cycles through excluded and none back to included, now after Firefox.
    for (let click = 0; click < 3; click++) {
      fireEvent.click(await screen.findByTestId('filterOption-Chrome'));
    }
    closePopover();

    expect(onChange).not.toHaveBeenCalled();
  });

  describe('when the URL selection changes while the popover is open, e.g. by going back', () => {
    const renderOpenFilter = (values: FilterValue[], onChange: jest.Mock) => {
      const filterOf = (selection: FilterValue[]) => (
        <EuiFilterGroup>
          <MultiFacetFilter
            label="Browser"
            buckets={BUCKETS}
            values={selection}
            onChange={onChange}
            formatters={formatters}
            isLoading={false}
            ebtElement="test"
            data-test-subj="filter"
          />
        </EuiFilterGroup>
      );
      const { rerender } = render(filterOf(values), { wrapper: EuiProvider });
      fireEvent.click(screen.getByTestId('filter'));
      return (selection: FilterValue[]) => rerender(filterOf(selection));
    };

    it('drops the stale picks, so closing applies nothing', async () => {
      const onChange = jest.fn();
      const goBack = renderOpenFilter(include('Chrome'), onChange);
      expect(await screen.findByTestId('filterOption-Chrome')).toHaveAttribute(
        'aria-checked',
        'true'
      );

      goBack([]);
      expect(screen.getByTestId('filterOption-Chrome')).toHaveAttribute('aria-checked', 'false');
      closePopover();

      expect(onChange).not.toHaveBeenCalled();
    });

    it('applies the picks made after it, from the new selection', async () => {
      const onChange = jest.fn();
      const goBack = renderOpenFilter(include('Chrome'), onChange);
      fireEvent.click(await screen.findByTestId('filterOption-Firefox'));

      goBack([]);
      fireEvent.click(screen.getByTestId('filterOption-Safari'));
      closePopover();

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenLastCalledWith(include('Safari'));
    });
  });

  it('shows an included value checked', async () => {
    renderFilter(include('Chrome'));

    expect(await screen.findByTestId('filterOption-Chrome')).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(screen.getByTestId('filterOption-Firefox')).toHaveAttribute('aria-checked', 'false');
  });

  it('clears the selection once the popover closes', async () => {
    const onChange = renderFilter(include('Chrome', 'Firefox'));

    fireEvent.click(await screen.findByTestId('filterClear'));
    expect(screen.getByTestId('filterOption-Chrome')).toHaveAttribute('aria-checked', 'false');
    closePopover();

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

  it('lists the included and the excluded values in the tooltip of the closed button', async () => {
    renderFilter([...include('Chrome', 'Firefox'), ...exclude('Safari')]);
    closePopover();

    fireEvent.mouseOver(screen.getByTestId('filter'));

    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('Browser: Chrome, Firefox');
    expect(tooltip).toHaveTextContent('NOT Browser: Safari');
  });

  it('says why a value cannot be picked once the filter has all the values it takes', async () => {
    const selected = include(
      ...Array.from({ length: FILTER_VALUE_CAP }, (_, index) => `v${index}`)
    );
    const onChange = renderFilter(selected);

    expect(await screen.findByTestId('filterLimitNote')).toBeInTheDocument();
    // The ones picked can still be undone; another value cannot be picked.
    fireEvent.click(screen.getByTestId('filterOption-v0'));
    fireEvent.change(screen.getByTestId('filterSearch'), { target: { value: 'Chrome' } });
    fireEvent.click(screen.getByTestId('filterOption-Chrome'));
    closePopover();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith([...selected.slice(1), ...exclude('v0')]);
  });

  it('counts the cap on the picks in the popover, so a value taken off frees its place', async () => {
    const selected = include(
      ...Array.from({ length: FILTER_VALUE_CAP - 1 }, (_, index) => `v${index}`)
    );
    const onChange = renderFilter(selected);
    const search = (text: string) =>
      fireEvent.change(screen.getByTestId('filterSearch'), { target: { value: text } });

    search('Chrome');
    fireEvent.click(await screen.findByTestId('filterOption-Chrome'));
    expect(screen.getByTestId('filterLimitNote')).toBeInTheDocument();
    // Excluding the tenth value keeps it the tenth.
    fireEvent.click(screen.getByTestId('filterOption-Chrome'));
    expect(screen.getByTestId('filterOption-Chrome')).toHaveTextContent('Excluded option');
    search('Firefox');
    expect(screen.getByTestId('filterOption-Firefox')).toHaveAttribute('aria-disabled', 'true');

    // An included value is excluded by a click, and taken off by the next.
    search('v0');
    fireEvent.click(screen.getByTestId('filterOption-v0'));
    fireEvent.click(screen.getByTestId('filterOption-v0'));
    expect(screen.queryByTestId('filterLimitNote')).not.toBeInTheDocument();
    closePopover();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith([...selected.slice(1), ...exclude('Chrome')]);
  });

  it('says nothing about a limit below the cap', async () => {
    renderFilter(include('Chrome'));

    expect(await screen.findByTestId('filterOption-Firefox')).toBeInTheDocument();
    expect(screen.queryByTestId('filterLimitNote')).not.toBeInTheDocument();
  });
});

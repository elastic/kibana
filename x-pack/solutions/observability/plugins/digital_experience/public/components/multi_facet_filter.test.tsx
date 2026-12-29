/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiFilterGroup, EuiProvider } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { FILTER_VALUE_CAP } from '../../common/filter_values';
import type { FilterValue } from '../../common/filter_values';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';
import { FacetOptions, facetRows } from './facet_options';
import { MultiFacetFilter } from './multi_facet_filter';

const include = (...values: string[]): FilterValue[] =>
  values.map((value) => ({ value, exclude: false }));
const exclude = (...values: string[]): FilterValue[] =>
  values.map((value) => ({ value, exclude: true }));

const BUCKETS = [
  { key: 'Chrome', count: 1200 },
  { key: 'Firefox', count: 333 },
  { key: 'Safari', count: 12 },
];

const formatters = { formatNumber: (value: number) => value.toLocaleString('en-US') };

afterEach(() => localStorage.removeItem('xpack.digitalExperience.filters.sort.browser'));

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

describe('FacetOptions', () => {
  const props = {
    name: 'browser',
    buckets: BUCKETS,
    values: exclude('Firefox'),
    onChange: jest.fn(),
    formatters,
    ebtElement: 'test',
    'data-test-subj': 'flyout',
    search: '',
  };

  it.each([
    'browser',
    'country',
    'os',
    'device',
    'method',
    'statusCode',
    'network',
    'release',
    'osVersion',
  ])('allows a responsive grid for short %s options', (name) => {
    render(<FacetOptions {...props} name={name} />, { wrapper: EuiProvider });
    expect(screen.getByTestId('flyoutValues')).toHaveStyleRule('display', 'grid');
  });

  it.each(['pageUrl', 'entryPage', 'requestUrl', 'domain', 'errorType', 'appVersion'])(
    'keeps %s in a single list even when its values are short',
    (name) => {
      render(<FacetOptions {...props} name={name} />, { wrapper: EuiProvider });
      expect(screen.getByTestId('flyoutValues')).not.toHaveStyleRule('display', 'grid');
    }
  );

  it('gives long and unavailable values the full row until filtered out', () => {
    const { rerender } = render(
      <FacetOptions {...props} values={include('A very long browser name')} />,
      { wrapper: EuiProvider }
    );
    const list = screen.getByTestId('flyoutValues');
    expect(list).not.toHaveStyleRule('display', 'grid');
    const unavailable = {
      ...props,
      buckets: [...BUCKETS, { key: 'Edge', count: 0 }],
      values: include('Edge'),
    };
    rerender(<FacetOptions {...unavailable} />);
    expect(list).not.toHaveStyleRule('display', 'grid');
    rerender(<FacetOptions {...unavailable} search="r" />);
    expect(list).toHaveStyleRule('display', 'grid');
  });

  it('orders the values by frequency or by name in either direction', async () => {
    const user = userEvent.setup();
    const buckets = [{ key: 'Edge', count: 1 }, ...BUCKETS];
    render(<FacetOptions {...props} buckets={buckets} />, { wrapper: EuiProvider });
    const order = () =>
      screen.getAllByText(/^(Chrome|Edge|Firefox|Safari)$/).map((item) => item.textContent);
    const sort = screen.getByRole('button', { name: 'Sort options: Most frequent' });
    expect(screen.queryByText('Most frequent')).not.toBeInTheDocument();
    expect(order()).toEqual(['Chrome', 'Firefox', 'Safari', 'Edge']);
    await user.click(sort);
    expect(await screen.findByRole('menuitemradio', { name: 'Most frequent' })).toBeChecked();
    await user.click(screen.getByRole('menuitemradio', { name: 'A–Z' }));
    expect(sort).toHaveAccessibleName('Sort options: A–Z');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(order()).toEqual(['Chrome', 'Edge', 'Firefox', 'Safari']);
    await user.click(sort);
    await user.click(await screen.findByRole('menuitemradio', { name: 'Z–A' }));
    expect(sort).toHaveAccessibleName('Sort options: Z–A');
    expect(order()).toEqual(['Safari', 'Firefox', 'Edge', 'Chrome']);
  });

  it('resets selected only when the last selection is removed', () => {
    const { rerender } = render(<FacetOptions {...props} />, { wrapper: EuiProvider });
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    rerender(<FacetOptions {...props} values={[]} />);
    expect(screen.getByRole('switch')).toBeDisabled();
    expect(screen.getByRole('switch')).not.toBeChecked();
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    rerender(<FacetOptions {...props} />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  });

  it('warns only for selections with explicit zero counts after loading', () => {
    const options = {
      ...props,
      buckets: BUCKETS.map(({ key }) => ({ key, count: 0 })),
      values: [...include('Chrome', 'Edge'), ...exclude('Firefox')],
    };
    const { rerender } = render(<FacetOptions {...options} isLoading />, { wrapper: EuiProvider });
    expect(screen.queryByText('Unavailable')).not.toBeInTheDocument();
    expect(screen.getByTestId('flyoutOption-Chrome')).toHaveAccessibleName('Chrome');
    rerender(<FacetOptions {...options} />);
    expect(screen.getAllByText('Unavailable')).toHaveLength(2);
    expect(screen.getByTestId('flyoutOption-Chrome')).toHaveAccessibleName(/Unavailable/);
    expect(screen.getByTestId('flyoutOption-Firefox')).toHaveAccessibleName(/Unavailable/);
    expect(screen.getByTestId('flyoutOption-Edge')).toHaveAccessibleName('Edge');
  });

  it('uses external search without extra controls or footer for free text', () => {
    render(<FacetOptions {...props} search=" fire " isFreeText />, { wrapper: EuiProvider });
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sort options/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByText('Clear selection')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBe(screen.getByTestId('flyoutOption-Firefox'));
  });
});

describe('MultiFacetFilter', () => {
  const filterButton = (values: FilterValue[], onChange: (next: FilterValue[]) => void) => (
    <EuiFilterGroup>
      <MultiFacetFilter
        name="browser"
        label="Browser"
        buckets={BUCKETS}
        values={values}
        onChange={onChange}
        formatters={formatters}
        isLoading={false}
        ebtElement="test"
        data-test-subj="filter"
      />
    </EuiFilterGroup>
  );

  const renderButton = (values: FilterValue[] = []) => {
    const onChange = jest.fn();
    render(filterButton(values, onChange), { wrapper: EuiProvider });
    return onChange;
  };

  const renderFilter = (values: FilterValue[] = []) => {
    const onChange = renderButton(values);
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

  it('uses the latest selection when the URL changes while open', async () => {
    const onChange = jest.fn();
    const { rerender } = render(filterButton(include('Chrome'), onChange), {
      wrapper: EuiProvider,
    });
    fireEvent.click(screen.getByTestId('filter'));
    expect(await screen.findByTestId('filterOption-Chrome')).toBeChecked();
    rerender(filterButton(exclude('Safari'), onChange));
    expect(screen.getByTestId('filterOption-Chrome')).not.toBeChecked();
    fireEvent.click(screen.getByTestId('filterOption-Firefox'));
    expect(onChange).toHaveBeenCalledWith([...exclude('Safari'), ...include('Firefox')]);
    fireEvent.click(screen.getByTestId('filter'));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('distinguishes include and exclude clicks in telemetry', async () => {
    renderFilter();
    const expectEvent = (element: HTMLElement, action: string) => {
      for (const [key, value] of Object.entries(getEbtProps({ action, element: 'test' }))) {
        expect(element).toHaveAttribute(key, value);
      }
    };
    expectEvent(
      await screen.findByTestId('filterOption-Chrome'),
      DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER
    );
    expectEvent(
      screen.getByTestId('filterOption-Chrome-exclude'),
      DIGITAL_EXPERIENCE_EBT_ACTIONS.EXCLUDE_FILTER_VALUE
    );
  });

  it('keeps the quick filter open when changing the sort', async () => {
    const user = userEvent.setup();
    const onChange = renderFilter();
    const sort = await screen.findByRole('button', { name: 'Sort options: Most frequent' });
    await user.click(sort);
    await user.click(await screen.findByRole('menuitemradio', { name: 'Z–A' }));
    expect(sort).toHaveAccessibleName('Sort options: Z–A');
    expect(screen.getByTestId('filterList')).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('includes a value when its count is clicked, as the count is part of the row', async () => {
    const onChange = renderFilter();

    const list = await screen.findByTestId('filterList');
    fireEvent.click(within(list).getByText('1,200'));

    expect(onChange).toHaveBeenLastCalledWith(include('Chrome'));
  });

  it('includes a value, and excludes another', async () => {
    const onChange = renderFilter(include('Chrome'));

    fireEvent.click(await screen.findByTestId('filterOption-Firefox'));
    expect(onChange).toHaveBeenLastCalledWith(include('Chrome', 'Firefox'));

    fireEvent.click(screen.getByTestId('filterOption-Safari-exclude'));
    expect(onChange).toHaveBeenLastCalledWith([...include('Chrome'), ...exclude('Safari')]);
  });

  it('shows an included value checked and an excluded one pressed', async () => {
    renderFilter([...include('Chrome'), ...exclude('Safari')]);

    expect(await screen.findByTestId('filterOption-Chrome')).toBeChecked();
    expect(screen.getByTestId('filterOption-Firefox')).not.toBeChecked();
    expect(screen.getByTestId('filterOption-Safari-exclude')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('filterOption-Chrome-exclude')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('switches an included value to excluded, and removes a value picked again', async () => {
    const onChange = renderFilter(include('Chrome'));

    fireEvent.click(await screen.findByTestId('filterOption-Chrome-exclude'));
    expect(onChange).toHaveBeenLastCalledWith(exclude('Chrome'));

    fireEvent.click(screen.getByTestId('filterOption-Chrome'));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('clears the selection', async () => {
    const onChange = renderFilter(include('Chrome', 'Firefox'));

    fireEvent.click(await screen.findByTestId('filterClear'));

    expect(onChange).toHaveBeenCalledWith([]);
  });

  const searchOptions = async (text: string) => {
    const input = await screen.findByTestId('filterSearch');
    // The popover mounts before it accepts pointer input.
    await waitFor(() => expect(input).toBeVisible());
    await userEvent.type(input, text);
  };

  it('narrows the list to the values that match the search, in any case', async () => {
    renderFilter();

    await searchOptions('FIRE');

    expect(screen.getByTestId('filterOption-Firefox')).toBeInTheDocument();
    expect(screen.queryByTestId('filterOption-Chrome')).not.toBeInTheDocument();
  });

  it('says when no value matches the search', async () => {
    renderFilter();

    await searchOptions('zzz');

    expect(screen.getByText('No values')).toBeInTheDocument();
  });

  it('summarizes the selection inline and names all included and excluded values', () => {
    renderButton([...include('Chrome', 'Firefox'), ...exclude('Safari')]);

    const button = screen.getByTestId('filter');
    expect(button).toHaveTextContent(/^Browser: Chrome \+2$/);
    expect(button).toHaveAccessibleName('Browser: Chrome, Firefox; NOT Browser: Safari');
    expect(button).toHaveAttribute('title', 'Browser: Chrome, Firefox; NOT Browser: Safari');
  });

  it('shows the exclusion on the button', () => {
    renderButton(exclude('Firefox'));

    expect(screen.getByTestId('filter')).toHaveTextContent(/^NOT Browser: Firefox$/);
  });

  it('narrows selected values, including exclusions, with the search', async () => {
    const user = userEvent.setup();
    renderFilter([...include('Chrome'), ...exclude('Firefox')]);

    await user.click(await screen.findByRole('switch', { name: 'Selected only (2)' }));
    expect(screen.queryByTestId('filterOption-Safari')).not.toBeInTheDocument();
    expect(screen.getByTestId('filterOption-Chrome')).toBeChecked();
    await user.type(screen.getByTestId('filterSearch'), 'fire');
    expect(screen.queryByTestId('filterOption-Chrome')).not.toBeInTheDocument();
    expect(screen.getByTestId('filterOption-Firefox-exclude')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('shows no count without a selection', () => {
    renderButton();

    expect(screen.getByTestId('filter')).toHaveTextContent(/^Browser$/);
  });

  it('says why a value cannot be picked once the filter has all the values it takes', async () => {
    const selected = include(
      ...Array.from({ length: FILTER_VALUE_CAP }, (_, index) => `v${index}`)
    );
    renderFilter(selected);

    expect(await screen.findByTestId('filterLimitNote')).toBeInTheDocument();
    // Another value cannot be picked, nor left out; the ones picked can still be undone.
    expect(screen.getByTestId('filterOption-Chrome')).toBeDisabled();
    expect(screen.getByTestId('filterOption-Chrome-exclude')).toBeDisabled();
    expect(screen.getByTestId('filterOption-v0')).toBeEnabled();
    expect(screen.getByTestId('filterOption-v0-exclude')).toBeEnabled();
  });

  it('says nothing about a limit below the cap', async () => {
    renderFilter(include('Chrome'));

    expect(await screen.findByTestId('filterOption-Firefox')).toBeEnabled();
    expect(screen.queryByTestId('filterLimitNote')).not.toBeInTheDocument();
  });
});

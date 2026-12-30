/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { configure, render, screen, waitFor } from '@testing-library/react';
import baseUserEvent from '@testing-library/user-event';
import { MAX_FILTER_VALUES } from '@kbn/entity-inventory-plugin/common';
import type { Filter } from '@kbn/es-query';
import { AttributeFilter } from './attribute_filter';
import { useAttributeValues } from '../hooks/use_attribute_values';
import type { AttributeValuesParams } from '../hooks/use_attribute_values';

jest.mock('../hooks/use_attribute_values');

const userEvent = baseUserEvent.setup({ pointerEventsCheck: 0 });

configure({ asyncUtilTimeout: 2000 });

const mockUseAttributeValues = useAttributeValues as jest.MockedFunction<typeof useAttributeValues>;

const hookResult = (
  overrides: Partial<ReturnType<typeof useAttributeValues>> = {}
): ReturnType<typeof useAttributeValues> => ({
  values: ['linux'],
  invalidSelections: [],
  isLoading: false,
  error: undefined,
  canSearchOnServer: false,
  isTruncated: false,
  totalValues: 1 as number | undefined,
  isTotalExact: true,
  ...overrides,
});

const renderAttributeFilter = (
  selected: string[] = [],
  searchBar?: AttributeValuesParams['searchBar']
) =>
  render(
    <AttributeFilter
      attribute="os.type"
      label="Operating system"
      types={['host']}
      filters={{}}
      timeRange={{ from: 'now-15m', to: 'now' }}
      searchBar={searchBar}
      selected={selected}
      onChange={jest.fn()}
    />
  );

const FILTER = 'entityInventoryAttributeFilter-os.type';
const openList = () => userEvent.click(screen.getByTestId(FILTER));
const lastSearch = () =>
  mockUseAttributeValues.mock.calls[mockUseAttributeValues.mock.calls.length - 1][0].search;

describe('AttributeFilter', () => {
  it('asks for the values of the attribute', () => {
    mockUseAttributeValues.mockReturnValue(hookResult({ values: [], isLoading: true }));

    renderAttributeFilter(['linux']);

    expect(mockUseAttributeValues).toHaveBeenCalledWith({
      attribute: 'os.type',
      types: ['host'],
      filters: {},
      selected: ['linux'],
      timeRange: { from: 'now-15m', to: 'now' },
      search: '',
    });
  });

  it('asks for the values that match the query of the search bar', () => {
    mockUseAttributeValues.mockReturnValue(hookResult());
    const query = { language: 'kuery', query: 'host.name: web*' };

    renderAttributeFilter([], { query });

    expect(mockUseAttributeValues).toHaveBeenCalledWith(
      expect.objectContaining({ searchBar: { query } })
    );
  });

  it('asks for the values that match the pills of the search bar', () => {
    mockUseAttributeValues.mockReturnValue(hookResult());
    const pills: Filter[] = [
      { meta: { alias: null, type: 'phrase', key: 'host.name' }, query: { match_phrase: {} } },
    ];

    renderAttributeFilter([], { filters: pills });

    expect(mockUseAttributeValues).toHaveBeenCalledWith(
      expect.objectContaining({ searchBar: { filters: pills } })
    );
  });

  it('asks for the values that match the text typed in the search, once the typing pauses', async () => {
    mockUseAttributeValues.mockReturnValue(hookResult());

    renderAttributeFilter();
    await openList();
    await userEvent.type(screen.getByPlaceholderText('Search'), 'Li');

    await waitFor(() => expect(lastSearch()).toBe('Li'));
  });

  it('goes back to the values without a search when the list is closed', async () => {
    mockUseAttributeValues.mockReturnValue(hookResult());
    renderAttributeFilter();
    await openList();
    await userEvent.type(screen.getByPlaceholderText('Search'), 'Li');
    await waitFor(() => expect(lastSearch()).toBe('Li'));

    await openList();

    await waitFor(() => expect(lastSearch()).toBe(''));
  });

  it('asks for the values without a search when the text is only spaces', async () => {
    mockUseAttributeValues.mockReturnValue(hookResult());
    renderAttributeFilter();
    await openList();

    await userEvent.type(screen.getByPlaceholderText('Search'), '   ');

    await waitFor(() => expect(lastSearch()).toBe(''));
  });

  it('asks for the values without a search as soon as the text is cleared', async () => {
    mockUseAttributeValues.mockReturnValue(hookResult());
    renderAttributeFilter();
    await openList();
    const search = screen.getByPlaceholderText('Search');
    await userEvent.type(search, 'Li');
    await waitFor(() => expect(lastSearch()).toBe('Li'));

    await userEvent.clear(search);

    expect(lastSearch()).toBe('');
  });

  it('lists the values and the invalid selections', async () => {
    mockUseAttributeValues.mockReturnValue(hookResult({ invalidSelections: ['windows'] }));

    renderAttributeFilter(['windows']);
    await openList();

    expect(screen.getByRole('option', { name: 'linux' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /windows/ })).toBeInTheDocument();
  });

  it('shows an error message when the values could not be loaded', async () => {
    mockUseAttributeValues.mockReturnValue(hookResult({ values: [], error: new Error('failed') }));

    renderAttributeFilter();
    await openList();

    expect(screen.getByText('The values could not be loaded.')).toBeInTheDocument();
  });

  describe('the limit of selected values', () => {
    const selectedValues = (count: number) =>
      Array.from({ length: count }, (_, index) => `selected-${index}`);

    it('disables the other options once as many values are selected as the route accepts', async () => {
      mockUseAttributeValues.mockReturnValue(hookResult({ values: ['aws', 'azure'] }));

      renderAttributeFilter(selectedValues(MAX_FILTER_VALUES));
      await openList();
      await userEvent.type(screen.getByPlaceholderText('Search'), 'aws');

      expect(screen.getByRole('option', { name: /^aws/ })).toHaveAttribute('aria-disabled', 'true');
    });

    it('leaves the options enabled below that', async () => {
      mockUseAttributeValues.mockReturnValue(hookResult({ values: ['aws', 'azure'] }));

      renderAttributeFilter(selectedValues(MAX_FILTER_VALUES - 1));
      await openList();
      await userEvent.type(screen.getByPlaceholderText('Search'), 'aws');

      expect(screen.getByRole('option', { name: /^aws/ })).not.toHaveAttribute(
        'aria-disabled',
        'true'
      );
    });
  });

  describe('when the list is cut', () => {
    const cut = () =>
      mockUseAttributeValues.mockReturnValue(
        hookResult({ values: ['a', 'b'], canSearchOnServer: true, isTruncated: true })
      );

    it('says that the list shows only the first values', async () => {
      cut();

      renderAttributeFilter();
      await openList();

      expect(screen.getByTestId(`${FILTER}Hint`)).toHaveTextContent(
        'Showing the first 2 values. Type to search for more.'
      );
    });

    it('says that the matches are cut when a search is on', async () => {
      cut();
      renderAttributeFilter();
      await openList();
      await userEvent.type(screen.getByPlaceholderText('Search'), 'a');

      await waitFor(() =>
        expect(screen.getByTestId(`${FILTER}Hint`)).toHaveTextContent(
          'Showing the first 2 matches. Type more to narrow them.'
        )
      );
    });

    it('shows the loading state from the first keystroke, until the results of the text arrive', async () => {
      cut();
      renderAttributeFilter();
      await openList();

      await userEvent.type(screen.getByPlaceholderText('Search'), 'a');

      expect(screen.queryByTestId(`${FILTER}Hint`)).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByTestId(`${FILTER}Hint`)).toBeInTheDocument());
    });
  });

  describe('the number on the button', () => {
    it('shows the size of the complete list, not the number of search results', () => {
      mockUseAttributeValues.mockReturnValue(
        hookResult({ values: ['linux'], canSearchOnServer: false, totalValues: 7 })
      );

      renderAttributeFilter();

      expect(screen.getByTestId(FILTER)).toHaveTextContent('7');
    });

    it('shows the size of the list with a plus when the list is cut, as there are more', () => {
      mockUseAttributeValues.mockReturnValue(
        hookResult({
          values: ['a', 'b'],
          canSearchOnServer: true,
          isTruncated: true,
          totalValues: 9999,
          isTotalExact: false,
        })
      );

      renderAttributeFilter();

      expect(screen.getByTestId(FILTER)).toHaveTextContent('9,999+');
    });
  });

  describe('the number and the hint while searching', () => {
    const SEARCH = () => screen.getByPlaceholderText('Search');

    it('shows the number of matches with a plus when the matches are truncated', async () => {
      mockUseAttributeValues.mockReturnValue(
        hookResult({
          values: ['aws', 'azure', 'gcp'],
          canSearchOnServer: true,
          isTruncated: true,
          totalValues: 3,
          isTotalExact: false,
        })
      );
      renderAttributeFilter();
      await openList();

      await userEvent.type(SEARCH(), 'a');

      await waitFor(() => expect(screen.getByTestId(FILTER)).toHaveTextContent('2+'));
    });

    it('shows the number of matches without a plus when they are not truncated', async () => {
      mockUseAttributeValues.mockReturnValue(
        hookResult({ values: ['aws', 'azure', 'gcp'], totalValues: 3 })
      );
      renderAttributeFilter();
      await openList();

      await userEvent.type(SEARCH(), 'az');

      await waitFor(() => expect(screen.getByTestId(FILTER)).toHaveTextContent('1'));
    });

    it('shows 0 and no hint when no value matches', async () => {
      mockUseAttributeValues.mockReturnValue(
        hookResult({
          values: ['aws', 'azure'],
          canSearchOnServer: true,
          isTruncated: true,
          totalValues: 2,
          isTotalExact: false,
        })
      );
      renderAttributeFilter();
      await openList();
      expect(screen.getByTestId(`${FILTER}Hint`)).toBeInTheDocument();

      await userEvent.type(SEARCH(), 'zzz');

      await waitFor(() => expect(screen.queryByTestId(`${FILTER}Hint`)).not.toBeInTheDocument());
      await waitFor(() => expect(screen.getByTestId(FILTER)).toHaveTextContent('0'));
    });

    it('goes back to the total and the hint when the search is cleared', async () => {
      mockUseAttributeValues.mockReturnValue(
        hookResult({
          values: ['aws', 'azure'],
          canSearchOnServer: true,
          isTruncated: true,
          totalValues: 2,
          isTotalExact: false,
        })
      );
      renderAttributeFilter();
      await openList();
      await userEvent.type(SEARCH(), 'zzz');

      await userEvent.clear(SEARCH());

      await waitFor(() => expect(screen.getByTestId(`${FILTER}Hint`)).toBeInTheDocument());
      expect(screen.getByTestId(FILTER)).toHaveTextContent('2+');
    });
  });

  it('shows the number of values that match the search, not the total', async () => {
    mockUseAttributeValues.mockReturnValue(
      hookResult({
        values: ['azure'],
        canSearchOnServer: true,
        isTruncated: false,
        totalValues: 9999,
        isTotalExact: false,
      })
    );
    renderAttributeFilter();
    await openList();

    await userEvent.type(screen.getByPlaceholderText('Search'), 'az');

    await waitFor(() => expect(screen.getByTestId(FILTER)).toHaveTextContent('1'));
    expect(screen.getByTestId(FILTER)).not.toHaveTextContent('9,999+');
  });

  it('clears the selected values of the attribute', async () => {
    mockUseAttributeValues.mockReturnValue(hookResult({ values: ['linux', 'windows'] }));
    const onChange = jest.fn();
    render(
      <AttributeFilter
        attribute="os.type"
        label="Operating system"
        types={['host']}
        filters={{}}
        timeRange={{ from: 'now-15m', to: 'now' }}
        selected={['linux', 'windows']}
        onChange={onChange}
      />
    );
    await openList();

    await userEvent.click(screen.getByTestId(`${FILTER}Clear`));

    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('shows no hint when the list is complete', async () => {
    mockUseAttributeValues.mockReturnValue(hookResult());

    renderAttributeFilter();
    await openList();

    expect(screen.queryByTestId(`${FILTER}Hint`)).not.toBeInTheDocument();
  });

  it('does not show the loading state for a search that the browser handles', async () => {
    mockUseAttributeValues.mockReturnValue(hookResult());
    renderAttributeFilter();
    await openList();

    await userEvent.type(screen.getByPlaceholderText('Search'), 'li');

    expect(screen.getByTestId(FILTER)).not.toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('option', { name: /^linux/ })).toBeInTheDocument();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, screen } from '@testing-library/react';
import React from 'react';
import { LEVELS } from '../../graph/levels';
import { renderWithProviders } from '../../graph/canvas/hover_card/test_utils';
import type { DetailsListItem } from './list';
import { DetailsList } from './list';

const makeItem = (id: string, title: string): DetailsListItem => ({
  id,
  title,
  shape: LEVELS.type.shape,
  color: '#000',
  meta: null,
  'data-test-subj': `contextDiscoveryGraphDetailsListRow-${id}`,
});

const makeItems = (count: number): DetailsListItem[] =>
  Array.from({ length: count }, (_, index) => makeItem(`item-${index}`, `Document ${index}`));

const defaultSearch = {
  label: 'Search list',
  noMatchesMessage: 'Nothing matched.',
};

const onSelect = jest.fn();

const renderList = (
  items: DetailsListItem[],
  search?: typeof defaultSearch
): ReturnType<typeof renderWithProviders> =>
  renderWithProviders(
    <DetailsList items={items} aria-label="Test list" onSelect={onSelect} search={search} />
  );

const setSearch = (value: string): void => {
  fireEvent.change(screen.getByTestId('contextDiscoveryGraphDetailsSearchBox'), {
    target: { value },
  });
};

describe('DetailsList', () => {
  beforeEach(() => {
    onSelect.mockClear();
  });

  it('renders nothing when items is empty', () => {
    const { container } = renderList([]);

    expect(container).toBeEmptyDOMElement();
  });

  it('hides the search box with at most 10 items when search is provided', () => {
    renderList(makeItems(10), defaultSearch);

    expect(screen.queryByTestId('contextDiscoveryGraphDetailsSearchBox')).not.toBeInTheDocument();
  });

  it('shows the search box with more than 10 items when search is provided', () => {
    renderList(makeItems(11), defaultSearch);

    expect(screen.getByTestId('contextDiscoveryGraphDetailsSearchBox')).toBeInTheDocument();
  });

  it('hides the search box when search is not provided even with more than 10 items', () => {
    renderList(makeItems(11));

    expect(screen.queryByTestId('contextDiscoveryGraphDetailsSearchBox')).not.toBeInTheDocument();
  });

  it('filters rows case-insensitively and restores them when the search is cleared', () => {
    const items = [
      makeItem('a', 'proxy-us-east'),
      makeItem('b', 'db-us-east'),
      ...Array.from({ length: 9 }, (_, index) => makeItem(`filler-${index}`, `Filler ${index}`)),
    ];
    renderList(items, defaultSearch);

    expect(screen.getAllByTestId(/contextDiscoveryGraphDetailsListRow-/)).toHaveLength(11);

    setSearch('DB-US');

    expect(screen.getAllByTestId(/contextDiscoveryGraphDetailsListRow-/)).toHaveLength(1);
    expect(screen.getByText('db-us-east')).toBeInTheDocument();
    expect(screen.queryByText('proxy-us-east')).not.toBeInTheDocument();

    setSearch('');

    expect(screen.getAllByTestId(/contextDiscoveryGraphDetailsListRow-/)).toHaveLength(11);
  });

  it('shows the no-match message when the filter matches nothing', () => {
    renderList(makeItems(11), defaultSearch);

    setSearch('zzznomatch');

    expect(screen.getByTestId('euiSelectableMessage')).toHaveTextContent('Nothing matched.');
  });

  it('calls onSelect with the row id on every click, including a repeated one', () => {
    renderList([makeItem('row-a', 'Alpha'), makeItem('row-b', 'Beta')]);

    const row = screen.getByText('Alpha');
    fireEvent.click(row);
    fireEvent.click(row);

    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenNthCalledWith(1, 'row-a');
    expect(onSelect).toHaveBeenNthCalledWith(2, 'row-a');
  });
});

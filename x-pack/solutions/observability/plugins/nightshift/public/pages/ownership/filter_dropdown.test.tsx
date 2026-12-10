/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { FilterDropdown } from './filter_dropdown';

const open = (ui: React.ReactElement) => {
  render(
    <I18nProvider>
      <EuiProvider>{ui}</EuiProvider>
    </I18nProvider>
  );
  fireEvent.click(screen.getByTestId('fd'));
};

describe('FilterDropdown empty states', () => {
  it('shows the given title, description and action button when there are no options', () => {
    const onClick = jest.fn();
    open(
      <FilterDropdown
        label="Team"
        options={[]}
        multiple
        onClear={() => {}}
        testSubject="fd"
        emptyState={{
          title: 'No teams yet',
          description: 'Teams show up when a source is connected.',
          action: { label: 'Add a team', onClick },
        }}
      />
    );
    expect(screen.getByTestId('fdEmptyTitle')).toHaveTextContent('No teams yet');
    expect(screen.getByTestId('fdEmpty')).toHaveTextContent('Teams show up when a source');
    fireEvent.click(screen.getByTestId('fdEmptyAction'));
    expect(onClick).toHaveBeenCalled();
    expect(screen.queryByText('No options available')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fdSearch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fdFooter')).not.toBeInTheDocument();
  });

  it('links to an href', () => {
    open(
      <FilterDropdown
        label="Source"
        options={[]}
        testSubject="fd"
        emptyState={{ title: 'No sources yet', action: { label: 'Connect', href: '/app/x' } }}
      />
    );
    expect(screen.getByTestId('fdEmptyAction')).toHaveAttribute('href', '/app/x');
  });

  it('falls back to a generic message', () => {
    open(<FilterDropdown label="Thing" options={[]} testSubject="fd" />);
    expect(screen.getByTestId('fdEmptyTitle')).toHaveTextContent('Nothing to filter by yet');
    expect(screen.queryByTestId('fdEmptyAction')).not.toBeInTheDocument();
  });

  it('shows a spinner, not the empty state, while loading', () => {
    open(<FilterDropdown label="Thing" options={[]} isLoading testSubject="fd" />);
    expect(screen.getByTestId('fdLoading')).toHaveTextContent('Loading');
    expect(screen.getByTestId('fdLoading').querySelector('.euiLoadingSpinner')).not.toBeNull();
    expect(screen.queryByTestId('fdEmpty')).not.toBeInTheDocument();
  });

  it('shows the loading panel, not a lone "No team" row, while a team list loads', () => {
    open(
      <FilterDropdown
        label="Team"
        options={[{ value: 'none', label: 'No team', count: 0, pinned: true }]}
        isLoading
        grouped
        multiple
        testSubject="fd"
      />
    );
    expect(screen.getByTestId('fdLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('fdOption-none')).not.toBeInTheDocument();
  });

  it('offers to create what the search did not find, with the typed name', () => {
    const onCreate = jest.fn();
    const options = Array.from({ length: 9 }, (_, i) => ({ value: `a${i}`, label: `Alpha ${i}` }));
    open(
      <FilterDropdown
        label="Team"
        options={options}
        multiple
        testSubject="fd"
        createAction={{ label: 'Create team', onCreate }}
      />
    );
    expect(screen.queryByTestId('fdCreate')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('fdSearch'), { target: { value: 'checkout' } });
    fireEvent.click(screen.getAllByTestId('fdCreate')[0]);
    expect(onCreate).toHaveBeenCalledWith('checkout');
  });

  it('says no matches with a Clear search link that restores the list', () => {
    const options = Array.from({ length: 9 }, (_, i) => ({ value: `a${i}`, label: `Alpha ${i}` }));
    open(<FilterDropdown label="Team" options={options} multiple testSubject="fd" />);
    fireEvent.change(screen.getByTestId('fdSearch'), { target: { value: 'xyz' } });
    expect(screen.getAllByTestId('fdNoMatches')[0]).toHaveTextContent("No matches for 'xyz'");
    expect(screen.queryByTestId('fdEmpty')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByTestId('fdClearSearch')[0]);
    expect(screen.getByTestId('fdOption-a0')).toBeInTheDocument();
  });

  it('keeps listing options with zero counts', () => {
    open(
      <FilterDropdown
        label="Team"
        options={[{ value: 'a', label: 'Alpha', count: 0 }]}
        multiple
        testSubject="fd"
      />
    );
    expect(screen.getByTestId('fdOption-a')).toBeInTheDocument();
    expect(screen.queryByTestId('fdEmpty')).not.toBeInTheDocument();
  });

  it('keeps a placeholder-only list at the compact width, not the grouped wide panel', () => {
    open(
      <FilterDropdown
        label="Team"
        options={[{ value: 'none', label: 'No team', count: 0, pinned: true }]}
        multiple
        grouped
        testSubject="fd"
      />
    );
    const panel = screen.getByTestId('fdPanel');
    expect(panel).toHaveStyle({ width: '280px', minWidth: '280px' });
    expect(screen.getByTestId('fdOption-none')).toBeInTheDocument();
  });
});

describe('FilterDropdown order', () => {
  const options = [
    { value: 'a', label: 'Alpha', count: 9 },
    { value: 'b', label: 'Beta', count: 5 },
    { value: 'c', label: 'Gamma', count: 0 },
  ];
  const keysInOrder = () =>
    screen.getAllByRole('option').map((node) => node.getAttribute('data-test-subj'));

  it('lists what is already picked first, then the rest by count', () => {
    open(
      <FilterDropdown
        label="Team"
        options={options}
        grouped
        multiple
        values={['c']}
        onChangeMany={() => {}}
        onClear={() => {}}
        testSubject="fd"
      />
    );
    expect(keysInOrder().slice(0, 3)).toEqual(['fdOption-c', 'fdOption-a', 'fdOption-b']);
  });

  it('does not move a row when it is ticked while the list is open', () => {
    open(
      <FilterDropdown
        label="Team"
        options={options}
        grouped
        multiple
        values={[]}
        onChangeMany={() => {}}
        onClear={() => {}}
        testSubject="fd"
      />
    );
    fireEvent.click(screen.getByTestId('fdOption-c'));
    expect(keysInOrder().slice(0, 3)).toEqual(['fdOption-a', 'fdOption-b', 'fdOption-c']);
  });
});

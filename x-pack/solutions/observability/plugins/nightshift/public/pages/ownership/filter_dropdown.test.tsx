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
  it('shows the given title, description and action link when there are no options', () => {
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
    expect(screen.queryByTestId('fdEmpty')).not.toBeInTheDocument();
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
});

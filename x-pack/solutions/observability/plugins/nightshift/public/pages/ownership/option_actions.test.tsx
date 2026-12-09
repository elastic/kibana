/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { FilterDropdown } from './filter_dropdown';

const mockConfirm = jest.fn();
const mockOpen = jest.fn();
jest.mock('./use_confirm_ownership_record', () => ({
  useConfirmOwnershipRecord: () => ({ confirm: mockConfirm, canManage: true }),
}));
jest.mock('./use_open_object_in_place', () => ({ useOpenObjectInPlace: () => mockOpen }));

const renderOpen = (onChangeMany = jest.fn(), actions: 'team' | 'off' = 'team') => {
  render(
    <EuiProvider>
      <I18nProvider>
        <FilterDropdown
          label="Team"
          multiple
          grouped
          optionActions={actions === 'team' ? 'team' : undefined}
          values={[]}
          onChangeMany={onChangeMany}
          options={[
            { value: 'none', label: 'No team', pinned: true },
            { value: 'payments', label: 'Payments', group: 'confirmed', count: 2 },
            { value: 'search', label: 'Search', group: 'suggested', count: 1 },
            { value: 'ghost', label: 'ghost', group: 'other' },
          ]}
          testSubject="f"
        />
      </I18nProvider>
    </EuiProvider>
  );
  fireEvent.click(screen.getByTestId('f'));
  return onChangeMany;
};

describe('option actions in a team dropdown', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers Confirm on suggested options only, and View on known records', () => {
    renderOpen();

    expect(screen.getByTestId('fConfirm-search')).toBeInTheDocument();
    expect(screen.queryByTestId('fConfirm-payments')).not.toBeInTheDocument();
    expect(screen.getByTestId('fView-payments')).toHaveAttribute('aria-label', 'View team');
    expect(screen.getByTestId('fView-search')).toBeInTheDocument();
    // "No team" and an unrecorded value have nothing to confirm or view.
    expect(screen.queryByTestId('fView-none')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fView-ghost')).not.toBeInTheDocument();
  });

  it('confirms without selecting the option', () => {
    const onChangeMany = renderOpen();

    fireEvent.click(screen.getByTestId('fConfirm-search'));

    expect(mockConfirm).toHaveBeenCalledWith('team', 'search', 'Search');
    expect(onChangeMany).not.toHaveBeenCalled();
    // The list stays open.
    expect(screen.getByTestId('fPanel')).toBeInTheDocument();
  });

  it('opens the flyout from View without selecting the option', async () => {
    const onChangeMany = renderOpen();

    fireEvent.click(screen.getByTestId('fView-payments'));

    expect(mockOpen).toHaveBeenCalledWith({ kind: 'team', id: 'payments' });
    expect(onChangeMany).not.toHaveBeenCalled();
    // The list closes as the flyout opens.
    await waitFor(() => expect(screen.queryByTestId('fPanel')).not.toBeInTheDocument());
  });

  it('still selects when the row itself is clicked', () => {
    const onChangeMany = renderOpen();

    fireEvent.click(screen.getByTestId('fOption-search'));

    expect(onChangeMany).toHaveBeenCalledWith(['search']);
  });

  it('shows no actions without optionActions', () => {
    renderOpen(jest.fn(), 'off');

    expect(screen.queryByTestId('fConfirm-search')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fView-payments')).not.toBeInTheDocument();
  });
});

describe('a dropdown still loading its options', () => {
  const renderEmpty = (isLoading: boolean) => {
    render(
      <EuiProvider>
        <I18nProvider>
          <FilterDropdown
            label="Service"
            multiple
            grouped
            isLoading={isLoading}
            emptyState={{ title: 'No services yet' }}
            values={[]}
            options={[]}
            testSubject="s"
          />
        </I18nProvider>
      </EuiProvider>
    );
    fireEvent.click(screen.getByTestId('s'));
  };

  it('shows the loading state, never the empty state, until the first load completes', () => {
    renderEmpty(true);
    expect(screen.getByTestId('sLoading')).toBeInTheDocument();
    expect(screen.queryByText('No services yet')).not.toBeInTheDocument();
  });

  it('shows the empty state once loaded with nothing to list', () => {
    renderEmpty(false);
    expect(screen.getByText('No services yet')).toBeInTheDocument();
    expect(screen.queryByTestId('sLoading')).not.toBeInTheDocument();
  });
});

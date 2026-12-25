/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import React, { useState } from 'react';

import { renderWithI18n } from '@kbn/test-jest-helpers';

import type { ServiceAccountTableItem } from './service_accounts_table';
import { ServiceAccountsTable } from './service_accounts_table';

describe('ServiceAccountsTable', () => {
  const firstAccount = {
    id: 'kibana/nightshift-relay',
    name: 'nightshift-relay',
    description: 'Executes nightshift workflows',
    roles: ['viewer'],
    enabled: true,
    assumable: true,
    createdBy: {
      type: 'user' as const,
      username: 'operator',
      displayName: 'Night Operator',
    },
    workloadCount: 3,
  };
  const secondAccount = {
    id: 'kibana/incident-responder',
    name: 'incident-responder',
    roles: ['editor'],
    enabled: false,
    assumable: true,
  };

  const renderTable = ({
    isServerless = false,
    hasMore = false,
    hasLoadMoreError = false,
    onDeleteAccount,
    onViewWorkloads,
    serviceAccounts = [firstAccount, secondAccount],
  }: {
    isServerless?: boolean;
    hasMore?: boolean;
    hasLoadMoreError?: boolean;
    onDeleteAccount?: (account: ServiceAccountTableItem) => void;
    onViewWorkloads?: (account: ServiceAccountTableItem) => void;
    serviceAccounts?: ServiceAccountTableItem[];
  } = {}) => {
    const onLoadMore = jest.fn();

    renderWithI18n(
      <EuiProvider>
        <ServiceAccountsTable
          isServerless={isServerless}
          serviceAccounts={serviceAccounts}
          hasMore={hasMore}
          isLoadingMore={false}
          hasLoadMoreError={hasLoadMoreError}
          onLoadMore={onLoadMore}
          onDeleteAccount={onDeleteAccount}
          onViewWorkloads={onViewWorkloads}
        />
      </EuiProvider>
    );

    return { onLoadMore };
  };

  const renderPaginatedTable = () => {
    const accounts = Array.from({ length: 20 }, (_, index) => ({
      ...firstAccount,
      id: `kibana/account-${String(index).padStart(2, '0')}`,
      name: `account-${String(index).padStart(2, '0')}`,
      roles: index === 0 ? ['editor'] : ['viewer'],
    }));
    const TableWithLoadMore = () => {
      const [loadedAccounts, setLoadedAccounts] = useState<ServiceAccountTableItem[]>(accounts);
      return (
        <ServiceAccountsTable
          isServerless={false}
          serviceAccounts={loadedAccounts}
          hasMore={true}
          isLoadingMore={false}
          hasLoadMoreError={false}
          onLoadMore={() => setLoadedAccounts([...accounts, secondAccount])}
        />
      );
    };
    renderWithI18n(
      <EuiProvider>
        <TableWithLoadMore />
      </EuiProvider>
    );
  };

  const openRoleFilter = async () => {
    fireEvent.click(screen.getByLabelText('Role Selection'));
    await screen.findByTestId('euiSelectableList');
  };

  const clickRoleOption = (role: string) =>
    fireEvent.click(within(screen.getByTestId('euiSelectableList')).getByText(role));

  const closeRoleFilter = async () => {
    fireEvent.click(screen.getByLabelText('Role Selection'));
    await waitFor(() => expect(screen.queryByTestId('euiSelectableList')).not.toBeInTheDocument());
  };

  it('renders directory metadata without unavailable follow-up actions', () => {
    renderTable();

    expect(screen.getByText('Executes nightshift workflows')).toBeVisible();
    expect(screen.getByText('viewer')).toBeVisible();
    expect(screen.getByText('Night Operator')).toBeVisible();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('Actions')).not.toBeInTheDocument();
  });

  describe('full name', () => {
    const named = { ...firstAccount, fullName: 'Alpha Relay' };
    const unnamed = secondAccount;
    const columnHeaders = () =>
      screen.getAllByRole('columnheader').map((header) => header.textContent);

    it('shows a Name column before an ID column on Elasticsearch', () => {
      renderTable({ serviceAccounts: [named, unnamed] });

      expect(columnHeaders().slice(0, 2)).toEqual([
        expect.stringContaining('Name'),
        expect.stringContaining('ID'),
      ]);
      expect(screen.queryByRole('columnheader', { name: /Full name/ })).not.toBeInTheDocument();
    });

    it('shows the full name, or a dash when the account has none, and the whole ID', () => {
      renderTable({ serviceAccounts: [named, unnamed] });

      const namedRow = screen.getByText('kibana/nightshift-relay').closest('tr')!;
      expect(within(namedRow).getAllByRole('cell')[0]).toHaveTextContent('Alpha Relay');
      expect(within(namedRow).getByRole('rowheader')).toHaveTextContent('kibana/nightshift-relay');

      const unnamedRow = screen.getByText('kibana/incident-responder').closest('tr')!;
      expect(within(unnamedRow).getAllByRole('cell')[0]).toHaveTextContent('—');
      expect(within(unnamedRow).getByRole('rowheader')).toHaveTextContent(
        'kibana/incident-responder'
      );
    });

    it('shows the namespace of an account that another application created', () => {
      renderTable({
        serviceAccounts: [{ ...named, id: 'other-app/nightshift-relay' }, unnamed],
      });

      const row = screen.getByText('other-app/nightshift-relay').closest('tr')!;
      expect(within(row).getByRole('rowheader')).toHaveTextContent('other-app/nightshift-relay');
      expect(screen.getByText('kibana/incident-responder')).toBeVisible();
    });

    it('sorts by full name in both directions', () => {
      renderTable({
        serviceAccounts: [named, { ...unnamed, fullName: 'Zulu Responder' }],
      });
      const sortButton = within(screen.getByRole('columnheader', { name: /Name/ })).getByRole(
        'button'
      );
      const ascending = ['kibana/nightshift-relay', 'kibana/incident-responder'];

      fireEvent.click(sortButton);
      screen.getAllByRole('rowheader').forEach((header, index) => {
        expect(header).toHaveTextContent(ascending[index]);
      });

      fireEvent.click(sortButton);
      const descending = [...ascending].reverse();
      screen.getAllByRole('rowheader').forEach((header, index) => {
        expect(header).toHaveTextContent(descending[index]);
      });
    });

    it('finds an account by its full name', async () => {
      renderTable({ serviceAccounts: [named, unnamed] });

      fireEvent.change(screen.getByTestId('serviceAccountsSearch'), {
        target: { value: 'Alpha' },
      });

      expect(await screen.findByText('kibana/nightshift-relay')).toBeVisible();
      expect(screen.queryByText('kibana/incident-responder')).not.toBeInTheDocument();
    });

    it('shows a Name column before an ID column on serverless too', () => {
      renderTable({ isServerless: true, serviceAccounts: [named, unnamed] });

      expect(columnHeaders().slice(0, 2)).toEqual([
        expect.stringContaining('Name'),
        expect.stringContaining('ID'),
      ]);
    });

    it('shows the full name and the ID that was assigned on serverless, never a name', () => {
      renderTable({
        isServerless: true,
        serviceAccounts: [
          { ...named, id: 'first-id' },
          { ...unnamed, id: 'second-id' },
        ],
      });

      const namedRow = screen.getByText('Alpha Relay').closest('tr')!;
      expect(within(namedRow).getByRole('rowheader')).toHaveTextContent('Alpha Relay');
      expect(within(namedRow).getAllByRole('cell')[0]).toHaveTextContent('first-id');

      const unnamedRow = screen.getByText('second-id').closest('tr')!;
      expect(within(unnamedRow).getByRole('rowheader')).toHaveTextContent('—');
      expect(screen.queryByText('nightshift-relay')).not.toBeInTheDocument();
      expect(screen.queryByText('incident-responder')).not.toBeInTheDocument();
    });

    it('lists UIAM accounts, which have no name, by their full name in ascending order', () => {
      const uiamAccount = { roles: ['viewer'], enabled: true, assumable: true };
      renderTable({
        isServerless: true,
        serviceAccounts: [
          { ...uiamAccount, id: 'uiam-zulu', name: 'Zulu Responder', fullName: 'Zulu Responder' },
          { ...uiamAccount, id: 'uiam-alpha', name: 'Alpha Relay', fullName: 'Alpha Relay' },
        ],
      });

      expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual([
        'Alpha Relay',
        'Zulu Responder',
      ]);
      expect(
        screen.getAllByRole('row').map((row) => within(row).queryAllByRole('cell')[0]?.textContent)
      ).toEqual([undefined, 'uiam-alpha', 'uiam-zulu']);
    });

    it('sorts UIAM accounts by their ID in both directions', () => {
      const uiamAccount = { roles: ['viewer'], enabled: true, assumable: true };
      renderTable({
        isServerless: true,
        serviceAccounts: [
          { ...uiamAccount, id: 'uiam-b', name: 'Alpha Relay', fullName: 'Alpha Relay' },
          { ...uiamAccount, id: 'uiam-a', name: 'Zulu Responder', fullName: 'Zulu Responder' },
        ],
      });
      const sortButton = within(screen.getByRole('columnheader', { name: /^ID/ })).getByRole(
        'button'
      );

      fireEvent.click(sortButton);
      expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual([
        'Zulu Responder',
        'Alpha Relay',
      ]);

      fireEvent.click(sortButton);
      expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual([
        'Alpha Relay',
        'Zulu Responder',
      ]);
    });

    it('names the account by its full name where a label is announced', () => {
      renderTable({ serviceAccounts: [named], onViewWorkloads: jest.fn() });

      expect(
        screen.getByRole('button', { name: 'View the workloads bound to Alpha Relay' })
      ).toBeVisible();
    });
  });

  it('shows all roles directly when an account has three roles', () => {
    renderTable({
      serviceAccounts: [{ ...firstAccount, roles: ['role-1', 'role-2', 'role-3'] }],
    });

    const displayedRoles = screen.getByTestId('serviceAccountDisplayedRoles');
    expect(within(displayedRoles).getAllByText(/role-/)).toHaveLength(3);
    expect(screen.queryByTestId('serviceAccountMoreRoles')).not.toBeInTheDocument();
  });

  it('keeps a long role list in a scrollable popover', async () => {
    const roles = Array.from({ length: 50 }, (_, index) => `role-${index + 1}`);
    renderTable({ serviceAccounts: [{ ...firstAccount, roles }] });

    const displayedRoles = screen.getByTestId('serviceAccountDisplayedRoles');
    expect(within(displayedRoles).getAllByText(/role-/)).toHaveLength(3);
    const moreRoles = screen.getByTestId('serviceAccountMoreRoles');
    expect(moreRoles).toHaveTextContent('+47 more');
    expect(moreRoles).toHaveAccessibleName('Show all 50 roles for nightshift-relay');
    expect(screen.queryByTestId('serviceAccountAllRoles')).not.toBeInTheDocument();

    fireEvent.click(moreRoles);

    const allRoles = await screen.findByTestId('serviceAccountAllRoles');
    expect(within(allRoles).getAllByText(/role-/)).toHaveLength(50);
    expect(within(allRoles).getByText('role-50')).toBeInTheDocument();
    expect(allRoles).toHaveStyle({ overflowY: 'auto' });
    expect(allRoles).toHaveAccessibleName('Roles for nightshift-relay');
    act(() => allRoles.focus());
    expect(allRoles).toHaveFocus();
  });

  it.each([
    [{ type: 'user' as const, username: 'operator' }, 'operator'],
    [
      {
        type: 'api_key' as const,
        variant: 'stack' as const,
        apiKeyId: 'key-1',
        apiKeyName: 'deploy',
        displayName: 'Night Operator',
      },
      'deploy (Night Operator)',
    ],
    [
      {
        type: 'api_key' as const,
        variant: 'stack' as const,
        apiKeyId: 'key-1',
        displayName: 'ada',
      },
      'API key key-1 (ada)',
    ],
    [
      {
        type: 'api_key' as const,
        variant: 'uiam' as const,
        apiKeyId: 'key-1',
        apiKeyName: 'deploy',
      },
      'deploy',
    ],
    [
      { type: 'service_account' as const, serviceAccountId: 'kibana/automation' },
      'kibana/automation',
    ],
  ])('names the creator %j as %s', (createdBy, label) => {
    renderTable({ serviceAccounts: [{ ...firstAccount, createdBy }] });

    expect(screen.getByText(label)).toBeVisible();
  });

  it('marks only disabled accounts', () => {
    renderTable();

    const disabledBadges = screen.getAllByTestId('serviceAccountDisabledBadge');
    expect(disabledBadges).toHaveLength(1);
    expect(disabledBadges[0].closest('tr')).toHaveTextContent('kibana/incident-responder');
  });

  it('filters accounts by free text', async () => {
    renderTable();

    fireEvent.change(screen.getByTestId('serviceAccountsSearch'), {
      target: { value: 'incident-responder' },
    });

    expect(await screen.findByText('kibana/incident-responder')).toBeVisible();
    expect(screen.queryByText('kibana/nightshift-relay')).not.toBeInTheDocument();
  });

  it('filters accounts by the selected role and restores them when cleared', async () => {
    renderTable();

    await openRoleFilter();
    clickRoleOption('viewer');

    expect(screen.getByText('kibana/nightshift-relay')).toBeVisible();
    expect(screen.queryByText('kibana/incident-responder')).not.toBeInTheDocument();

    clickRoleOption('viewer');

    expect(screen.getByText('kibana/incident-responder')).toBeVisible();
    expect(screen.getByText('kibana/nightshift-relay')).toBeVisible();

    await closeRoleFilter();
  });

  it.each([
    { column: 'Roles', ascending: ['kibana/incident-responder', 'kibana/nightshift-relay'] },
    { column: 'Created by', ascending: ['kibana/nightshift-relay', 'kibana/incident-responder'] },
  ])('sorts accounts by $column in both directions', async ({ column, ascending }) => {
    renderTable();
    const sortButton = within(
      screen.getByRole('columnheader', { name: new RegExp(column) })
    ).getByRole('button');

    fireEvent.click(sortButton);
    screen.getAllByRole('rowheader').forEach((header, index) => {
      expect(header).toHaveTextContent(ascending[index]);
    });

    fireEvent.click(sortButton);
    const descending = [...ascending].reverse();
    screen.getAllByRole('rowheader').forEach((header, index) => {
      expect(header).toHaveTextContent(descending[index]);
    });
  });

  it('explains a workload count that could not be taken on keyboard focus', async () => {
    renderTable();
    const unavailableCount = screen.getByTestId('serviceAccountWorkloadCountUnavailable');

    expect(unavailableCount).toHaveAttribute('tabindex', '0');
    act(() => unavailableCount.focus());

    expect(unavailableCount).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Unable to count the workloads bound to this account.'
    );
  });

  describe('workload counts', () => {
    it('opens the workloads of a bound account from its View link', () => {
      const onViewWorkloads = jest.fn();
      renderTable({ onViewWorkloads });

      expect(screen.getByTestId('serviceAccountWorkloadCount')).toHaveTextContent('3');
      const viewWorkloads = screen.getByTestId('serviceAccountViewWorkloads');
      expect(viewWorkloads).toHaveAccessibleName('View the workloads bound to nightshift-relay');
      fireEvent.click(viewWorkloads);

      expect(onViewWorkloads).toHaveBeenCalledWith(firstAccount);
    });

    it('shows a plain zero, with no View link, for an account with no workloads', () => {
      renderTable({
        onViewWorkloads: jest.fn(),
        serviceAccounts: [{ ...secondAccount, workloadCount: 0 }],
      });

      expect(screen.getByTestId('serviceAccountWorkloadCount')).toHaveTextContent('0');
      expect(screen.queryByTestId('serviceAccountViewWorkloads')).toBeNull();
    });

    it('shows no View link when viewing is not offered', () => {
      renderTable();

      expect(screen.queryByTestId('serviceAccountViewWorkloads')).not.toBeInTheDocument();
    });
  });

  it('loads the next cursor page on demand', async () => {
    const { onLoadMore } = renderTable({ hasMore: true });

    expect(
      screen.getByText('Search and filters currently include 2 loaded accounts.')
    ).toBeVisible();
    fireEvent.click(screen.getByTestId('serviceAccountsLoadMore'));

    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('keeps the current page after loading more accounts', async () => {
    renderPaginatedTable();

    fireEvent.click(screen.getByTestId('pagination-button-next'));
    expect(screen.getByText('kibana/account-10')).toBeVisible();
    expect(screen.queryByText('kibana/account-00')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('serviceAccountsLoadMore'));
    expect(screen.getByText('kibana/account-10')).toBeVisible();
    expect(screen.queryByText('kibana/account-00')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pagination-button-next'));
    expect(screen.getByText('kibana/incident-responder')).toBeVisible();
  });

  it('resets the page when searching from a later page', async () => {
    renderPaginatedTable();

    fireEvent.click(screen.getByTestId('pagination-button-next'));
    fireEvent.change(screen.getByTestId('serviceAccountsSearch'), {
      target: { value: 'account-00' },
    });

    expect(await screen.findByText('kibana/account-00')).toBeVisible();
    expect(screen.queryByText('kibana/account-10')).not.toBeInTheDocument();
  });

  it('resets the page when filtering by role from a later page', async () => {
    renderPaginatedTable();

    fireEvent.click(screen.getByTestId('pagination-button-next'));
    await openRoleFilter();
    clickRoleOption('editor');

    expect(screen.getByText('kibana/account-00')).toBeVisible();
    expect(screen.queryByText('kibana/account-10')).not.toBeInTheDocument();

    await closeRoleFilter();
  });

  it('offers to retry when loading the next cursor page fails', () => {
    renderTable({ hasLoadMoreError: true });

    expect(screen.getByText('Unable to load more service accounts.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  it('starts deleting the account from its row', () => {
    const onDeleteAccount = jest.fn();
    renderTable({ onDeleteAccount });

    const [firstRowDelete] = screen.getAllByTestId('serviceAccountsDeleteAction');
    fireEvent.click(firstRowDelete);

    expect(onDeleteAccount).toHaveBeenCalledTimes(1);
    expect(onDeleteAccount.mock.calls[0][0]).toMatchObject({ id: expect.any(String) });
  });

  it('offers no row actions unless deleting is allowed', () => {
    renderTable();

    expect(screen.queryByTestId('serviceAccountsDeleteAction')).not.toBeInTheDocument();
    expect(screen.queryByText('Actions')).not.toBeInTheDocument();
  });
});

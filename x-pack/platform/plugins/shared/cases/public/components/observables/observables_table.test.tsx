/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForEuiPopoverOpen } from '@elastic/eui/es/test/rtl';
import { OBSERVABLE_TYPE_IPV4 } from '../../../common/constants';
import { mockCase, mockObservables } from '../../containers/mock';
import { ObservablesTable, type ObservablesTableProps } from './observables_table';
import { createObservablesListMock } from './use_observables_list.mock';
import { licensingMock } from '@kbn/licensing-plugin/public/mocks';
import { readCasesPermissions, renderWithTestingProviders } from '../../common/mock';

// Partial mock: keep createCaseWorkflowFilter / createCaseWorkflowComparator / useRunCaseWorkflow
// real; only pin useCanRunCaseWorkflow so we don't need to wire up its four dependencies.
jest.mock('../workflows/use_run_case_workflow', () => ({
  ...jest.requireActual('../workflows/use_run_case_workflow'),
  useCanRunCaseWorkflow: jest.fn(),
}));

describe('ObservablesTable', () => {
  const { useCanRunCaseWorkflow } = jest.requireMock('../workflows/use_run_case_workflow');

  const renderTable = (overrides: Partial<ObservablesTableProps> = {}) =>
    renderWithTestingProviders(
      <ObservablesTable
        caseData={mockCase}
        list={createObservablesListMock()}
        onExtractObservablesChanged={jest.fn()}
        {...overrides}
      />
    );

  beforeEach(() => {
    jest.clearAllMocks();
    // Default: workflow runs disabled (mirrors a read-only user or feature-off state).
    (useCanRunCaseWorkflow as jest.Mock).mockReturnValue(false);
  });

  it('renders the page of observables and the matches of every page', () => {
    renderTable({ list: createObservablesListMock({ total: 120, isFiltered: true }) });

    expect(screen.getByTestId('cases-observables-table')).toBeInTheDocument();
    expect(screen.getByText('Showing 120 observables')).toBeInTheDocument();
    expect(screen.getByText('127.0.0.1')).toBeInTheDocument();
    expect(screen.getByText('10.0.0.1')).toBeInTheDocument();
    expect(screen.getByText('Name')).toBeInTheDocument();
  });

  describe('observables limit', () => {
    const platinumLicense = licensingMock.createLicense({ license: { type: 'platinum' } });

    const renderCase = (totalObservables: number) =>
      renderWithTestingProviders(
        <ObservablesTable
          caseData={{ ...mockCase, totalObservables }}
          list={createObservablesListMock()}
          onExtractObservablesChanged={jest.fn()}
        />,
        { wrapperProps: { license: platinumLicense } }
      );

    it('does not warn below 90% of the limit', () => {
      renderCase(44);

      expect(screen.queryByTestId('cases-observables-limit-near')).not.toBeInTheDocument();
      expect(screen.queryByTestId('cases-observables-limit-reached')).not.toBeInTheDocument();
      expect(screen.getByTestId('cases-observables-limit-usage')).toHaveTextContent(
        '44 of 50 observables'
      );
    });

    it('says when the case is near the limit', () => {
      renderCase(45);

      expect(screen.getByTestId('cases-observables-limit-near')).toHaveTextContent(
        'This case holds 45 of 50 observables'
      );
      expect(screen.getByTestId('cases-observables-add')).toBeEnabled();
    });

    it('says when the case is at the limit and disables the add button', () => {
      renderCase(50);

      expect(screen.getByTestId('cases-observables-limit-reached')).toHaveTextContent(
        'This case holds the maximum of 50 observables'
      );
      expect(screen.getByTestId('cases-observables-add')).toBeDisabled();
      expect(screen.getByTestId('cases-observables-add')).toHaveAttribute(
        'title',
        'This case holds the maximum of 50 observables'
      );
    });
  });

  it('renders a loading indicator until the first page loads', () => {
    renderTable({ list: createObservablesListMock({ isLoading: true }) });

    expect(screen.queryByTestId('cases-observables-table')).not.toBeInTheDocument();
    expect(screen.getByTestId('cases-observables-table-loading')).toBeInTheDocument();
  });

  it('labels an observable whose type was deleted', () => {
    renderTable({
      list: createObservablesListMock({
        observables: [{ ...mockObservables[0], typeKey: 'a-deleted-custom-type' }],
        total: 1,
      }),
    });

    expect(screen.getByTestId('cases-observables-table-deleted-type')).toHaveTextContent(
      'Deleted type'
    );
  });

  it('asks the server for the sort of a clicked column', async () => {
    const list = createObservablesListMock();
    renderTable({ list });

    await userEvent.click(screen.getByRole('button', { name: 'Name' }));

    expect(list.setSort).toHaveBeenCalledWith({ field: 'value', direction: 'asc' });
  });

  it('filters by the observable types chosen in the type filter', async () => {
    const list = createObservablesListMock();
    renderTable({ list });

    await userEvent.click(screen.getByTestId('cases-observables-type-filter-button'));
    await waitForEuiPopoverOpen();
    await userEvent.click(
      within(screen.getByTestId('cases-observables-type-filter-panel')).getByText(
        OBSERVABLE_TYPE_IPV4.label
      )
    );

    expect(list.setSelectedTypeKeys).toHaveBeenCalledWith([OBSERVABLE_TYPE_IPV4.key]);
  });

  it('shows an error when the page could not be loaded', () => {
    renderTable({ list: createObservablesListMock({ observables: [], total: 0, isError: true }) });

    expect(
      screen.getByText("We couldn't load the observables. Select Refresh to try again.")
    ).toBeInTheDocument();
  });

  it('offers to add an observable when the case has none', () => {
    renderTable({ list: createObservablesListMock({ observables: [], total: 0 }) });

    expect(screen.getByTestId('cases-observables-table-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('cases-observables-table-pagination')).not.toBeInTheDocument();
  });

  it('says when no observable matches the chosen types', () => {
    renderTable({
      list: createObservablesListMock({
        observables: [],
        total: 0,
        selectedTypeKeys: [OBSERVABLE_TYPE_IPV4.key],
      }),
    });

    expect(screen.getByText('No observables match the selected types')).toBeInTheDocument();
    expect(screen.queryByTestId('cases-observables-table-empty')).not.toBeInTheDocument();
  });

  it('keeps the way back when a later page fails to load', async () => {
    const list = createObservablesListMock({
      observables: [],
      total: 0,
      isError: true,
      pageIndex: 1,
      hasPreviousPage: true,
    });
    renderTable({ list });

    await userEvent.click(screen.getByTestId('cases-observables-table-previous-page'));

    expect(list.goToPreviousPage).toHaveBeenCalled();
  });

  it('moves to the next page', async () => {
    const list = createObservablesListMock({ total: 120, hasNextPage: true });
    renderTable({ list });

    await userEvent.click(screen.getByTestId('cases-observables-table-next-page'));

    expect(list.goToNextPage).toHaveBeenCalled();
  });

  describe('row selection gating', () => {
    it('shows selection checkboxes when the user can run workflows', () => {
      (useCanRunCaseWorkflow as jest.Mock).mockReturnValue(true);
      renderTable();
      // The table adds a checkbox for each row plus one "select all" header checkbox.
      expect(screen.getAllByRole('checkbox')).toHaveLength(mockObservables.length + 1);
    });

    it('does not show selection checkboxes for read-only users', () => {
      (useCanRunCaseWorkflow as jest.Mock).mockReturnValue(false);
      renderWithTestingProviders(
        <ObservablesTable
          caseData={mockCase}
          list={createObservablesListMock()}
          onExtractObservablesChanged={jest.fn()}
        />,
        { wrapperProps: { permissions: readCasesPermissions() } }
      );
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    });

    it('shows selection checkboxes when the user can update the case', () => {
      (useCanRunCaseWorkflow as jest.Mock).mockReturnValue(false);
      renderTable();
      expect(screen.getAllByRole('checkbox')).toHaveLength(mockObservables.length + 1);
    });

    it('surfaces the bulk-actions bar after selecting a row', async () => {
      (useCanRunCaseWorkflow as jest.Mock).mockReturnValue(true);
      renderTable();

      // Click the first row checkbox (index 0 is the "select all" header checkbox).
      const checkboxes = screen.getAllByRole('checkbox');
      await userEvent.click(checkboxes[1]);

      expect(await screen.findByTestId('cases-observables-selected-count')).toBeInTheDocument();
    });

    it('does not keep a selection on another page', async () => {
      (useCanRunCaseWorkflow as jest.Mock).mockReturnValue(true);
      const [firstObservable, secondObservable] = mockObservables;
      const props = {
        caseData: mockCase,
        onExtractObservablesChanged: jest.fn(),
      };
      const { rerender } = renderWithTestingProviders(
        <ObservablesTable {...props} list={createObservablesListMock()} />
      );

      await userEvent.click(screen.getAllByRole('checkbox')[1]);
      expect(await screen.findByTestId('cases-observables-selected-count')).toBeInTheDocument();

      rerender(
        <ObservablesTable
          {...props}
          list={createObservablesListMock({ observables: [secondObservable], pageIndex: 1 })}
        />
      );
      expect(screen.queryByTestId('cases-observables-selected-count')).not.toBeInTheDocument();

      rerender(
        <ObservablesTable
          {...props}
          list={createObservablesListMock({ observables: [firstObservable, secondObservable] })}
        />
      );
      expect(screen.queryByTestId('cases-observables-selected-count')).not.toBeInTheDocument();
      expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0);
    });
  });
});

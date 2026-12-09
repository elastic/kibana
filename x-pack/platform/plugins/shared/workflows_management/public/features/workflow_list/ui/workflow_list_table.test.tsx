/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { useState } from 'react';
import type { WorkflowListItemDto } from '@kbn/workflows';
import type { WorkflowListTableProps } from './workflow_list_table';
import { WorkflowListTable } from './workflow_list_table';
import { TestProvider } from '../../../shared/mocks/test_providers';
import { useGetFormattedDateTime } from '../../../shared/ui/use_formatted_date';

jest.mock('../../../shared/ui/use_formatted_date', () => {
  const actual = jest.requireActual('../../../shared/ui/use_formatted_date');
  return { ...actual, useGetFormattedDateTime: jest.fn(actual.useGetFormattedDateTime) };
});

const euiTableWidthWarning = 'Detected not recommended unit';

const ROW_COUNT = 25;

const createItem = (index: number): WorkflowListItemDto =>
  ({
    id: `workflow-${index}`,
    name: `Workflow ${index}`,
    description: '',
    enabled: true,
    valid: true,
    createdAt: new Date('2025-01-01T00:00:00Z'),
    lastUpdatedAt: new Date('2025-01-01T00:00:00Z'),
    createdBy: 'elastic',
    lastUpdatedBy: 'elastic',
    definition: {
      version: '1',
      name: `Workflow ${index}`,
      enabled: true,
      tags: ['a'],
      triggers: [{ type: 'manual' }],
      steps: [],
    },
    history: [],
  }) as unknown as WorkflowListItemDto;

const items = Array.from({ length: ROW_COUNT }, (_, index) => createItem(index));

const noop = jest.fn();

const SelectableTable = (overrides: Partial<WorkflowListTableProps>) => {
  const [selectedItems, setSelectedItems] = useState<WorkflowListItemDto[]>([]);
  return (
    <WorkflowListTable
      items={items}
      page={1}
      size={ROW_COUNT}
      total={ROW_COUNT}
      selectedItems={selectedItems}
      onSelectionChange={setSelectedItems}
      onPageChange={noop}
      onToggleWorkflow={noop}
      onDeleteWorkflow={noop}
      onCloneWorkflow={noop}
      onExportWorkflow={noop}
      onRequestRun={noop}
      onEditWorkflow={noop}
      canCreateWorkflow
      canReadWorkflow
      canReadWorkflowExecution
      canUpdateWorkflow
      canDeleteWorkflow
      canExecuteWorkflow
      {...overrides}
    />
  );
};

describe('WorkflowListTable', () => {
  let consoleWarnSpy: jest.SpyInstance;

  // The columns use `%` widths, for which EUI warns once per cell per render in dev builds.
  beforeAll(() => {
    const originalConsoleWarn = globalThis.console.warn.bind(globalThis.console);

    consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation((...args) => {
      if (typeof args[0] === 'string' && args[0].includes(euiTableWidthWarning)) return;

      originalConsoleWarn(...args);
    });
  });

  afterAll(() => {
    consoleWarnSpy.mockRestore();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    global.ResizeObserver = jest.fn().mockImplementation(() => ({
      observe: jest.fn(),
      disconnect: jest.fn(),
      unobserve: jest.fn(),
    }));
  });

  it('selects every row when the header checkbox is clicked', async () => {
    const user = userEvent.setup();
    render(<SelectableTable />, { wrapper: TestProvider });

    await user.click(screen.getByRole('checkbox', { name: 'Select all rows' }));

    const rowCheckboxes = screen.getAllByRole('checkbox', { name: /^Select row/ });
    expect(rowCheckboxes).toHaveLength(ROW_COUNT);
    rowCheckboxes.forEach((checkbox) => expect(checkbox).toBeChecked());
  });

  // `EuiBasicTable` re-runs every column `render` on a selection change. The cells must bail out,
  // otherwise per-row work is repeated for every row on every click. `WorkflowTriggersAndSteps`
  // calls `useGetFormattedDateTime` on each of its renders, so that call count tracks them.
  it('does not re-render the row cells when only the selection changes', async () => {
    const user = userEvent.setup();
    render(<SelectableTable />, { wrapper: TestProvider });
    const renderCountAfterMount = (useGetFormattedDateTime as jest.Mock).mock.calls.length;
    expect(renderCountAfterMount).toBeGreaterThanOrEqual(ROW_COUNT);

    await user.click(screen.getByRole('checkbox', { name: 'Select all rows' }));
    await user.click(screen.getByRole('checkbox', { name: 'Deselect rows' }));

    expect(useGetFormattedDateTime).toHaveBeenCalledTimes(renderCountAfterMount);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID } from '@kbn/workflows/common/constants';
import { WorkflowExecutionsPage } from './executions_page';
import { EXECUTION_TABLE_DEFAULT_PAGE_SIZE } from './workflow_executions_page_constants';
import { createStartServicesMock } from '../../mocks';
import { getTestProvider } from '../../shared/mocks/test_providers';

jest.mock('../../shared/ui/filter_controls', () => ({
  FilterControls: () => <div data-test-subj="filterControlsStub" />,
}));

jest.mock('./workflow_executions_data_grid', () => ({
  WorkflowExecutionsDataGrid: () => <div data-test-subj="workflowExecutionsDataGridStub" />,
}));

jest.mock('./workflow_execution_detail_flyout', () => ({
  WorkflowExecutionDetailFlyout: ({ executionId }: { executionId: string }) => (
    <div data-test-subj="workflowExecutionFlyout">{executionId}</div>
  ),
}));

const mockSetSelectedExecution = jest.fn();
const mockUseWorkflowUrlState = jest.fn(() => ({
  selectedExecutionId: undefined as string | undefined,
  setSelectedExecution: mockSetSelectedExecution,
}));
jest.mock('../../hooks/use_workflow_url_state', () => ({
  useWorkflowUrlState: () => mockUseWorkflowUrlState(),
}));

describe('WorkflowExecutionsPage', () => {
  const renderPage = () => {
    const services = createStartServicesMock();
    services.spaces.getActiveSpace = jest.fn().mockResolvedValue({ id: 'default' });
    const SearchBarStub = () => <div data-test-subj="searchBarStub" />;
    services.unifiedSearch.ui.SearchBar = SearchBarStub;
    jest.mocked(services.http.get).mockResolvedValue({
      results: [],
      page: 1,
      size: EXECUTION_TABLE_DEFAULT_PAGE_SIZE,
      total: 0,
    });

    render(<WorkflowExecutionsPage />, { wrapper: getTestProvider({ services }) });

    return services;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseWorkflowUrlState.mockReturnValue({
      selectedExecutionId: undefined,
      setSelectedExecution: mockSetSelectedExecution,
    });
  });

  it('renders the executions page with search, filters, and table', async () => {
    renderPage();

    expect(screen.getByTestId('workflowExecutionsPage')).toBeInTheDocument();
    expect(screen.getByTestId('workflowExecutionsExperimentalBadge')).toBeInTheDocument();
    expect(screen.getByTestId('workflowExecutionsPageContent')).toBeInTheDocument();
    expect(
      screen.queryByText('Browse and filter workflow executions across your space.')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('searchBarStub')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('workflowExecutionsFilters')).toBeInTheDocument();
    });
    expect(screen.getByTestId('filterControlsStub')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('workflowExecutionsTableEmpty')).toBeInTheDocument();
    });
  });

  it('opens execution flyout when executionId is present in the URL', async () => {
    mockUseWorkflowUrlState.mockReturnValue({
      selectedExecutionId: 'exec-1',
      setSelectedExecution: mockSetSelectedExecution,
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId('workflowExecutionsPageContent')).toBeInTheDocument();
    });
    expect(screen.getByTestId('workflowExecutionFlyout')).toHaveTextContent('exec-1');
    expect(mockSetSelectedExecution).not.toHaveBeenCalled();
  });

  it('clears the selected execution on the first Run as mode filter change', async () => {
    mockUseWorkflowUrlState.mockReturnValue({
      selectedExecutionId: 'exec-1',
      setSelectedExecution: mockSetSelectedExecution,
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId('workflowExecutionsRunAsModeFilter')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('workflowExecutionsRunAsModeFilter'), {
      target: { value: 'initiator' },
    });

    expect(mockSetSelectedExecution).toHaveBeenCalledWith(null, { replace: true });
  });

  it('omits executor fields from the SearchBar data view when workflows:ui:showExecutor is false', async () => {
    const services = createStartServicesMock();
    services.spaces.getActiveSpace = jest.fn().mockResolvedValue({ id: 'default' });
    services.settings.client.get.mockImplementation(((key: string, defaultValue?: unknown) =>
      key === WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID ? false : defaultValue) as any);
    let receivedFieldNames: string[] = [];
    services.unifiedSearch.ui.SearchBar = ({ indexPatterns }: any) => {
      receivedFieldNames = Object.keys(indexPatterns?.[0]?.fields?.toSpec?.() ?? {});
      return <div data-test-subj="searchBarStub" />;
    };
    jest.mocked(services.http.get).mockResolvedValue({
      results: [],
      page: 1,
      size: EXECUTION_TABLE_DEFAULT_PAGE_SIZE,
      total: 0,
    });

    render(<WorkflowExecutionsPage />, { wrapper: getTestProvider({ services }) });

    await waitFor(() => {
      expect(screen.getByTestId('searchBarStub')).toBeInTheDocument();
    });
    expect(receivedFieldNames).not.toContain('executedBy');
    expect(receivedFieldNames).not.toContain('executedByUser.name');
    expect(receivedFieldNames).not.toContain('effectiveIdentity.profileUid');
    expect(receivedFieldNames).toContain('effectiveIdentity.mode');
  });
});

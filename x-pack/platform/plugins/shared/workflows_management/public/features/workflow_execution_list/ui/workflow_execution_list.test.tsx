/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { ExecutionStatus, ExecutionType, type WorkflowExecutionListDto } from '@kbn/workflows';
import { WorkflowExecutionList, type WorkflowExecutionListProps } from './workflow_execution_list';
import { createStartServicesMock, type StartServicesMock } from '../../../mocks';
import { getTestProvider } from '../../../shared/mocks/test_providers';

let capturedRanAsOptions: Array<{ value: string; text: string }> = [];
jest.mock('./workflow_execution_list_filters', () => ({
  ExecutionListFilters: ({
    ranAsOptions = [],
  }: {
    ranAsOptions?: Array<{ value: string; text: string }>;
  }) => {
    capturedRanAsOptions = ranAsOptions;
    return <div data-test-subj="executionListFilters">{'Filters'}</div>;
  },
}));

describe('WorkflowExecutionList', () => {
  const defaultFilters = {
    statuses: [],
    executionTypes: [],
    executedBy: [],
  };

  const mockExecutions: WorkflowExecutionListDto = {
    results: [
      {
        id: 'exec-1',
        spaceId: 'default',
        status: ExecutionStatus.COMPLETED,
        isTestRun: false,
        startedAt: '2024-01-01T10:00:00Z',
        finishedAt: '2024-01-01T10:01:00Z',
        error: null,
        duration: 60000,
        workflowId: 'wf-1',
        workflowName: 'Test Workflow',
        executedBy: 'user1',
        triggeredBy: 'manual',
      },
      {
        id: 'exec-2',
        spaceId: 'default',
        status: ExecutionStatus.FAILED,
        isTestRun: true,
        startedAt: '2024-01-01T11:00:00Z',
        finishedAt: '2024-01-01T11:00:30Z',
        error: null,
        duration: 30000,
        workflowId: 'wf-1',
        workflowName: 'Test Workflow',
        executedBy: 'user2',
        triggeredBy: 'scheduled',
      },
    ],
    page: 1,
    size: 100,
    total: 2,
  };

  const defaultProps: WorkflowExecutionListProps = {
    executions: mockExecutions,
    filters: defaultFilters,
    onFiltersChange: jest.fn(),
    isInitialLoading: false,
    isLoadingMore: false,
    error: null,
    onExecutionClick: jest.fn(),
    selectedId: null,
    lastViewedId: null,
    setPaginationObserver: jest.fn(),
    canCancel: true,
    isCancelInProgress: false,
    onConfirmCancel: jest.fn().mockResolvedValue(undefined),
    hasNextPage: false,
  };

  const renderComponent = (
    overrides: Partial<WorkflowExecutionListProps> = {},
    services: StartServicesMock = createStartServicesMock()
  ) => {
    return render(<WorkflowExecutionList {...defaultProps} {...overrides} />, {
      wrapper: getTestProvider({ services }),
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the execution history title', () => {
    renderComponent();
    expect(screen.getByText('Execution history')).toBeInTheDocument();
  });

  it('hides the execution name column when runs do not use execution names', () => {
    renderComponent();
    expect(screen.queryByRole('columnheader', { name: 'Execution name' })).not.toBeInTheDocument();
  });

  it('shows the execution name column when an execution has a name', () => {
    renderComponent({
      executions: {
        ...mockExecutions,
        hasNamedExecution: true,
        results: [{ ...mockExecutions.results[0], runName: 'Deploy staging' }],
      },
    });
    expect(screen.getByRole('columnheader', { name: 'Execution name' })).toBeInTheDocument();
    expect(screen.getByText('Deploy staging')).toBeInTheDocument();
  });

  it('shows the execution name column when an unloaded run has a name', () => {
    renderComponent({
      executions: {
        ...mockExecutions,
        hasNamedExecution: true,
      },
    });
    expect(screen.getByRole('columnheader', { name: 'Execution name' })).toBeInTheDocument();
  });

  it('renders the container with the data-test-subj attribute', () => {
    renderComponent();
    expect(screen.getByTestId('workflowExecutionList')).toBeInTheDocument();
  });

  describe('loading state', () => {
    it('shows loading spinner when isInitialLoading is true', () => {
      renderComponent({ isInitialLoading: true });
      expect(screen.getByText('Loading executions...')).toBeInTheDocument();
    });

    it('does not render execution items when loading', () => {
      renderComponent({ isInitialLoading: true });
      expect(screen.queryAllByTestId('workflowExecutionListItem')).toHaveLength(0);
    });
  });

  describe('error state', () => {
    it('shows error message when error is provided', () => {
      renderComponent({ error: new Error('Something went wrong') });
      expect(screen.getByText('Error loading workflow executions')).toBeInTheDocument();
      expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    });
  });

  describe('empty state', () => {
    it('shows empty state when executions is null', () => {
      renderComponent({ executions: null });
      expect(screen.getByText('No executions found')).toBeInTheDocument();
      expect(screen.getByText('Workflow has not been executed yet.')).toBeInTheDocument();
    });

    it('shows empty state when executions results are empty', () => {
      renderComponent({
        executions: { results: [], page: 1, size: 100, total: 0 },
      });
      expect(screen.getByText('No executions found')).toBeInTheDocument();
    });

    it.each([
      { statuses: [ExecutionStatus.FAILED] },
      { executionTypes: [ExecutionType.TEST] },
      { runName: 'deploy' },
    ])('says that no executions match the active filters: %j', (activeFilter) => {
      renderComponent({
        executions: { results: [], page: 1, size: 100, total: 0 },
        filters: { ...defaultFilters, ...activeFilter },
      });
      expect(screen.getByText('No executions match the filters.')).toBeInTheDocument();
      expect(screen.queryByText('Workflow has not been executed yet.')).not.toBeInTheDocument();
    });

    it('ignores a blank execution name filter', () => {
      renderComponent({
        executions: { results: [], page: 1, size: 100, total: 0 },
        filters: { ...defaultFilters, runName: '   ' },
      });
      expect(screen.getByText('Workflow has not been executed yet.')).toBeInTheDocument();
    });
  });

  describe('with execution data', () => {
    it('displays the recorded mode even when the username is the same', () => {
      const user = {
        type: 'user',
        realm: 'native',
        username: 'Alice',
        profileUid: 'u_alice',
      } as const;
      renderComponent({
        showExecutor: true,
        executions: {
          ...mockExecutions,
          results: [
            {
              ...mockExecutions.results[0],
              executedBy: 'bob',
              effectiveIdentity: { ...user, mode: 'owner' },
            },
            {
              ...mockExecutions.results[1],
              executedBy: undefined,
              effectiveIdentity: { ...user, mode: 'owner' },
            },
            {
              ...mockExecutions.results[0],
              id: 'exec-3',
              executedBy: 'Alice',
              effectiveIdentity: { ...user, mode: 'initiator' },
            },
          ],
        },
      });
      expect(screen.getByText('Started by')).toBeInTheDocument();
      expect(screen.getByText('Schedule')).toBeInTheDocument();
      expect(screen.getAllByText('Alice (Owner)')).toHaveLength(2);
      expect(screen.getByText('Alice (Initiator)')).toBeInTheDocument();
      expect(screen.queryByText(/u_alice/)).not.toBeInTheDocument();
    });

    it('omits raw profile UIDs from Ran as filter options and disambiguates duplicate usernames by realm', () => {
      renderComponent({
        showExecutor: true,
        executions: {
          ...mockExecutions,
          results: [
            {
              ...mockExecutions.results[0],
              id: 'exec-1',
              effectiveIdentity: {
                type: 'user',
                mode: 'owner',
                username: 'Alice',
                realm: 'native',
                profileUid: 'u_alice_1',
              },
            },
            {
              ...mockExecutions.results[1],
              id: 'exec-2',
              effectiveIdentity: {
                type: 'user',
                mode: 'initiator',
                username: 'Alice',
                realm: 'saml',
                profileUid: 'u_alice_2',
              },
            },
          ],
        },
      });

      const optionTexts = capturedRanAsOptions.map((option) => option.text);
      expect(optionTexts).toContain('Alice (native)');
      expect(optionTexts).toContain('Alice (saml)');
      expect(optionTexts.join(' ')).not.toContain('u_alice');
    });

    it('renders a non-responsive four-column table of execution rows', () => {
      renderComponent();
      const table = screen.getByTestId('workflowExecutionListTable');
      expect(table).toBeInTheDocument();
      expect(
        screen.queryByRole('columnheader', { name: 'Execution name' })
      ).not.toBeInTheDocument();
      expect(screen.getByText('Status')).toBeInTheDocument();
      expect(screen.getByText('Started')).toBeInTheDocument();
      expect(screen.getByText('Started by')).toBeInTheDocument();
      expect(screen.getByText('Duration')).toBeInTheDocument();
      expect(screen.getAllByTestId('workflowExecutionListItem')).toHaveLength(2);
    });

    it('calls onExecutionClick when an execution row is clicked', () => {
      const onExecutionClick = jest.fn();
      renderComponent({ onExecutionClick });
      const items = screen.getAllByTestId('workflowExecutionListItem');
      fireEvent.click(items[0]);
      expect(onExecutionClick).toHaveBeenCalledWith('exec-1');
    });

    it('marks the selected execution item', () => {
      renderComponent({ selectedId: 'exec-1' });
      const items = screen.getAllByTestId('workflowExecutionListItem');
      expect(items[0]).toHaveAttribute('data-selected', 'true');
      expect(items[1]).toHaveAttribute('data-selected', 'false');
    });

    it('shows unresolved executor labels on ESS', () => {
      const services = createStartServicesMock();
      services.cloud.isCloudEnabled = true;
      services.cloud.isServerlessEnabled = false;

      renderComponent({ showExecutor: true }, services);

      expect(screen.getAllByTestId('workflowExecutionListItem')[0]).toHaveAttribute(
        'data-executed-by-label',
        'user1'
      );
    });

    it('shows the executor name resolved by the server without a client profile lookup', () => {
      const services = createStartServicesMock();
      const [first, second] = mockExecutions.results;

      renderComponent(
        {
          showExecutor: true,
          executions: {
            ...mockExecutions,
            results: [
              {
                ...first,
                executedByProfile: {
                  uid: 'user1',
                  enabled: true,
                  user: { username: 'jdoe', full_name: 'Jane Doe' },
                  data: {},
                },
              },
              second,
            ],
          },
        },
        services
      );

      expect(
        within(screen.getAllByTestId('workflowExecutionListItem')[0]).getByText('Jane Doe')
      ).toBeInTheDocument();
      expect(services.userProfile.bulkGet).not.toHaveBeenCalled();
    });

    it('hides unresolved profile UIDs on Serverless', () => {
      const services = createStartServicesMock();
      services.cloud.isCloudEnabled = true;
      services.cloud.isServerlessEnabled = true;
      const profileUid = 'u_mGBROF_q5bm_A5E_0';

      renderComponent(
        {
          showExecutor: true,
          executions: {
            ...mockExecutions,
            results: [
              { ...mockExecutions.results[0], executedBy: profileUid },
              mockExecutions.results[1],
            ],
          },
        },
        services
      );

      expect(screen.getAllByTestId('workflowExecutionListItem')[0]).not.toHaveAttribute(
        'data-executed-by-label'
      );
    });

    it('shows a service account id on Serverless', () => {
      const services = createStartServicesMock();
      services.cloud.isCloudEnabled = true;
      services.cloud.isServerlessEnabled = true;
      const serviceAccountId = 'sa-nightshift-relay';

      renderComponent(
        {
          showExecutor: true,
          executions: {
            ...mockExecutions,
            results: [
              { ...mockExecutions.results[0], executedBy: serviceAccountId },
              mockExecutions.results[1],
            ],
          },
        },
        services
      );

      expect(screen.getAllByTestId('workflowExecutionListItem')[0]).toHaveAttribute(
        'data-executed-by-label',
        serviceAccountId
      );
    });

    it('shows a test-run flask on test executions', () => {
      renderComponent();
      expect(screen.getByLabelText('Test run')).toBeInTheDocument();
    });
  });

  describe('loading more indicator', () => {
    it('shows loading spinner when loading more items', () => {
      const { container } = renderComponent({ isLoadingMore: true });
      const items = screen.getAllByTestId('workflowExecutionListItem');
      expect(items).toHaveLength(2);
      expect(container.querySelector('.euiLoadingSpinner')).toBeInTheDocument();
    });

    it('does not show loading more spinner when not loading more', () => {
      renderComponent({ isLoadingMore: false });
      const items = screen.getAllByTestId('workflowExecutionListItem');
      expect(items).toHaveLength(2);
    });
  });

  describe('filters', () => {
    it('renders the execution list filters', () => {
      renderComponent();
      expect(screen.getByTestId('executionListFilters')).toBeInTheDocument();
    });
  });

  describe('pagination observer', () => {
    it('calls setPaginationObserver for the last execution item', () => {
      const setPaginationObserver = jest.fn();
      renderComponent({ setPaginationObserver });
      expect(setPaginationObserver).toHaveBeenCalled();
    });
  });

  describe('startedAt date handling', () => {
    it('passes through a valid ISO startedAt string', () => {
      renderComponent();
      const items = screen.getAllByTestId('workflowExecutionListItem');
      expect(items[0]).toHaveAttribute('data-started-at', '2024-01-01T10:00:00Z');
    });

    it('passes null when startedAt is an empty string', () => {
      const withEmptyStartedAt: WorkflowExecutionListDto = {
        results: [
          {
            id: 'exec-empty',
            spaceId: 'default',
            status: ExecutionStatus.PENDING,
            isTestRun: false,
            startedAt: '',
            finishedAt: '',
            error: null,
            duration: null,
            workflowId: 'wf-1',
            workflowName: 'Test Workflow',
          },
        ],
        page: 1,
        size: 100,
        total: 1,
      };
      renderComponent({ executions: withEmptyStartedAt });
      const items = screen.getAllByTestId('workflowExecutionListItem');
      expect(items[0]).toHaveAttribute('data-started-at', 'null');
    });
  });

  describe('footer cancel non-terminal', () => {
    it('hides footer cancel when all loaded executions are terminal', () => {
      renderComponent();
      expect(screen.queryByTestId('workflowExecutionListFooter')).not.toBeInTheDocument();
    });

    it('enables footer cancel when a non-terminal execution is loaded', () => {
      const withRunning: WorkflowExecutionListDto = {
        ...mockExecutions,
        results: [
          {
            id: 'exec-running',
            spaceId: 'default',
            status: ExecutionStatus.RUNNING,
            isTestRun: false,
            startedAt: '2024-01-01T12:00:00Z',
            finishedAt: '2024-01-01T12:00:00Z',
            error: null,
            duration: 1000,
            workflowId: 'wf-1',
            workflowName: 'Test Workflow',
            executedBy: 'user1',
            triggeredBy: 'manual',
          },
        ],
        total: 1,
      };
      renderComponent({ executions: withRunning });
      expect(screen.getByTestId('workflowExecutionListFooter')).toBeInTheDocument();
      expect(screen.getByTestId('cancelAllActiveExecutionsButton')).not.toBeDisabled();
    });

    it('opens confirm modal and calls onConfirmCancel when confirmed', async () => {
      const onConfirmCancel = jest.fn().mockResolvedValue(undefined);
      const withRunning: WorkflowExecutionListDto = {
        ...mockExecutions,
        results: [
          {
            id: 'exec-running',
            spaceId: 'default',
            status: ExecutionStatus.RUNNING,
            isTestRun: false,
            startedAt: '2024-01-01T12:00:00Z',
            finishedAt: '2024-01-01T12:00:00Z',
            error: null,
            duration: 1000,
            workflowId: 'wf-1',
            workflowName: 'Test Workflow',
            executedBy: 'user1',
            triggeredBy: 'manual',
          },
        ],
        total: 1,
      };
      renderComponent({ executions: withRunning, onConfirmCancel });
      fireEvent.click(screen.getByTestId('cancelAllActiveExecutionsButton'));
      const modal = await screen.findByTestId('cancelAllActiveExecutionsConfirmationModal');
      expect(modal).toBeInTheDocument();
      fireEvent.click(within(modal).getByRole('button', { name: 'Cancel all' }));
      await waitFor(() => expect(onConfirmCancel).toHaveBeenCalled());
    });
  });
});

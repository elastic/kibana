/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import type { WorkflowDetailDto, WorkflowYaml } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { useWorkflowCallPreviews } from './use_workflow_call_previews';
import { CHILD_WORKFLOW_EXECUTIONS_POLL_INTERVAL_MS } from '../../../hooks/polling_constants';
import {
  createMockStepExecutionDto,
  createMockWorkflowDetailDto,
  createMockWorkflowExecutionDto,
  createMockWorkflowYaml,
} from '../../../shared/test_utils/mock_workflow_factories';
import { createQueryClientWrapper } from '../../../shared/test_utils/query_client_wrapper';

const mockApi = {
  getWorkflow: jest.fn(),
  getExecution: jest.fn(),
  getExecutionSteps: jest.fn(),
  getStepExecution: jest.fn(),
};

jest.mock('@kbn/workflows-ui', () => ({ useWorkflowsApi: () => mockApi }));

const waitStep = (name: string): WorkflowYaml['steps'][number] => ({
  name,
  type: 'wait',
  with: { duration: '1s' },
});

const callStep = (
  name: string,
  target: string,
  type: 'workflow.execute' | 'workflow.executeAsync' = 'workflow.execute'
): WorkflowYaml['steps'][number] => ({ name, type, with: { 'workflow-id': target } });

const definition = (...steps: WorkflowYaml['steps']) => createMockWorkflowYaml({ steps });
const collapsedSections = new Set<string>();

const TestGraph = (props: Parameters<typeof useWorkflowCallPreviews>[0]) => {
  const { transformed, toggleWorkflowCall, previewLoaders } = useWorkflowCallPreviews(props);
  const nodes = [...transformed.nodes, ...transformed.foreachGroups.flatMap((g) => g.innerNodes)];
  return (
    <>
      {nodes.map(({ id, data }) => (
        <button type="button" key={id} onClick={() => toggleWorkflowCall(id)} data-test-subj={id}>
          {typeof data.workflowCallState === 'string' ? data.workflowCallState : 'collapsed'}
        </button>
      ))}
      {previewLoaders}
    </>
  );
};

const getState = (id: string) => screen.getByTestId(id);
const toggle = (id: string) => fireEvent.click(getState(id));

const renderGraph = (overrides: Partial<Parameters<typeof useWorkflowCallPreviews>[0]> = {}) => {
  const props: Parameters<typeof useWorkflowCallPreviews>[0] = {
    active: true,
    workflow: definition(callStep('call', 'child')),
    workflowId: 'parent',
    history: false,
    selectedExecutionId: undefined,
    execution: undefined,
    collapsedSections,
    ...overrides,
  };
  const view = render(<TestGraph {...props} />, { wrapper: createQueryClientWrapper() });
  return (next: Partial<typeof props>) => view.rerender(<TestGraph {...props} {...next} />);
};

describe('useWorkflowCallPreviews', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('loads one call at a time, detects an ancestor cycle, and closes descendants', async () => {
    mockApi.getWorkflow.mockResolvedValue(
      createMockWorkflowDetailDto({ definition: definition(callStep('back', 'parent')) })
    );
    renderGraph();

    expect(mockApi.getWorkflow).not.toHaveBeenCalled();
    toggle('call');
    await screen.findByTestId('call/back');
    expect(mockApi.getWorkflow).toHaveBeenCalledTimes(1);
    expect(mockApi.getWorkflow).toHaveBeenCalledWith('child');

    toggle('call/back');
    await waitFor(() => expect(getState('call/back')).toHaveTextContent('cycle'));
    expect(mockApi.getWorkflow).toHaveBeenCalledTimes(1);

    toggle('call');
    expect(screen.queryByTestId('call/back')).not.toBeInTheDocument();
    toggle('call');
    expect(await screen.findByTestId('call/back')).toHaveTextContent('collapsed');
  });

  it('does not request templated references and reports an unavailable child inline', async () => {
    mockApi.getWorkflow.mockRejectedValue(new Error('Forbidden'));
    renderGraph({
      workflow: definition(callStep('dynamic', '{% echo inputs.id %}'), callStep('call', 'child')),
    });

    toggle('dynamic');
    expect(getState('dynamic')).toHaveTextContent('dynamic');
    expect(mockApi.getWorkflow).not.toHaveBeenCalled();

    toggle('call');
    await waitFor(() => expect(getState('call')).toHaveTextContent('unavailable'));
  });

  it('does not render a late result for the previous reference', async () => {
    const oldRequest = Promise.withResolvers<WorkflowDetailDto>();
    mockApi.getWorkflow
      .mockReturnValueOnce(oldRequest.promise)
      .mockResolvedValueOnce(
        createMockWorkflowDetailDto({ definition: definition(waitStep('new-step')) })
      );
    const rerender = renderGraph();

    toggle('call');
    await waitFor(() => expect(mockApi.getWorkflow).toHaveBeenCalledWith('child'));
    rerender({ workflow: definition(callStep('call', 'new-child')) });
    await screen.findByTestId('call/new-step');

    await act(async () => {
      oldRequest.resolve(
        createMockWorkflowDetailDto({ definition: definition(waitStep('old-step')) })
      );
    });
    expect(screen.queryByTestId('call/old-step')).not.toBeInTheDocument();
    expect(getState('call/new-step')).toBeInTheDocument();
  });

  it.each(['workflow.execute', 'workflow.executeAsync'] as const)(
    'uses the latest %s attempt and the child execution snapshot',
    async (type) => {
      const history = createMockWorkflowExecutionDto({
        id: 'parent-exec',
        stepExecutions: [
          createMockStepExecutionDto({
            id: 'first-attempt',
            stepId: 'call',
            state: { executionId: 'first-child-exec' },
          }),
          createMockStepExecutionDto({
            id: 'latest-attempt',
            stepId: 'call',
            state: { executionId: 'latest-child-exec' },
            stepExecutionIndex: 1,
          }),
        ],
      });
      mockApi.getStepExecution.mockResolvedValue({ output: { executionId: 'latest-child-exec' } });
      mockApi.getExecution.mockResolvedValue(
        createMockWorkflowExecutionDto({
          id: 'latest-child-exec',
          workflowDefinition: definition(waitStep('historical')),
        })
      );
      mockApi.getExecutionSteps.mockResolvedValue({
        results: [createMockStepExecutionDto({ stepId: 'historical' })],
        total: 1,
      });
      const rerender = renderGraph({
        workflow: definition(callStep('call', '{{ inputs.target }}', type)),
        history: true,
        execution: history,
        selectedExecutionId: history.id,
      });

      expect(mockApi.getExecution).not.toHaveBeenCalled();
      expect(mockApi.getStepExecution).not.toHaveBeenCalled();
      toggle('call');
      await screen.findByTestId('call/historical');
      expect(mockApi.getWorkflow).not.toHaveBeenCalled();
      expect(mockApi.getExecution).toHaveBeenCalledTimes(1);
      expect(mockApi.getExecution).toHaveBeenCalledWith('latest-child-exec', {
        omitStepExecutions: true,
      });
      if (type === 'workflow.executeAsync') {
        expect(mockApi.getStepExecution).toHaveBeenCalledWith('parent-exec', 'latest-attempt');
      } else {
        expect(mockApi.getStepExecution).not.toHaveBeenCalled();
      }

      rerender({ selectedExecutionId: 'another-execution' });
      expect(screen.queryByTestId('call/historical')).not.toBeInTheDocument();
      expect(getState('call')).toHaveTextContent('collapsed');
    }
  );

  it('waits for a running call to record a child execution before reading it', async () => {
    const parent = createMockWorkflowExecutionDto({
      status: ExecutionStatus.RUNNING,
      stepExecutions: [
        createMockStepExecutionDto({ stepId: 'call', status: ExecutionStatus.RUNNING }),
      ],
    });
    mockApi.getExecution.mockResolvedValue(createMockWorkflowExecutionDto());
    mockApi.getExecutionSteps.mockResolvedValue({ results: [], total: 0 });
    const rerender = renderGraph({
      history: true,
      execution: parent,
      selectedExecutionId: parent.id,
    });

    toggle('call');
    expect(getState('call')).toHaveTextContent('waiting');
    expect(mockApi.getExecution).not.toHaveBeenCalled();

    rerender({
      execution: {
        ...parent,
        stepExecutions: [{ ...parent.stepExecutions[0], state: { executionId: 'new-child' } }],
      },
    });
    await waitFor(() => expect(getState('call')).toHaveTextContent('empty'));
    expect(mockApi.getExecution).toHaveBeenCalledWith('new-child', { omitStepExecutions: true });
  });

  it('polls an active async child after its parent completed and stops when closed', async () => {
    jest.useFakeTimers();
    try {
      const parent = createMockWorkflowExecutionDto({
        stepExecutions: [createMockStepExecutionDto({ stepId: 'call' })],
      });
      mockApi.getStepExecution.mockResolvedValue({ output: { executionId: 'active-child' } });
      mockApi.getExecution.mockResolvedValue(
        createMockWorkflowExecutionDto({
          status: ExecutionStatus.RUNNING,
          workflowDefinition: definition(waitStep('working')),
        })
      );
      mockApi.getExecutionSteps.mockResolvedValue({ results: [], total: 0 });
      renderGraph({
        workflow: definition(callStep('call', 'child', 'workflow.executeAsync')),
        history: true,
        execution: parent,
        selectedExecutionId: parent.id,
      });

      toggle('call');
      await screen.findByTestId('call/working');
      expect(mockApi.getExecution).toHaveBeenCalledTimes(1);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(CHILD_WORKFLOW_EXECUTIONS_POLL_INTERVAL_MS);
      });
      expect(mockApi.getExecution).toHaveBeenCalledTimes(2);
      expect(mockApi.getStepExecution).toHaveBeenCalledTimes(1);

      toggle('call');
      await act(async () => {
        await jest.advanceTimersByTimeAsync(CHILD_WORKFLOW_EXECUTIONS_POLL_INTERVAL_MS * 2);
      });
      expect(mockApi.getExecution).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
});

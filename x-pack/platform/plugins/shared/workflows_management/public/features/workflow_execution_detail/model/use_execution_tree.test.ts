/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import type { WorkflowExecutionTreeDto } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { useExecutionTree } from './use_execution_tree';
import { useSerialPolling } from '../../../hooks/use_serial_polling';
import { createStartServicesMock } from '../../../mocks';
import { getTestProvider } from '../../../shared/mocks/test_providers';

jest.mock('../../../hooks/use_serial_polling');
const mockUseSerialPolling = useSerialPolling as jest.MockedFunction<typeof useSerialPolling>;

const visibleNode = (executionId: string, status: ExecutionStatus) => ({
  executionId,
  workflowId: `${executionId}-wf`,
  workflowName: executionId,
  status,
});

describe('useExecutionTree', () => {
  let services: ReturnType<typeof createStartServicesMock>;

  const renderTree = () =>
    renderHook(() => useExecutionTree('exec-1'), { wrapper: getTestProvider({ services }) });

  const givenTree = (nodes: WorkflowExecutionTreeDto['nodes']) =>
    jest
      .mocked(services.http.get)
      .mockResolvedValue({ rootExecutionId: 'exec-1', nodes, truncated: false });

  const isPolling = () => mockUseSerialPolling.mock.calls.at(-1)?.[0].enabled;

  beforeEach(() => {
    jest.clearAllMocks();
    services = createStartServicesMock();
  });

  it('should load the tree of the execution', async () => {
    givenTree([visibleNode('exec-1', ExecutionStatus.COMPLETED)]);

    const { result } = renderTree();

    await waitFor(() => expect(result.current.tree?.nodes).toHaveLength(1));
    expect(services.http.get).toHaveBeenCalledWith('/internal/workflows/executions/exec-1/tree', {
      version: '1',
    });
  });

  it('should refresh while a run the user can see is still running', async () => {
    givenTree([
      visibleNode('exec-1', ExecutionStatus.COMPLETED),
      visibleNode('child', ExecutionStatus.RUNNING),
    ]);

    renderTree();

    await waitFor(() => expect(isPolling()).toBe(true));
  });

  it('should not refresh when only hidden runs could still be running', async () => {
    givenTree([
      visibleNode('exec-1', ExecutionStatus.COMPLETED),
      { hidden: true, executionId: 'hidden', parentExecutionId: 'exec-1' },
    ]);

    const { result } = renderTree();

    await waitFor(() => expect(result.current.tree?.nodes).toHaveLength(2));
    expect(isPolling()).toBe(false);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route } from '@kbn/shared-ux-router';
import { useExecutionNavigation } from './use_execution_navigation';
import { PLUGIN_ID } from '../../../common';
import { createStartServicesMock, createUseKibanaMockValue } from '../../mocks';
import { useKibana } from '../use_kibana';
import { useWorkflowUrlState } from '../use_workflow_url_state';

jest.mock('../use_kibana');
jest.mock('../use_workflow_url_state');

const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;
const mockUseWorkflowUrlState = useWorkflowUrlState as jest.MockedFunction<
  typeof useWorkflowUrlState
>;

const target = { workflowId: 'child-wf', executionId: 'child-exec' };

describe('useExecutionNavigation', () => {
  let mockNavigateToApp: jest.Mock;
  let mockSetSelectedExecution: jest.Mock;

  // The hook reads the current page from the route, so the test needs a router at a given URL.
  const renderAt = (url: string) =>
    renderHook(() => useExecutionNavigation(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <MemoryRouter initialEntries={[url]}>
          <Route path={['/executions', '/:id']}>{children}</Route>
        </MemoryRouter>
      ),
    });

  beforeEach(() => {
    jest.clearAllMocks();
    const services = createStartServicesMock();
    mockNavigateToApp = jest.fn();
    (services.application.navigateToApp as jest.Mock) = mockNavigateToApp;
    mockUseKibana.mockReturnValue(createUseKibanaMockValue(services));
    mockSetSelectedExecution = jest.fn();
    mockUseWorkflowUrlState.mockReturnValue({
      setSelectedExecution: mockSetSelectedExecution,
    } as unknown as ReturnType<typeof useWorkflowUrlState>);
  });

  it('should open the run in place when on the executions page', () => {
    const { result } = renderAt('/executions');

    act(() => result.current.navigate(target));

    expect(mockSetSelectedExecution).toHaveBeenCalledWith('child-exec');
    expect(mockNavigateToApp).not.toHaveBeenCalled();
  });

  it('should open the run in place when on the page of the same workflow', () => {
    const { result } = renderAt('/child-wf');

    act(() => result.current.navigate(target));

    expect(mockSetSelectedExecution).toHaveBeenCalledWith('child-exec');
    expect(mockNavigateToApp).not.toHaveBeenCalled();
  });

  it("should go to the run's workflow page when on the page of another workflow", () => {
    const { result } = renderAt('/parent-wf');

    act(() => result.current.navigate(target));

    expect(mockSetSelectedExecution).not.toHaveBeenCalled();
    expect(mockNavigateToApp).toHaveBeenCalledWith(PLUGIN_ID, {
      path: '/child-wf?tab=executions&executionId=child-exec',
    });
  });
});

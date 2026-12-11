/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from '@kbn/shared-ux-router';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { ExecutionEditorLink } from './execution_editor_link';
import { useNavigateToExecution } from '../../../hooks/navigation/use_navigate_to_execution';
import { TestProvider } from '../../../shared/mocks/test_providers';

jest.mock('../../../hooks/navigation/use_navigate_to_execution');
const mockUseNavigateToExecution = useNavigateToExecution as jest.MockedFunction<
  typeof useNavigateToExecution
>;

const HREF = '/app/workflows/wf-1?tab=executions&executionId=exec-1';
const execution = { id: 'exec-1', workflowId: 'wf-1' } as WorkflowExecutionDto;

describe('ExecutionEditorLink', () => {
  const navigate = jest.fn();

  // The link depends on the current page, so the test needs a router at a given URL.
  const renderAt = (url: string, workflowExecution: WorkflowExecutionDto | undefined) =>
    render(
      <TestProvider>
        <MemoryRouter initialEntries={[url]}>
          <ExecutionEditorLink workflowExecution={workflowExecution} />
        </MemoryRouter>
      </TestProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseNavigateToExecution.mockReturnValue({ href: HREF, navigate });
  });

  it('should link to the run on its workflow page when on the executions page', () => {
    renderAt('/executions', execution);

    expect(mockUseNavigateToExecution).toHaveBeenCalledWith({
      workflowId: 'wf-1',
      executionId: 'exec-1',
    });
    expect(screen.getByTestId('workflowExecutionSeeInEditorLink')).toHaveAttribute('href', HREF);
    expect(screen.getByTestId('workflowExecutionSeeInEditorLink')).toHaveTextContent(
      'See in editor'
    );
  });

  it('should navigate within the app when clicked', () => {
    renderAt('/executions', execution);

    fireEvent.click(screen.getByTestId('workflowExecutionSeeInEditorLink'));

    expect(navigate).toHaveBeenCalled();
  });

  it('should let the browser open the link when clicked with a modifier key', () => {
    renderAt('/executions', execution);

    fireEvent.click(screen.getByTestId('workflowExecutionSeeInEditorLink'), { metaKey: true });

    expect(navigate).not.toHaveBeenCalled();
  });

  it.each([
    ['on a workflow page', '/wf-1', execution],
    ['while the execution is loading', '/executions', undefined],
    [
      'when the run has no workflow',
      '/executions',
      { id: 'exec-1', workflowId: '' } as WorkflowExecutionDto,
    ],
  ])('should render nothing %s', (_label, url, workflowExecution) => {
    renderAt(url, workflowExecution);

    expect(screen.queryByTestId('workflowExecutionSeeInEditorLink')).not.toBeInTheDocument();
  });
});

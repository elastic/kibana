/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import {
  AgentBuilderErrorCode,
  AgentExecutionErrorCode,
  createHooksExecutionError,
  deserializeExecutionError,
  HookExecutionMode,
  HookLifecycle,
} from '@kbn/agent-builder-common';
import {
  createAgentExecutionError,
  createRequestAbortedError,
  createWorkflowAbortedError,
  createWorkflowExecutionError,
} from '@kbn/agent-builder-common/base/errors';
import { ExecutionError } from './execution_error';

jest.mock('../../../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({
    docLinksService: { limitationsKnownIssuesConversationLengthExceeded: 'https://docs' },
  }),
}));

jest.mock('./reasoning_error_panel', () => ({
  ReasoningErrorPanel: ({ children }: { children: React.ReactNode }) => (
    <div data-test-subj="reasoningErrorPanel">{children}</div>
  ),
}));

const renderWithIntl = (ui: React.ReactElement) =>
  render(<IntlProvider locale="en">{ui}</IntlProvider>);

describe('ExecutionError', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows hook execution callout and skips the reasoning error panel', () => {
    const error = createHooksExecutionError(
      'hook crashed',
      HookLifecycle.beforeAgent,
      'hook-1',
      HookExecutionMode.blocking
    );

    renderWithIntl(<ExecutionError error={error} />);

    expect(screen.getByTestId('agentBuilderErrorHookExecution')).toBeInTheDocument();
    expect(screen.queryByTestId('reasoningErrorPanel')).not.toBeInTheDocument();
  });

  it('shows workflow execution callout and skips the reasoning error panel', () => {
    const error = createWorkflowExecutionError('step failed', { workflow: 'wf-1' });

    renderWithIntl(<ExecutionError error={error} />);

    expect(screen.getByTestId('agentBuilderErrorWorkflow')).toBeInTheDocument();
    expect(screen.queryByTestId('reasoningErrorPanel')).not.toBeInTheDocument();
  });

  it('shows workflow aborted callout and skips the reasoning error panel', () => {
    const error = createWorkflowAbortedError('aborted by workflow', { workflow: 'wf-2' });

    renderWithIntl(<ExecutionError error={error} />);

    expect(screen.getByTestId('agentBuilderErrorWorkflow')).toBeInTheDocument();
    expect(screen.queryByTestId('reasoningErrorPanel')).not.toBeInTheDocument();
  });

  it('shows request aborted error inside the reasoning error panel', () => {
    const error = createRequestAbortedError('Converse request was aborted');

    renderWithIntl(<ExecutionError error={error} />);

    expect(screen.getByTestId('agentBuilderExecutionErrorRequestAborted')).toBeInTheDocument();
    expect(screen.getByTestId('reasoningErrorPanel')).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderGenericExecutionError')).not.toBeInTheDocument();
  });

  it('shows generic errors inside the reasoning error panel', () => {
    renderWithIntl(<ExecutionError error={new Error('boom')} />);

    expect(screen.getByTestId('agentBuilderGenericExecutionError')).toBeInTheDocument();
    expect(screen.getByTestId('reasoningErrorPanel')).toBeInTheDocument();
  });

  describe('connector errors', () => {
    const createConnectorError = (statusCode: number, message = 'connector failed') =>
      createAgentExecutionError(message, AgentExecutionErrorCode.connectorError, { statusCode });

    it('renders a status-specific description above the raw provider message on a 403', () => {
      const error = createConnectorError(
        403,
        'Received an unsuccessful status code for request from inference entity id [.anthropic-claude-4.6-sonnet-chat_completion] status [403]. Error message: [Organization is not authorized to access any resource]'
      );

      renderWithIntl(<ExecutionError error={error} />);

      expect(screen.getByTestId('agentBuilderExecutionErrorConnector')).toBeInTheDocument();
      // the generic fallback must not be used for a classified connector error
      expect(screen.queryByTestId('agentBuilderGenericExecutionError')).not.toBeInTheDocument();
      expect(
        screen.getByText(/organization may not be allowed to use this model/i)
      ).toBeInTheDocument();
    });

    it('preserves the underlying provider message for troubleshooting', () => {
      const error = createConnectorError(
        403,
        'Organization is not authorized to access any resource'
      );

      renderWithIntl(<ExecutionError error={error} />);

      expect(screen.getByTestId('agentBuilderExecutionErrorConnector')).toBeInTheDocument();
      expect(
        screen.getByText(/Organization is not authorized to access any resource/)
      ).toBeInTheDocument();
    });

    it('distinguishes an authentication failure from a forbidden request', () => {
      renderWithIntl(<ExecutionError error={createConnectorError(401)} />);

      expect(screen.getByText(/rejected the credentials/i)).toBeInTheDocument();
    });

    it('points at the connector configuration when the inference endpoint is not found', () => {
      renderWithIntl(
        <ExecutionError
          error={createConnectorError(
            404,
            "No connector or inference endpoint found for ID '.anthropic-claude-3.7-sonnet-chat_completion'"
          )}
        />
      );

      expect(screen.getByText(/inference endpoint could not be found/i)).toBeInTheDocument();
    });

    it('describes rate limiting as retryable', () => {
      renderWithIntl(<ExecutionError error={createConnectorError(429)} />);

      expect(screen.getByText(/rate limiting/i)).toBeInTheDocument();
    });

    it('describes provider outages for 5xx responses', () => {
      renderWithIntl(<ExecutionError error={createConnectorError(503)} />);

      expect(screen.getByText(/currently unavailable/i)).toBeInTheDocument();
    });

    it('renders inside the reasoning error panel', () => {
      renderWithIntl(<ExecutionError error={createConnectorError(403)} />);

      expect(screen.getByTestId('agentBuilderExecutionErrorConnector')).toBeInTheDocument();
      expect(screen.getByTestId('reasoningErrorPanel')).toBeInTheDocument();
    });
  });

  describe('from a persisted execution_failed error', () => {
    it('classifies a context length exceeded error', () => {
      const error = deserializeExecutionError({
        code: AgentBuilderErrorCode.agentExecutionError,
        message: 'too long',
        meta: { errCode: AgentExecutionErrorCode.contextLengthExceeded },
      });

      renderWithIntl(<ExecutionError error={error} />);

      expect(screen.getByTestId('agentBuilderExecutionErrorContextExceeded')).toBeInTheDocument();
    });

    it('classifies a hook error', () => {
      const error = deserializeExecutionError({
        code: AgentBuilderErrorCode.hookExecutionError,
        message: 'hook crashed',
        meta: {
          hookLifecycle: HookLifecycle.afterToolCall,
          hookId: 'hook-1',
          hookMode: HookExecutionMode.blocking,
        },
      });

      renderWithIntl(<ExecutionError error={error} />);

      expect(screen.getByTestId('agentBuilderErrorHookExecution')).toBeInTheDocument();
    });

    it('classifies a workflow error', () => {
      const error = deserializeExecutionError({
        code: AgentBuilderErrorCode.workflowExecutionFailed,
        message: 'step failed',
        meta: { workflow: 'wf-1' },
      });

      renderWithIntl(<ExecutionError error={error} />);

      expect(screen.getByTestId('agentBuilderErrorWorkflow')).toBeInTheDocument();
    });

    it('classifies a connector error and keeps the status code', () => {
      const error = deserializeExecutionError({
        code: AgentBuilderErrorCode.agentExecutionError,
        message:
          'Received an unsuccessful status code for request from inference entity id [.x] status [403].',
        meta: { errCode: AgentExecutionErrorCode.connectorError, statusCode: 403 },
      });

      renderWithIntl(<ExecutionError error={error} />);

      expect(screen.getByTestId('agentBuilderExecutionErrorConnector')).toBeInTheDocument();
      expect(screen.queryByTestId('agentBuilderGenericExecutionError')).not.toBeInTheDocument();
      expect(
        screen.getByText(/organization may not be allowed to use this model/i)
      ).toBeInTheDocument();
    });

    it('shows the message and the cause chain for a generic error', () => {
      const error = deserializeExecutionError({
        code: AgentBuilderErrorCode.internalError,
        message: 'Error executing agent: boom',
        meta: { statusCode: 500 },
        causes: [
          { name: 'Error', message: 'boom' },
          { name: 'Error', message: 'ECONNREFUSED', code: 'ECONNREFUSED' },
        ],
      });

      renderWithIntl(<ExecutionError error={error} />);

      const details = screen.getByTestId('agentBuilderGenericExecutionError').textContent;
      expect(details).toContain('Error executing agent: boom');
      expect(details).toContain('Caused by: Error: boom');
      expect(details).toContain('Caused by: Error: ECONNREFUSED');
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render as rtlRender, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import userEvent from '@testing-library/user-event';
import copy from 'copy-to-clipboard';
import { ConversationRoundStepType } from '@kbn/agent-builder-common';
import { createExecutionTerminatedEvent } from '../items/execution_terminated_event.factory';
import { ResponseActions } from './response_actions';
import { useToasts } from '../../../../hooks/use_toasts';
import { useOpenThread } from '../../../../context/threads/open_thread_context';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: EuiProvider });

jest.mock('copy-to-clipboard');

const mockReportUiClick = jest.fn();
jest.mock('../../../../hooks/use_report_ui_click', () => ({
  useReportUiClick: () => mockReportUiClick,
}));

jest.mock('../../../../hooks/use_toasts', () => ({
  useToasts: jest.fn(),
}));

jest.mock('../../../../hooks/use_tracing_enabled', () => ({
  useTracingEnabled: () => false,
}));

jest.mock('../../../../hooks/use_conversation', () => ({
  useAgentId: () => undefined,
}));

jest.mock('../../../../context/conversation/use_conversation_id', () => ({
  useConversationId: () => undefined,
}));

jest.mock('../../../../context/conversation/conversation_context', () => ({
  useConversationContext: () => ({ isEmbeddedContext: false }),
}));

jest.mock('../../../../context/threads/open_thread_context', () => ({
  useOpenThread: jest.fn(),
}));

const copyMock = copy as jest.MockedFunction<typeof copy>;
const useToastsMock = useToasts as jest.MockedFunction<typeof useToasts>;
const addSuccessToast = jest.fn();
const openThread = jest.fn();
const canStartThreadAt = jest.fn();

describe('ResponseActions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    copyMock.mockReturnValue(true);
    useToastsMock.mockReturnValue({ addSuccessToast } as unknown as ReturnType<typeof useToasts>);
    jest.mocked(useOpenThread).mockReturnValue(undefined);
    canStartThreadAt.mockReturnValue(true);
  });

  describe('open thread', () => {
    const terminated = createExecutionTerminatedEvent({ id: 'event-1' });

    it('starts a thread at the terminated event when threads can start here', async () => {
      jest
        .mocked(useOpenThread)
        .mockReturnValue({ openThread, canStartThreadAt, isPending: false });
      render(
        <ResponseActions content="the answer" isVisible executionTerminatedEvent={terminated} />
      );

      await userEvent.click(screen.getByRole('button', { name: 'Start new thread from here' }));

      expect(canStartThreadAt).toHaveBeenCalledWith('event-1');
      expect(openThread).toHaveBeenCalledWith('event-1');
      expect(mockReportUiClick).toHaveBeenCalledWith({
        ebt_element: 'agentBuilder.pageContent',
        ebt_action: 'thread_open_from_message',
        ebt_detail: 'agent_message',
        element_kind: 'button',
      });
    });

    it('renders no thread button when the server would refuse the cut', () => {
      canStartThreadAt.mockReturnValue(false);
      jest
        .mocked(useOpenThread)
        .mockReturnValue({ openThread, canStartThreadAt, isPending: false });
      render(
        <ResponseActions content="the answer" isVisible executionTerminatedEvent={terminated} />
      );

      expect(screen.queryByTestId('agentBuilderCreateThreadButton')).not.toBeInTheDocument();
    });

    it('renders no thread button without a terminated event', () => {
      jest
        .mocked(useOpenThread)
        .mockReturnValue({ openThread, canStartThreadAt, isPending: false });
      render(<ResponseActions content="the answer" isVisible />);

      expect(screen.queryByTestId('agentBuilderCreateThreadButton')).not.toBeInTheDocument();
    });

    it('renders no thread button when threads cannot start here', () => {
      render(
        <ResponseActions content="the answer" isVisible executionTerminatedEvent={terminated} />
      );

      expect(screen.queryByTestId('agentBuilderCreateThreadButton')).not.toBeInTheDocument();
    });

    it('disables every thread button while one is being created', () => {
      jest.mocked(useOpenThread).mockReturnValue({
        openThread,
        canStartThreadAt,
        isPending: true,
        pendingCutEventId: 'other-event',
      });
      render(
        <ResponseActions content="the answer" isVisible executionTerminatedEvent={terminated} />
      );

      expect(screen.getByTestId('agentBuilderCreateThreadButton')).toBeDisabled();
    });

    it('stays visible without hover while its thread is being created', () => {
      jest.mocked(useOpenThread).mockReturnValue({
        openThread,
        canStartThreadAt,
        isPending: true,
        pendingCutEventId: 'event-1',
      });
      render(
        <ResponseActions
          content="the answer"
          isVisible={false}
          executionTerminatedEvent={terminated}
        />
      );

      expect(
        screen.getByTestId('agentBuilderCreateThreadButton').closest('.euiFlexGroup')
      ).toHaveStyleRule('opacity', '1');
    });

    it('hides with the row when another thread is being created', () => {
      jest.mocked(useOpenThread).mockReturnValue({
        openThread,
        canStartThreadAt,
        isPending: true,
        pendingCutEventId: 'other-event',
      });
      render(
        <ResponseActions
          content="the answer"
          isVisible={false}
          executionTerminatedEvent={terminated}
        />
      );

      expect(
        screen.getByTestId('agentBuilderCreateThreadButton').closest('.euiFlexGroup')
      ).toHaveStyleRule('opacity', '0');
    });
  });

  it('labels the copy action for the agent response by default', async () => {
    render(<ResponseActions content="the answer" isVisible />);

    const copyButton = screen.getByRole('button', { name: 'Copy response' });
    await userEvent.click(copyButton);

    expect(copyMock).toHaveBeenCalledWith('the answer');
    expect(addSuccessToast).toHaveBeenCalledWith('Response copied to clipboard');
  });

  it('labels the copy action for the user prompt when copyTarget is prompt', async () => {
    render(<ResponseActions content="my question" isVisible copyTarget="prompt" />);

    const copyButton = screen.getByRole('button', { name: 'Copy prompt' });
    await userEvent.click(copyButton);

    expect(copyMock).toHaveBeenCalledWith('my question');
    expect(addSuccessToast).toHaveBeenCalledWith('Prompt copied to clipboard');
  });

  it('shows the execution metadata and its JSON from the terminated event', async () => {
    const terminated = createExecutionTerminatedEvent({
      data: { ...createExecutionTerminatedEvent().data, time_to_last_token: 4200 },
    });
    const steps = [{ type: ConversationRoundStepType.reasoning, reasoning: 'thinking' } as never];

    render(
      <ResponseActions
        content="the answer"
        isVisible
        executionTerminatedEvent={terminated}
        steps={steps}
      />
    );

    const user = userEvent.setup({ pointerEventsCheck: 0 });

    expect(screen.getByTestId('executionMetadataPopoverTrigger')).toHaveTextContent('4s');
    await user.click(screen.getByTestId('executionMetadataPopoverTrigger'));
    expect(screen.getByText('100')).toBeInTheDocument();

    await user.click(screen.getByTestId('executionMetadataViewJsonButton'));
    expect(screen.getByText(/"execution_id": "execution-1"/)).toBeInTheDocument();
    expect(screen.getByText(/"reasoning": "thinking"/)).toBeInTheDocument();
  });

  it('keeps copy available without regeneration', () => {
    render(<ResponseActions content="the answer" isVisible />);

    expect(screen.getByRole('button', { name: 'Copy response' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Regenerate response' })).not.toBeInTheDocument();
  });

  it('shows the time after the actions only when asked to', () => {
    const { rerender } = render(
      <ResponseActions content="hi" isVisible startedAt="2020-03-04T10:48:00.000Z" />
    );

    const time = screen.getByText(/Mar 4, 2020 at \d{2}:\d{2} (AM|PM)/);
    expect(time).toBeInTheDocument();
    expect(screen.getByTestId('responseActionsTime')).toHaveStyleRule('opacity', '0');

    rerender(
      <ResponseActions content="hi" isVisible startedAt="2020-03-04T10:48:00.000Z" isTimeVisible />
    );

    expect(screen.getByTestId('responseActionsTime')).toHaveStyleRule('opacity', '1');
  });

  it('shows no time without a start time', () => {
    render(<ResponseActions content="hi" isVisible />);

    expect(screen.queryByText(/ at \d{2}:\d{2}/)).not.toBeInTheDocument();
  });
});

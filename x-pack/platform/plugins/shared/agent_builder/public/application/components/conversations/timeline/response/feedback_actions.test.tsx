/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render as rtlRender, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { createExecutionTerminatedEvent } from '../items/execution_terminated_event.factory';
import { FeedbackActions } from './feedback_actions';
import { useConversation } from '../../../../hooks/use_conversation';
import { useFeedback } from './feedback_controls/use_feedback';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: EuiProvider });

jest.mock('../../../../hooks/use_conversation', () => ({
  useConversation: jest.fn(),
  useConversationReadOnly: () => ({ isReadOnly: false }),
}));

jest.mock('../../../../context/conversation/use_conversation_id', () => ({
  useConversationId: () => 'conversation-1',
}));

jest.mock('./feedback_controls/use_feedback', () => ({
  useFeedback: jest.fn(),
}));

const EXECUTION_ID = 'execution-1';

const renderFor = ({ feedback }: { feedback: boolean }) => {
  jest.mocked(useConversation).mockReturnValue({
    conversation: {
      events: [createExecutionTerminatedEvent({ execution_id: EXECUTION_ID })],
      permissions: { rename: false, delete: false, update_access_control: false, feedback },
    },
  } as unknown as ReturnType<typeof useConversation>);

  render(<FeedbackActions executionId={EXECUTION_ID} />);
};

describe('FeedbackActions', () => {
  beforeEach(() => {
    jest.mocked(useFeedback).mockReturnValue({
      vote: null,
      modalOpen: false,
      inviteVisible: false,
      submitted: false,
      isSubmitting: false,
    } as unknown as ReturnType<typeof useFeedback>);
  });

  it('shows the buttons when the permissions allow feedback', () => {
    renderFor({ feedback: true });

    expect(screen.getByTestId('roundFeedbackThumb-up')).toBeInTheDocument();
    expect(screen.getByTestId('roundFeedbackThumb-down')).toBeInTheDocument();
  });

  it('hides the buttons when the permissions do not allow feedback', () => {
    renderFor({ feedback: false });

    expect(screen.queryByTestId('roundFeedbackThumb-up')).not.toBeInTheDocument();
  });
});

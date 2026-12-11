/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen } from '@testing-library/react';
import type { ConversationRoundStep } from '@kbn/agent-builder-common/chat/conversation';
import { createToolCallStep } from '@kbn/agent-builder-common/chat/conversation';
import { AgentResponse } from './agent_response';

jest.mock('../../../context/conversation/use_conversation_id', () => ({
  useConversationId: () => 'conversation-1',
}));

jest.mock('./event_steps/event_steps', () => {
  // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
  const _React = require('react');
  return {
    EventSteps: ({ steps, modelReasoning }: { steps: unknown[]; modelReasoning?: string }) =>
      _React.createElement('div', {
        'data-test-subj': 'eventSteps',
        'data-steps': steps.length,
        'data-model-reasoning': modelReasoning,
      }),
  };
});

jest.mock('./response/response_message', () => {
  // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
  const _React = require('react');
  return {
    ResponseMessage: () => _React.createElement('div', { 'data-test-subj': 'responseMessage' }),
  };
});

jest.mock('./attachments/attachment_references', () => ({
  AttachmentReferences: () => null,
}));

const THOUGHTS = 'The chart covers 24 hours but the query has no time filter.';

const toolStep = (groupId: string) =>
  createToolCallStep({
    tool_call_id: 'tc-1',
    tool_id: 'search',
    params: {},
    results: [],
    tool_call_group_id: groupId,
  });

describe('AgentResponse — model reasoning while it streams', () => {
  const renderStreaming = (modelReasoning: string | undefined, steps: ConversationRoundStep[]) => {
    const ui = (reasoning: string | undefined) => (
      <I18nProvider>
        <EuiProvider>
          <AgentResponse
            steps={steps}
            response={{ message: '' }}
            isLoading={true}
            modelReasoning={reasoning}
          />
        </EuiProvider>
      </I18nProvider>
    );
    const { rerender } = render(ui(modelReasoning));
    return { rerender: (reasoning: string | undefined) => rerender(ui(reasoning)) };
  };

  it('hands the reasoning streamed so far to the steps, above the message', () => {
    renderStreaming(THOUGHTS, [toolStep('g1')]);

    const sectionsInOrder = screen
      .getAllByTestId(/^(eventSteps|responseMessage)$/)
      .map((section) => section.getAttribute('data-test-subj'));
    expect(sectionsInOrder).toEqual(['eventSteps', 'responseMessage']);
    expect(screen.getByTestId('eventSteps')).toHaveAttribute('data-model-reasoning', THOUGHTS);
  });

  it('renders the steps for the reasoning alone, before any step has arrived', () => {
    renderStreaming(THOUGHTS, []);

    const eventSteps = screen.getByTestId('eventSteps');
    expect(eventSteps).toHaveAttribute('data-steps', '0');
    expect(eventSteps).toHaveAttribute('data-model-reasoning', THOUGHTS);
  });

  it('renders no steps once the reasoning has become a step and there are no steps', () => {
    const { rerender } = renderStreaming(THOUGHTS, []);

    rerender(undefined);
    expect(screen.queryByTestId('eventSteps')).not.toBeInTheDocument();
  });
});

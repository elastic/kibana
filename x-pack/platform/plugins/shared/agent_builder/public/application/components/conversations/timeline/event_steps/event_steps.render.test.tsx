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
import userEvent from '@testing-library/user-event';
import {
  createModelReasoningStep,
  createReasoningStep,
  createSubstitutionStep,
  createToolCallStep,
} from '@kbn/agent-builder-common/chat/conversation';
import { EventSteps } from './event_steps';

jest.mock('../response/chat_message_text', () => {
  // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
  const _React = require('react');
  return {
    ChatMessageText: ({ content, isStreaming }: { content: string; isStreaming?: boolean }) =>
      _React.createElement('span', { 'data-streaming': String(isStreaming ?? false) }, content),
  };
});

const renderWithProviders = (ui: React.ReactElement) =>
  render(
    <I18nProvider>
      <EuiProvider>{ui}</EuiProvider>
    </I18nProvider>
  );

const toolStep = (id: string, toolId: string) =>
  createToolCallStep({ tool_call_id: id, tool_id: toolId, params: {}, results: [] });

describe('EventSteps — single vs grouped tool calls', () => {
  it('renders a lone tool call as a plain step, without the group wrapper', () => {
    renderWithProviders(<EventSteps steps={[toolStep('tc-1', 'search')]} />);
    expect(screen.getByTestId('agentBuilderToolCallStep')).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderToolCallGroup')).not.toBeInTheDocument();
    expect(screen.queryByText(/^1 tool/)).not.toBeInTheDocument();
  });

  it('renders two consecutive tool calls inside the group wrapper', () => {
    renderWithProviders(
      <EventSteps steps={[toolStep('tc-1', 'search'), toolStep('tc-2', 'read')]} />
    );
    expect(screen.getByTestId('agentBuilderToolCallGroup')).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderToolCallStep')).not.toBeInTheDocument();
  });

  it('renders nothing when every step is hidden', () => {
    renderWithProviders(
      <EventSteps
        steps={[
          createSubstitutionStep({
            trigger: 'round_start',
            threshold_tokens: 1_000,
            substituted_tool_calls: [{ round_id: 'round-1', tool_call_id: 'tc-1' }],
          }),
        ]}
      />
    );
    expect(screen.queryByTestId('agentBuilderThinkingPanel')).not.toBeInTheDocument();
  });
});

describe('EventSteps — stopped turn threads isAborted to the labels', () => {
  it('a lone in-flight tool call reads "stopped", not "running…"', () => {
    renderWithProviders(<EventSteps steps={[toolStep('tc-1', 'search')]} isAborted />);
    expect(screen.getByText('stopped')).toBeInTheDocument();
    expect(screen.queryByText('running…')).not.toBeInTheDocument();
  });

  it('a group of in-flight tool calls reads "N tools stopped"', () => {
    renderWithProviders(
      <EventSteps steps={[toolStep('tc-1', 'search'), toolStep('tc-2', 'read')]} isAborted />
    );
    expect(screen.getByText('2 tools stopped')).toBeInTheDocument();
    expect(screen.queryByText('2 tools running…')).not.toBeInTheDocument();
  });

  it('does not append a running status to a lone tool call', () => {
    renderWithProviders(<EventSteps steps={[toolStep('tc-1', 'search')]} />);
    expect(screen.queryByText('running…')).not.toBeInTheDocument();
    expect(screen.queryByText('stopped')).not.toBeInTheDocument();
  });
});

describe('EventSteps — model reasoning', () => {
  const INTENT = 'I will search the logs.';
  const THOUGHTS = 'The user wants 404s, so the web logs index is the place to look.';
  const MORE_THOUGHTS = 'The logs show the 404s came from one crawler.';

  it('shows a collapsed "Thought" row above the intent line of its tool call group', async () => {
    renderWithProviders(
      <EventSteps
        steps={[
          createModelReasoningStep({ reasoning: THOUGHTS, tool_call_group_id: 'g1' }),
          createReasoningStep({ reasoning: INTENT, tool_call_group_id: 'g1' }),
          toolStep('tc-1', 'search'),
        ]}
      />
    );
    expect(screen.queryByText(THOUGHTS)).not.toBeInTheDocument();

    const rowsInOrder = screen
      .getAllByTestId(/^(agentBuilderModelReasoningStep|agentBuilderToolCallStep)$/)
      .map((row) => row.getAttribute('data-test-subj'));
    expect(rowsInOrder).toEqual(['agentBuilderModelReasoningStep', 'agentBuilderToolCallStep']);
    expect(screen.getByText(INTENT)).toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: 'Thought' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('agentBuilderModelReasoning')).toHaveTextContent(THOUGHTS);
    expect(screen.getByText(THOUGHTS)).toHaveAttribute('data-streaming', 'false');

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(THOUGHTS)).not.toBeInTheDocument();
  });

  it('leaves the intent line as plain text', () => {
    renderWithProviders(
      <EventSteps
        steps={[
          createModelReasoningStep({ reasoning: THOUGHTS, tool_call_group_id: 'g1' }),
          createReasoningStep({ reasoning: INTENT, tool_call_group_id: 'g1' }),
        ]}
      />
    );
    expect(screen.getByText(INTENT)).toBeInTheDocument();
    expect(screen.getByText(INTENT).closest('[aria-expanded]')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('shows one "Thought" row per LLM response, each with its own reasoning', async () => {
    renderWithProviders(
      <EventSteps
        steps={[
          createModelReasoningStep({ reasoning: THOUGHTS, tool_call_group_id: 'g1' }),
          toolStep('tc-1', 'search'),
          createModelReasoningStep({ reasoning: MORE_THOUGHTS }),
        ]}
      />
    );
    const toggles = screen.getAllByRole('button', { name: 'Thought' });
    expect(toggles).toHaveLength(2);

    await userEvent.click(toggles[1]);
    expect(screen.getByTestId('agentBuilderModelReasoning')).toHaveTextContent(MORE_THOUGHTS);
    expect(screen.queryByText(THOUGHTS)).not.toBeInTheDocument();
  });

  it('shows a "Thinking…" row, open, after the steps while the reasoning streams', () => {
    renderWithProviders(
      <EventSteps
        steps={[
          createModelReasoningStep({ reasoning: THOUGHTS, tool_call_group_id: 'g1' }),
          toolStep('tc-1', 'search'),
        ]}
        modelReasoning={MORE_THOUGHTS}
      />
    );

    const rowsInOrder = screen
      .getAllByTestId(
        /^(agentBuilderModelReasoningStep|agentBuilderToolCallStep|agentBuilderStreamingModelReasoningStep)$/
      )
      .map((row) => row.getAttribute('data-test-subj'));
    expect(rowsInOrder).toEqual([
      'agentBuilderModelReasoningStep',
      'agentBuilderToolCallStep',
      'agentBuilderStreamingModelReasoningStep',
    ]);

    const toggle = screen.getByRole('button', { name: 'Thinking…' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('agentBuilderModelReasoning')).toHaveTextContent(MORE_THOUGHTS);
    expect(screen.getByText(MORE_THOUGHTS)).toHaveAttribute('data-streaming', 'true');
  });

  it('collapses the "Thinking…" row on click', async () => {
    renderWithProviders(<EventSteps steps={[]} modelReasoning={THOUGHTS} />);

    const toggle = screen.getByRole('button', { name: 'Thinking…' });
    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(THOUGHTS)).not.toBeInTheDocument();
  });

  it('shows the streamed reasoning as it grows', () => {
    const { rerender } = renderWithProviders(<EventSteps steps={[]} modelReasoning="The user" />);
    expect(screen.getByTestId('agentBuilderModelReasoning')).toHaveTextContent('The user');

    rerender(
      <I18nProvider>
        <EuiProvider>
          <EventSteps steps={[]} modelReasoning={THOUGHTS} />
        </EuiProvider>
      </I18nProvider>
    );
    expect(screen.getByTestId('agentBuilderModelReasoning')).toHaveTextContent(THOUGHTS);
  });

  it('replaces the "Thinking…" row with a collapsed "Thought" row once the reasoning is a step', () => {
    const { rerender } = renderWithProviders(<EventSteps steps={[]} modelReasoning={THOUGHTS} />);

    rerender(
      <I18nProvider>
        <EuiProvider>
          <EventSteps steps={[createModelReasoningStep({ reasoning: THOUGHTS })]} />
        </EuiProvider>
      </I18nProvider>
    );
    expect(screen.queryByRole('button', { name: 'Thinking…' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thought' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.queryByText(THOUGHTS)).not.toBeInTheDocument();
  });

  it('renders nothing without steps or streamed reasoning', () => {
    renderWithProviders(<EventSteps steps={[]} />);
    expect(screen.queryByTestId('agentBuilderThinkingPanel')).not.toBeInTheDocument();
  });
});

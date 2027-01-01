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
import {
  createDeliveredMessageStep,
  createInterimAnswerStep,
  createSubstitutionStep,
  createToolCallStep,
} from '@kbn/agent-builder-common/chat/conversation';
import { EventActorType } from '@kbn/agent-builder-common';
import { EventSteps } from './event_steps';

jest.mock('../response/chat_message_text', () => ({
  ChatMessageText: ({
    content,
    codeBlockBackground = 'default',
  }: {
    content: string;
    codeBlockBackground?: string;
  }) => <div data-code-block-background={codeBlockBackground}>{content}</div>,
}));

jest.mock('./steps/delivered_message_step', () => ({
  DeliveredMessageStep: () => <div data-test-subj="mockDeliveredMessageStep" />,
}));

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

describe('EventSteps — steers', () => {
  it('keeps size.xl above a steer and nothing below it, where its footer row is the space', () => {
    renderWithProviders(
      <EventSteps
        steps={[
          toolStep('tc-1', 'search'),
          createDeliveredMessageStep({
            event_id: 'steer-1',
            author: { type: EventActorType.user, id: 'u1' },
            is_run_owner: true,
            message: 'Make it shorter',
            delivered_at: '2026-01-01T00:00:00.000Z',
            cycle: 1,
          }),
        ]}
      />
    );

    const steerItem = screen.getByTestId('mockDeliveredMessageStep').parentElement;
    expect(steerItem).toHaveStyleRule('margin-block-start', 'calc(32px - 16px)');
    expect(steerItem).toHaveStyleRule('margin-block-end', 'calc(-1 * 16px)');
    expect(steerItem).toHaveStyleRule('margin-inline-start', 'calc(-1 * calc(24px + 12px))');
    expect(steerItem).toHaveStyleRule('inline-size', 'calc(100% + calc(24px + 12px))');
    expect(screen.getByTestId('agentBuilderToolCallStep').parentElement).not.toHaveStyleRule(
      'margin-block-start',
      expect.anything()
    );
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

describe('EventSteps — code block background of interim answers', () => {
  const interimStep = createInterimAnswerStep({ message: 'First answer' });

  it('passes the plain background to an interim answer when asked', () => {
    renderWithProviders(<EventSteps steps={[interimStep]} codeBlockBackground="plain" />);
    expect(screen.getByText('First answer')).toHaveAttribute('data-code-block-background', 'plain');
  });

  it('keeps the default background otherwise, as in the sub-agent flyout', () => {
    renderWithProviders(<EventSteps steps={[interimStep]} />);
    expect(screen.getByText('First answer')).toHaveAttribute(
      'data-code-block-background',
      'default'
    );
  });
});

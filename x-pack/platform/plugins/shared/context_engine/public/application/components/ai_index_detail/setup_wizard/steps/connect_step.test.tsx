/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, screen } from '@testing-library/react';
import React from 'react';
import type { ChatAgents } from '../../../../hooks/use_chat_agents';
import { createChatAgents } from '../../chat_agents_test_utils';
import { createTestLayoutControls, renderWithServices, testAiIndex } from '../test_utils';
import { connectStep } from './connect_step';

jest.mock('../../../../hooks/use_memory_enabled');
jest.mock('../../../../hooks/use_chat_agents');

const { useMemoryEnabled } = jest.requireMock('../../../../hooks/use_memory_enabled');
const { useChatAgents } = jest.requireMock('../../../../hooks/use_chat_agents');

const renderStep = ({ isDone = false, isLastStep = false } = {}) => {
  const layout = createTestLayoutControls(connectStep, { isDone, isLastStep });
  const { Content } = connectStep;
  renderWithServices(
    <Content aiIndex={testAiIndex} onSaved={jest.fn()} onBusyChange={jest.fn()} layout={layout} />
  );
  return { layout };
};

const expectContinueOnly = (layout: ReturnType<typeof renderStep>['layout']) => {
  expect(screen.queryByTestId('contextSetupWizardSkip')).not.toBeInTheDocument();
  const continueButton = screen.getByTestId('contextSetupWizardContinue');
  expect(continueButton).toHaveTextContent('Continue');

  fireEvent.click(continueButton);

  expect(layout.onContinue).toHaveBeenCalledWith(undefined);
};

describe('connectStep content', () => {
  beforeAll(() => {
    document.execCommand = jest.fn(() => true);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    useMemoryEnabled.mockReturnValue(true);
    useChatAgents.mockReturnValue(createChatAgents());
  });

  it('shows the own agent prompt for this AI index with the first memory step', () => {
    renderStep();
    fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-ownAgent'));

    const codeBlock = screen.getByTestId('contextOnboardingPromptCodeBlock');
    expect(codeBlock).toHaveTextContent('adding long-term memory to the agent in this project');
    expect(codeBlock).toHaveTextContent('"my-ai-index" AI index');
    expect(codeBlock).toHaveTextContent('save the first memory through the new `remember` wrapper');
  });

  it('shows the coding agent prompt on the coding agent tab', () => {
    renderStep();

    fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-codingAgent'));

    const codeBlock = screen.getByTestId('contextOnboardingPromptCodeBlock');
    expect(codeBlock).toHaveTextContent('You are connecting this project to the "my-ai-index"');
    expect(codeBlock).toHaveTextContent('ask the user for one thing about this project');
  });

  it('shows the Chat tab first, with the agents field and no Save button of its own', () => {
    renderStep();

    expect(screen.getByTestId('contextOnboardingAgentTab-chat')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('contextChatAgentsField')).toBeInTheDocument();
    expect(screen.queryByTestId('contextChatAgentsSave')).not.toBeInTheDocument();
    expect(useChatAgents).toHaveBeenCalledWith('my-ai-index');
  });

  it('shows the agent tabs and tracks them as the setup wizard', () => {
    renderStep();
    fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-ownAgent'));

    expect(screen.getByTestId('contextOnboardingAgentTab-codingAgent')).toHaveAttribute(
      'data-ebt-element',
      'contextEngine.aiIndexDetailPage.setupWizard'
    );
    expect(screen.getByTestId('contextOnboardingCopyPromptButton')).toHaveAttribute(
      'data-ebt-element',
      'contextEngine.aiIndexDetailPage.setupWizard'
    );
  });

  it('does not name coding tools in the step description', () => {
    renderStep();

    expect(screen.getByTestId('contextSetupWizardPanel-connect')).toHaveTextContent(
      'Pick Chat agents, or connect the agent you build or a coding agent.'
    );
    expect(connectStep.texts.description).not.toMatch(/Claude Code|Cursor|Codex/);
  });

  it('does not offer Chat agents in the description without the Chat tab', () => {
    useChatAgents.mockReturnValue(createChatAgents({ isAvailable: false }));
    renderStep();

    expect(screen.queryByTestId('contextOnboardingAgentTab-chat')).not.toBeInTheDocument();
    const panel = screen.getByTestId('contextSetupWizardPanel-connect');
    expect(panel).toHaveTextContent('Connect the agent you build, or a coding agent.');
    expect(panel).not.toHaveTextContent('Pick Chat agents');
  });

  it('offers Skip, not Continue, before the first memory', () => {
    const { layout } = renderStep();

    expect(screen.queryByTestId('contextOnboardingMemoryReceived')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextSetupWizardContinue')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('contextSetupWizardSkip'));
    expect(layout.onContinue).toHaveBeenCalledWith(undefined);
  });

  it('saves the changed agents with the footer button, then goes on', () => {
    const chatAgents: ChatAgents = createChatAgents({ hasChanges: true, selectedIds: ['support'] });
    useChatAgents.mockReturnValue(chatAgents);
    const { layout } = renderStep();

    const button = screen.getByTestId('contextSetupWizardContinue');
    expect(button).toHaveTextContent('Save and continue');
    fireEvent.click(button);

    expect(layout.onContinue).toHaveBeenCalledWith(expect.any(Function));
  });

  it('keeps the save button, not Skip, while the AI index reloads after removing every agent', async () => {
    const save = jest.fn(async () => {
      // After the save no agent has the AI index and nothing is left to save.
      useChatAgents.mockReturnValue(createChatAgents());
      return true;
    });
    useChatAgents.mockReturnValue(
      createChatAgents({ hasChanges: true, hasConnectedAgent: true, save })
    );
    const { layout } = renderStep();

    fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
    const [[saveAgents]] = jest.mocked(layout.onContinue).mock.calls;
    await act(async () => {
      await saveAgents?.();
    });

    expect(save).toHaveBeenCalled();
    expect(screen.queryByTestId('contextSetupWizardSkip')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextSetupWizardContinue')).toHaveTextContent('Save and continue');
  });

  it('says Save and finish setup on the last step', () => {
    useChatAgents.mockReturnValue(createChatAgents({ hasChanges: true }));
    renderStep({ isLastStep: true });

    expect(screen.getByTestId('contextSetupWizardContinue')).toHaveTextContent(
      'Save and finish setup'
    );
  });

  it('offers Continue once a chat agent has this AI index, before any memory', () => {
    useChatAgents.mockReturnValue(createChatAgents({ hasConnectedAgent: true }));
    const { layout } = renderStep();

    expect(screen.queryByTestId('contextOnboardingMemoryReceived')).not.toBeInTheDocument();
    expectContinueOnly(layout);
  });

  it('shows the success message and keeps the prompt once the step is done', () => {
    const { layout } = renderStep({ isDone: true });
    fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-ownAgent'));

    expect(screen.getByTestId('contextOnboardingMemoryReceived')).toHaveTextContent(
      'We received your first memory'
    );
    expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).toBeInTheDocument();
    expectContinueOnly(layout);
  });

  it('offers Continue with memory off, as no memory can show the agent is connected', () => {
    useMemoryEnabled.mockReturnValue(false);
    const { layout } = renderStep();
    fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-ownAgent'));

    expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).not.toHaveTextContent(
      'save the first memory'
    );
    expectContinueOnly(layout);
  });
});

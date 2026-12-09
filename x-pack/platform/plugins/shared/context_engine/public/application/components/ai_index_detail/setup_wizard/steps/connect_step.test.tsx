/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, screen } from '@testing-library/react';
import React from 'react';
import { createTestLayoutControls, renderWithServices, testAiIndex } from '../test_utils';
import { connectStep } from './connect_step';

jest.mock('../../../../hooks/use_memory_enabled');

const { useMemoryEnabled } = jest.requireMock('../../../../hooks/use_memory_enabled');

const renderStep = ({ isDone = false } = {}) => {
  const layout = createTestLayoutControls(connectStep, { isDone });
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
  });

  it('shows the own agent prompt for this AI index with the first memory step', () => {
    renderStep();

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

  it('shows the agent tabs and tracks them as the setup wizard', () => {
    renderStep();

    expect(screen.getByTestId('contextOnboardingAgentTab-ownAgent')).toHaveAttribute(
      'aria-selected',
      'true'
    );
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
      'Connect the agent you build, or a coding agent.'
    );
    expect(connectStep.texts.description).not.toMatch(/Claude Code|Cursor|Codex/);
  });

  it('offers Skip, not Continue, before the first memory', () => {
    const { layout } = renderStep();

    expect(screen.queryByTestId('contextOnboardingMemoryReceived')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextSetupWizardContinue')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('contextSetupWizardSkip'));
    expect(layout.onContinue).toHaveBeenCalledWith(undefined);
  });

  it('shows the success message and keeps the prompt once the step is done', () => {
    const { layout } = renderStep({ isDone: true });

    expect(screen.getByTestId('contextOnboardingMemoryReceived')).toHaveTextContent(
      'We received your first memory'
    );
    expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).toBeInTheDocument();
    expectContinueOnly(layout);
  });

  it('offers Continue with memory off, as no memory can show the agent is connected', () => {
    useMemoryEnabled.mockReturnValue(false);
    const { layout } = renderStep();

    expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).not.toHaveTextContent(
      'save the first memory'
    );
    expectContinueOnly(layout);
  });
});

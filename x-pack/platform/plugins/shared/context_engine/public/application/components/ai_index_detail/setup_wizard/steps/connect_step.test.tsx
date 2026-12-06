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

describe('connectStep content', () => {
  beforeAll(() => {
    document.execCommand = jest.fn(() => true);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    useMemoryEnabled.mockReturnValue(true);
  });

  it('shows the prompt for this AI index with the memory setup step, and Skip', () => {
    renderStep();

    const codeBlock = screen.getByTestId('contextOnboardingPromptCodeBlock');
    expect(codeBlock).toHaveTextContent('"my-ai-index" AI index');
    expect(codeBlock).toHaveTextContent('ask the user for one thing about this project');
    expect(screen.getByTestId('contextSetupWizardSkip')).toBeInTheDocument();
    expect(screen.queryByTestId('contextSetupWizardContinue')).not.toBeInTheDocument();
  });

  it('waits for the agent after the copy', () => {
    renderStep();

    fireEvent.click(screen.getByTestId('contextOnboardingCopyPromptButton'));

    expect(screen.getByTestId('contextOnboardingWaitingForAgent')).toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingCopyPromptButton')).toHaveAttribute(
      'data-ebt-element',
      'contextEngine.aiIndexDetailPage.setupWizard'
    );
  });

  it('shows the agent as connected and offers Continue once the step is done', () => {
    const { layout } = renderStep({ isDone: true });

    expect(screen.getByTestId('contextOnboardingAgentConnected')).toBeInTheDocument();
    expect(screen.queryByTestId('contextOnboardingPromptCodeBlock')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

    expect(layout.onContinue).toHaveBeenCalledWith(undefined);
  });

  it('offers Continue right away with memory off, and never waits', () => {
    useMemoryEnabled.mockReturnValue(false);
    const { layout } = renderStep();

    fireEvent.click(screen.getByTestId('contextOnboardingCopyPromptButton'));

    expect(screen.queryByTestId('contextOnboardingWaitingForAgent')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).not.toHaveTextContent(
      'ask the user for one thing about this project'
    );

    fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

    expect(layout.onContinue).toHaveBeenCalledWith(undefined);
  });
});

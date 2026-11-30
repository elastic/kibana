/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, screen } from '@testing-library/react';
import React from 'react';
import type { SetupWizardProgress } from '../../../../utils/setup_wizard_view';
import { createTestLayoutControls, renderWithServices, testAiIndex } from '../test_utils';
import { getStartedStep } from './get_started_step';

jest.mock('../../../../hooks/use_memory_enabled');

const { useMemoryEnabled } = jest.requireMock('../../../../hooks/use_memory_enabled');

const renderStep = () => {
  const layout = createTestLayoutControls(getStartedStep, { isFirstStep: true });
  const { Content } = getStartedStep;
  const services = renderWithServices(
    <Content aiIndex={testAiIndex} onSaved={jest.fn()} onBusyChange={jest.fn()} layout={layout} />
  );
  return { layout, services };
};

const progress: SetupWizardProgress = {
  aiIndex: testAiIndex,
  dreaming: undefined,
  memoryCount: 0,
  isMemoryEnabled: true,
};

const memoryBoxes = ['memory', 'dreaming'];
const otherBoxes = ['sources', 'automations', 'knowledge', 'agents'];

describe('getStartedStep', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useMemoryEnabled.mockReturnValue(true);
  });

  it('is an intro step that is never done, so it never counts for finishing setup', () => {
    expect(getStartedStep.isIntro).toBe(true);
    expect(getStartedStep.isDone(progress)).toBe(false);
  });

  it('names the AI index in its title and links to how Context works', () => {
    const { services } = renderStep();

    expect(screen.getByRole('heading', { name: 'Set up my-ai-index' })).toBeInTheDocument();
    expect(
      screen.getByText(/An AI index holds the knowledge your agents search before they answer/)
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /How Context works/ })).toHaveAttribute(
      'href',
      services.docLinks.links.contextEngine.overview
    );
  });

  it('shows the whole diagram with memory', () => {
    renderStep();

    [...memoryBoxes, ...otherBoxes].forEach((box) => {
      expect(screen.getByTestId(`contextSetupWizardDiagram-${box}`)).toBeInTheDocument();
    });
    expect(screen.getByText('Agent conversations')).toBeInTheDocument();
    expect(screen.getByText('Search before answering')).toBeInTheDocument();
  });

  it('leaves out agent conversations and dreaming without memory', () => {
    useMemoryEnabled.mockReturnValue(false);
    renderStep();

    memoryBoxes.forEach((box) => {
      expect(screen.queryByTestId(`contextSetupWizardDiagram-${box}`)).not.toBeInTheDocument();
    });
    otherBoxes.forEach((box) => {
      expect(screen.getByTestId(`contextSetupWizardDiagram-${box}`)).toBeInTheDocument();
    });
  });

  it.each([
    [true, /Agent conversations go through dreaming/],
    [false, /^Your data and apps go through automations/],
  ])('tells screen readers the flow (memory: %s)', (isMemoryEnabled, label) => {
    useMemoryEnabled.mockReturnValue(isMemoryEnabled);
    renderStep();

    expect(screen.getByRole('img', { name: label })).toBe(
      screen.getByTestId('contextSetupWizardDiagram')
    );
  });

  describe('moving the mouse over the diagram', () => {
    const hoverWithAnimations = (playStates: AnimationPlayState[]) => {
      const animations = playStates.map((playState) => ({ playState, play: jest.fn() }));
      renderStep();
      const wrapper = screen.getByTestId('contextSetupWizardDiagram').parentElement as HTMLElement;
      wrapper.getAnimations = jest.fn(() => animations as unknown as Animation[]);
      fireEvent.mouseEnter(wrapper);
      return animations;
    };

    it('plays the dots again once they stopped', () => {
      const animations = hoverWithAnimations(['finished', 'finished']);

      animations.forEach(({ play }) => expect(play).toHaveBeenCalledTimes(1));
    });

    it('does not restart dots that still move', () => {
      const animations = hoverWithAnimations(['finished', 'running']);

      animations.forEach(({ play }) => expect(play).not.toHaveBeenCalled());
    });
  });

  it('nothing in the diagram is clickable', () => {
    renderStep();

    const diagram = screen.getByTestId('contextSetupWizardDiagram');
    expect(diagram.querySelectorAll('a, button, [role="button"], [tabindex]')).toHaveLength(0);
  });

  it('has Exit setup and Continue, but no Skip or Back', () => {
    const { layout } = renderStep();

    expect(screen.queryByTestId('contextSetupWizardSkip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextSetupWizardBack')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
    fireEvent.click(screen.getByTestId('contextSetupWizardExit'));

    expect(layout.onContinue).toHaveBeenCalledWith(undefined);
    expect(layout.onExit).toHaveBeenCalled();
  });
});

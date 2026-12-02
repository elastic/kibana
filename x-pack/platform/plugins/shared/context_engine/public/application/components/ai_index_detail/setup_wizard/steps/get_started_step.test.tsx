/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, screen } from '@testing-library/react';
import React from 'react';
import type { SetupWizardProgress } from '../../../../utils/setup_wizard_view';
import { createTestLayoutControls, renderWithServices, testAiIndex } from '../test_utils';
import { getStartedStep } from './get_started_step';

jest.mock('../../../../hooks/use_memory_enabled');

// React Flow needs a real browser layout. The step's own part is which boxes and labels it passes.
jest.mock('@xyflow/react', () => ({
  ...jest.requireActual('@xyflow/react'),
  ReactFlow: ({
    nodes,
    edges,
  }: {
    nodes: Array<{ id: string; data: { title: string; subtitle: string } }>;
    edges: Array<{
      id: string;
      data?: { label?: string; labelTestSubj?: string; isPlaying?: boolean };
    }>;
  }) => (
    <ul>
      {nodes.map(({ id, data: { title, subtitle } }) => (
        <li key={id} data-test-subj={`contextSetupWizardDiagram-${id}`}>
          <span>{title}</span>
          <span>{subtitle}</span>
        </li>
      ))}
      {edges.map(({ id, data }) => (
        <li key={id} data-test-subj={`edge-${id}`} data-playing={String(data?.isPlaying)}>
          {data?.label && (
            <span data-test-subj={`contextSetupWizardDiagram-${data.labelTestSubj}`}>
              {data.label}
            </span>
          )}
        </li>
      ))}
    </ul>
  ),
}));

const { useMemoryEnabled } = jest.requireMock('../../../../hooks/use_memory_enabled');

const renderStep = () => {
  const layout = createTestLayoutControls(getStartedStep, { isFirstStep: true });
  const { Content } = getStartedStep;
  const services = renderWithServices(
    <Content aiIndex={testAiIndex} onSaved={jest.fn()} onBusyChange={jest.fn()} layout={layout} />
  );
  return { layout, services };
};

/** The diagram loads lazily, so it shows after a moment. */
const renderDiagram = async () => {
  renderStep();
  return screen.findByTestId('contextSetupWizardDiagram');
};

const progress: SetupWizardProgress = {
  aiIndex: testAiIndex,
  dreaming: undefined,
  hasSessionMemory: false,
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

  it('shows the whole diagram with memory', async () => {
    await renderDiagram();

    [...memoryBoxes, ...otherBoxes].forEach((box) => {
      expect(screen.getByTestId(`contextSetupWizardDiagram-${box}`)).toBeInTheDocument();
    });
    expect(screen.getByText('Agent conversations')).toBeInTheDocument();
    expect(screen.getByText('Search before answering')).toBeInTheDocument();
  });

  it('leaves out agent conversations and dreaming without memory', async () => {
    useMemoryEnabled.mockReturnValue(false);
    await renderDiagram();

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
  ])('tells screen readers the flow (memory: %s)', async (isMemoryEnabled, label) => {
    useMemoryEnabled.mockReturnValue(isMemoryEnabled);
    const diagram = await renderDiagram();

    expect(screen.getByRole('img', { name: label })).toBe(diagram);
  });

  describe('dots', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const isPlaying = () =>
      screen.getByTestId('edge-sources-knowledge').getAttribute('data-playing') === 'true';

    it('stop after a few runs, and play again when the mouse moves over the diagram', async () => {
      const diagram = await renderDiagram();
      expect(isPlaying()).toBe(true);

      act(() => jest.advanceTimersByTime(10_000));
      expect(isPlaying()).toBe(false);

      fireEvent.mouseEnter(diagram.parentElement!);
      expect(isPlaying()).toBe(true);

      act(() => jest.advanceTimersByTime(10_000));
      expect(isPlaying()).toBe(false);
    });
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, screen } from '@testing-library/react';
import React, { useState } from 'react';
import type { AiIndexDreamingConfig } from '../../../../../../common/dreaming';
import type { LoadedDreamingTemplate } from '../../../../../../common/dreaming_templates';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../../common/telemetry';
import type { SetupWizardProgress } from '../../../../utils/setup_wizard_view';
import { createTestLayoutControls, renderWithServices, testAiIndex } from '../test_utils';
import { dreamingStep } from './dreaming_step';

jest.mock('../../../../hooks/use_apply_dreaming_template');
jest.mock('../../../../hooks/use_dreaming_templates');
jest.mock('../../../../hooks/use_ai_index_dreaming');
jest.mock('../../../../hooks/use_save_dreaming_config');

const { useApplyDreamingTemplate } = jest.requireMock(
  '../../../../hooks/use_apply_dreaming_template'
);
const { useDreamingTemplates } = jest.requireMock('../../../../hooks/use_dreaming_templates');
const { useAiIndexDreaming } = jest.requireMock('../../../../hooks/use_ai_index_dreaming');
const { useSaveDreamingConfig } = jest.requireMock('../../../../hooks/use_save_dreaming_config');

const SUPPORT: LoadedDreamingTemplate = {
  id: 'customer_support',
  name: 'Customer support',
  description: 'Solutions from resolved tickets.',
  summary: 'Customer support knowledge base.',
  rationale: 'Support knowledge centers on issues.',
  dreaming: {
    instructions: 'Record confirmed fixes.',
    facts: [{ type: 'solution', description: 'A confirmed fix.' }],
    entities: { nodes: [{ type: 'issue', description: 'A known problem.' }] },
  },
};

const LEGAL: LoadedDreamingTemplate = {
  id: 'legal_assistant',
  name: 'Legal assistant',
  description: 'Obligations from contracts.',
  summary: 'Legal knowledge.',
  rationale: 'Rules and the documents that apply them.',
  dreaming: { facts: [{ type: 'obligation' }] },
};

const SAVED_DREAMING: AiIndexDreamingConfig = {
  enabled: true,
  schedule: { interval: '6h' },
  instructions: 'Record confirmed fixes.',
  facts: [{ type: 'solution', description: 'A confirmed fix.' }],
};

const { setupWizard: setupWizardAction } = CONTEXT_ENGINE_UI_EBT.action;

const mockApplyTemplate = jest.fn();
const mockSaveConfig = jest.fn();

const renderStep = ({ isDone = false, isBusy = false, isLastStep = false } = {}) => {
  const layout = createTestLayoutControls(dreamingStep, { isDone, isBusy, isLastStep });
  const { Content } = dreamingStep;
  renderWithServices(
    <Content aiIndex={testAiIndex} onSaved={jest.fn()} onBusyChange={jest.fn()} layout={layout} />
  );
  return layout;
};

const ChangingLayoutStep = ({ onContinue }: { onContinue: jest.Mock }) => {
  const [isDone, setIsDone] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const layout = createTestLayoutControls(dreamingStep, { isDone, isBusy, onContinue });
  const { Content } = dreamingStep;
  return (
    <>
      <button onClick={() => setIsDone(true)}>mark done</button>
      <button onClick={() => setIsBusy(true)}>mark busy</button>
      <Content aiIndex={testAiIndex} onSaved={jest.fn()} onBusyChange={jest.fn()} layout={layout} />
    </>
  );
};

const pickTemplate = (id: string) =>
  fireEvent.click(screen.getByTestId(`contextDreamingTemplateOption-${id}`));

const progress: SetupWizardProgress = {
  aiIndex: testAiIndex,
  dreaming: undefined,
  hasSessionMemory: false,
  isMemoryEnabled: true,
};

describe('dreamingStep', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockApplyTemplate.mockResolvedValue(true);
    useApplyDreamingTemplate.mockReturnValue({
      applyTemplate: mockApplyTemplate,
      isSaving: false,
    });
    useDreamingTemplates.mockReturnValue({
      templates: [SUPPORT, LEGAL],
      isLoading: false,
      error: undefined,
    });
    mockSaveConfig.mockResolvedValue(true);
    useSaveDreamingConfig.mockReturnValue({ saveConfig: mockSaveConfig, isSaving: false });
    useAiIndexDreaming.mockReturnValue({
      dreaming: SAVED_DREAMING,
      workflowIds: [],
      isLoading: false,
      isError: false,
    });
  });

  it('is shown only with memory', () => {
    expect(dreamingStep.isAvailable?.(progress)).toBe(true);
    expect(dreamingStep.isAvailable?.({ ...progress, isMemoryEnabled: false })).toBe(false);
  });

  it('is done once dreaming is set up', () => {
    expect(dreamingStep.isDone(progress)).toBe(false);
    expect(dreamingStep.isDone({ ...progress, dreaming: { enabled: true } })).toBe(true);
  });

  it('opens with no template picked, and Skip moves on without saving', () => {
    const { onContinue } = renderStep();

    expect(screen.getByTestId('contextDreamingTemplateOption-customer_support')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.queryByTestId('contextDreamingConfigFacts')).not.toBeInTheDocument();
    const skipButton = screen.getByTestId('contextSetupWizardSkip');
    expect(skipButton).toHaveTextContent('Skip');
    expect(skipButton).toHaveAttribute('data-ebt-action', setupWizardAction.SKIP);

    fireEvent.click(skipButton);

    expect(onContinue).toHaveBeenCalledWith(undefined);
  });

  it('shows the template description and its fact types once a template is picked', () => {
    renderStep();

    pickTemplate('customer_support');

    expect(screen.getByTestId('contextSetupWizardDreamingAbout')).toHaveTextContent(
      'Solutions from resolved tickets.'
    );
    expect(screen.getByTestId('contextDreamingConfigFact-solution')).toBeInTheDocument();
    expect(screen.getByTestId('contextSetupWizardContinue')).toBeEnabled();
    expect(screen.getByTestId('contextSetupWizardContinue')).toHaveAttribute(
      'data-ebt-action',
      setupWizardAction.SAVE_AND_CONTINUE
    );
  });

  it('shows the description filled from the template, and entities off', () => {
    renderStep();

    pickTemplate('customer_support');

    expect(screen.getByTestId('contextSetupWizardDreamingSummary')).toHaveValue(
      'Customer support knowledge base.'
    );
    expect(screen.getByTestId('contextDreamingConfigEntitiesSwitch')).not.toBeChecked();
  });

  it('shows a hint when dreaming would learn nothing, and Skip moves on without saving', () => {
    const { onContinue } = renderStep();

    pickTemplate('legal_assistant');
    fireEvent.click(screen.getByRole('button', { name: 'Delete obligation' }));

    expect(screen.getByTestId('contextSetupWizardDreamingLearnsNothing')).toHaveTextContent(
      'Add a fact type, or turn on entities and add an entity type'
    );
    fireEvent.click(screen.getByTestId('contextSetupWizardSkip'));

    expect(onContinue).toHaveBeenCalledWith(undefined);
  });

  it('starts from scratch with no fact types', () => {
    renderStep();

    pickTemplate('custom');

    expect(screen.queryByTestId(/^contextDreamingConfigFact-/)).not.toBeInTheDocument();
    expect(screen.getByTestId('contextSetupWizardSkip')).toBeEnabled();

    fireEvent.click(screen.getByTestId('contextDreamingConfigEntitiesSwitch'));

    expect(screen.getByTestId('contextSetupWizardSkip')).toBeEnabled();
    expect(screen.getByTestId('contextSetupWizardDreamingLearnsNothing')).toHaveTextContent(
      'add an entity type'
    );
  });

  it('Continue saves the picked template with the edited description', async () => {
    const { onContinue } = renderStep();

    pickTemplate('customer_support');
    fireEvent.change(screen.getByTestId('contextSetupWizardDreamingSummary'), {
      target: { value: 'Acme support.' },
    });
    fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

    const [save] = jest.mocked(onContinue).mock.calls[0];
    expect(await save?.()).toBe(true);
    expect(mockApplyTemplate).toHaveBeenCalledWith({
      aiIndexId: testAiIndex.id,
      config: {
        instructions: 'Acme support.\n\nRecord confirmed fixes.',
        facts: SUPPORT.dreaming.facts,
        entities: null,
        relationships: [],
      },
      budget: 'normal',
    });
  });

  describe('budget', () => {
    const slider = () => screen.getByTestId('contextBudgetSliderRange');
    const pick = (detent: number) =>
      fireEvent.change(slider(), { target: { value: String(detent) } });

    it('shows the slider with Normal preselected on first setup, without schedule or maintenance knobs', () => {
      renderStep();

      expect(slider()).toHaveValue('1');
      expect(screen.getByTestId('contextBudgetSummary')).toHaveTextContent('every 24h');
      expect(screen.queryByTestId('contextAiIndexDreamingInterval')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextAiIndexMaintenanceEnabled')).not.toBeInTheDocument();
    });

    it('saves the picked tier with the template', async () => {
      const { onContinue } = renderStep();

      pick(2);
      pickTemplate('customer_support');
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

      const [save] = jest.mocked(onContinue).mock.calls[0];
      expect(await save?.()).toBe(true);
      expect(mockApplyTemplate).toHaveBeenCalledWith(expect.objectContaining({ budget: 'heavy' }));
    });

    it('links to settings on Custom, and saves Custom', async () => {
      const { onContinue } = renderStep();

      expect(
        screen.queryByTestId('contextSetupWizardDreamingCustomBudget')
      ).not.toBeInTheDocument();
      pick(3);

      expect(screen.getByTestId('contextSetupWizardDreamingCustomBudget')).toHaveTextContent(
        'Change them in Settings'
      );
      expect(screen.getByTestId('contextSetupWizardDreamingSettingsLink')).toBeInTheDocument();
      pickTemplate('customer_support');
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
      const [save] = jest.mocked(onContinue).mock.calls[0];
      await save?.();
      expect(mockApplyTemplate).toHaveBeenCalledWith(expect.objectContaining({ budget: 'custom' }));
    });

    it('shows the stored tier of a set up index, and saves a changed one with the whole config', async () => {
      useAiIndexDreaming.mockReturnValue({
        dreaming: SAVED_DREAMING,
        budget: 'light',
        workflowIds: [],
        isLoading: false,
        isError: false,
      });
      const { onContinue } = renderStep({ isDone: true });

      expect(slider()).toHaveValue('0');
      pick(2);
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

      const [save] = jest.mocked(onContinue).mock.calls[0];
      expect(await save?.()).toBe(true);
      expect(mockSaveConfig).toHaveBeenCalledWith({
        aiIndexId: testAiIndex.id,
        config: expect.objectContaining({
          enabled: true,
          schedule: { interval: '6h' },
          maintenance: expect.objectContaining({ enabled: true, sweep_size: 500 }),
        }),
        budget: 'heavy',
      });
    });

    it('shows Custom for a set up index that has no budget, with the settings link in its description', () => {
      renderStep({ isDone: true });

      expect(slider()).toHaveValue('3');
      expect(screen.getByTestId('contextSetupWizardDreamingSettingsLink')).toBeInTheDocument();
    });
  });

  it('keeps a setup made elsewhere meanwhile: Continue saves nothing', () => {
    const onContinue = jest.fn();
    renderWithServices(<ChangingLayoutStep onContinue={onContinue} />);

    pickTemplate('customer_support');
    fireEvent.click(screen.getByText('mark done'));
    fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

    expect(onContinue).toHaveBeenCalledWith(undefined);
  });

  it('locks the pills and the config editor while the wizard saves', () => {
    renderWithServices(<ChangingLayoutStep onContinue={jest.fn()} />);

    pickTemplate('customer_support');
    fireEvent.click(screen.getByText('mark busy'));

    expect(screen.getByTestId('contextDreamingTemplateOption-legal_assistant')).toBeDisabled();
    expect(screen.getByTestId('contextDreamingConfigFact-solution-delete')).toBeDisabled();
    expect(screen.getByTestId('contextDreamingConfigFacts-add')).toBeDisabled();
    expect(screen.getByTestId('contextDreamingConfigEntitiesSwitch')).toBeDisabled();
    expect(screen.getByTestId('contextSetupWizardDreamingSummary')).toBeDisabled();
  });

  it('reports a failed save, so the wizard stays on the step', async () => {
    mockApplyTemplate.mockResolvedValue(false);
    const { onContinue } = renderStep();

    pickTemplate('customer_support');
    fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

    const [save] = jest.mocked(onContinue).mock.calls[0];
    expect(await save?.()).toBe(false);
  });

  it('shows an error when the templates fail to load, and still saves a Custom setup', async () => {
    useDreamingTemplates.mockReturnValue({
      templates: [],
      isLoading: false,
      error: new Error('Boom'),
    });
    const { onContinue } = renderStep();

    expect(screen.getByTestId('contextDreamingTemplatesError')).toHaveTextContent('Boom');
    expect(screen.getByTestId('contextSetupWizardSkip')).toBeEnabled();

    pickTemplate('custom');
    fireEvent.click(screen.getByTestId('contextDreamingConfigFacts-add'));
    fireEvent.change(screen.getByTestId('contextDreamingTypeModalName'), {
      target: { value: 'Incident Cause' },
    });
    fireEvent.click(screen.getByTestId('contextDreamingTypeModalSave'));
    fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

    const [save] = jest.mocked(onContinue).mock.calls[0];
    expect(await save?.()).toBe(true);
    expect(mockApplyTemplate).toHaveBeenCalledWith({
      aiIndexId: testAiIndex.id,
      config: {
        facts: [{ type: 'incident_cause' }],
        entities: null,
        relationships: [],
      },
      budget: 'normal',
    });
  });

  describe('on a done step', () => {
    it('shows the saved instructions and fact types, and Continue saves nothing', () => {
      const { onContinue } = renderStep({ isDone: true });

      expect(screen.getByTestId('contextAiIndexDreamingInstructions')).toHaveValue(
        'Record confirmed fixes.'
      );
      expect(screen.getByTestId('contextDreamingConfigFact-solution')).toBeInTheDocument();
      expect(screen.queryByTestId('contextDreamingTemplateOption-customer_support')).toBeNull();
      expect(
        screen.getByText(/Dreaming is set up\. You can change what it learns here\./)
      ).toBeInTheDocument();
      expect(screen.getByTestId('contextSetupWizardDreamingSettingsLink')).toHaveTextContent(
        'Settings'
      );
      expect(screen.queryByText(/Start from your agent’s use case/)).toBeNull();
      expect(screen.getByTestId('contextSetupWizardContinue')).toHaveTextContent('Continue');

      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

      expect(onContinue).toHaveBeenCalledWith(undefined);
    });

    it('offers Save and continue after an edit, and saves the whole config', async () => {
      const { onContinue } = renderStep({ isDone: true });

      fireEvent.change(screen.getByTestId('contextAiIndexDreamingInstructions'), {
        target: { value: 'Record every fix.' },
      });
      const continueButton = screen.getByTestId('contextSetupWizardContinue');
      expect(continueButton).toHaveTextContent('Save and continue');
      fireEvent.click(continueButton);

      const [save] = jest.mocked(onContinue).mock.calls[0];
      expect(await save?.()).toBe(true);
      expect(mockSaveConfig).toHaveBeenCalledWith({
        aiIndexId: testAiIndex.id,
        config: {
          enabled: true,
          schedule: { interval: '6h' },
          instructions: 'Record every fix.',
          facts: SAVED_DREAMING.facts,
          entities: null,
          relationships: [],
        },
      });
    });

    it('keeps the Save and continue label after the save, while the wizard moves on', async () => {
      const { onContinue } = renderStep({ isDone: true });

      fireEvent.change(screen.getByTestId('contextAiIndexDreamingInstructions'), {
        target: { value: 'Record every fix.' },
      });
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
      const [save] = jest.mocked(onContinue).mock.calls[0];
      await act(async () => {
        await save?.();
      });

      expect(screen.getByTestId('contextSetupWizardContinue')).toHaveTextContent(
        'Save and continue'
      );
    });

    it('says Save and finish setup on the last step', () => {
      renderStep({ isDone: true, isLastStep: true });

      fireEvent.change(screen.getByTestId('contextAiIndexDreamingInstructions'), {
        target: { value: 'Record every fix.' },
      });

      expect(screen.getByTestId('contextSetupWizardContinue')).toHaveTextContent(
        'Save and finish setup'
      );
    });

    it('blocks saving an edit that learns nothing, with a hint', () => {
      renderStep({ isDone: true });

      fireEvent.click(screen.getByRole('button', { name: 'Delete solution' }));

      expect(screen.getByTestId('contextSetupWizardContinue')).toBeDisabled();
      expect(screen.getByTestId('contextSetupWizardDreamingLearnsNothing')).toBeInTheDocument();
    });

    it('locks the rows while the wizard saves', () => {
      renderStep({ isDone: true, isBusy: true });

      expect(screen.getByTestId('contextAiIndexDreamingInstructions')).toBeDisabled();
      expect(screen.getByTestId('contextDreamingConfigFact-solution-delete')).toBeDisabled();
    });
  });
});

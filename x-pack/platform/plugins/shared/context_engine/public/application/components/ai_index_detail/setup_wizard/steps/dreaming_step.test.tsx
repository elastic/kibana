/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createMockWorkflowsCapabilities } from '@kbn/workflows-ui/mocks';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { AiIndexDreamingConfig } from '../../../../../../common/dreaming';
import type { LoadedDreamingTemplate } from '../../../../../../common/dreaming_templates';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../../common/telemetry';
import type { SetupWizardProgress } from '../../../../utils/setup_wizard_view';
import { normalRunSettings } from '../../settings/run_settings_fixture';
import { createTestLayoutControls, renderWithServices, testAiIndex } from '../test_utils';
import { dreamingStep } from './dreaming_step';

jest.mock('../../../../hooks/use_dreaming_templates');
jest.mock('../../../../hooks/use_ai_index_dreaming');
jest.mock('../../../../hooks/use_save_dreaming_config');
jest.mock('../../../../hooks/use_run_settings');
jest.mock('../../../../hooks/use_run_settings_actions');
const mockCapabilities = jest.fn();
jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  useWorkflowsCapabilities: () => mockCapabilities(),
}));

const { useDreamingTemplates } = jest.requireMock('../../../../hooks/use_dreaming_templates');
const { useAiIndexDreaming } = jest.requireMock('../../../../hooks/use_ai_index_dreaming');
const { useSaveDreamingConfig } = jest.requireMock('../../../../hooks/use_save_dreaming_config');
const { useRunSettings } = jest.requireMock('../../../../hooks/use_run_settings');
const { useRunSettingsActions } = jest.requireMock('../../../../hooks/use_run_settings_actions');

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
    relationships: [{ type: 'affects' }],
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

const mockSaveConfig = jest.fn();
const mockSaveRunSettings = jest.fn();

const renderStep = ({ isDone = false, isBusy = false, isLastStep = false } = {}) => {
  const layout = createTestLayoutControls(dreamingStep, { isDone, isBusy, isLastStep });
  const { Content } = dreamingStep;
  renderWithServices(
    <Content aiIndex={testAiIndex} onSaved={jest.fn()} onBusyChange={jest.fn()} layout={layout} />
  );
  return layout;
};

const useDreaming = (dreaming: AiIndexDreamingConfig | undefined) =>
  useAiIndexDreaming.mockReturnValue({
    dreaming,
    workflowIds: [],
    isLoading: false,
    isError: false,
  });

const pickStartingPoint = async (id: string) => {
  await userEvent.click(screen.getByTestId('contextDreamingStartingPoint'));
  fireEvent.click(await screen.findByTestId(`contextDreamingStartingPoint-${id}`));
};

const chooseTier = (index: number) =>
  fireEvent.change(screen.getByTestId('contextSetupWizardDreamingBudget'), {
    target: { value: String(index) },
  });

const progress: SetupWizardProgress = {
  aiIndex: testAiIndex,
  dreaming: undefined,
  hasSessionMemory: false,
  isMemoryEnabled: true,
};

describe('dreamingStep', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCapabilities.mockReturnValue(createMockWorkflowsCapabilities());
    useDreamingTemplates.mockReturnValue({
      templates: [SUPPORT, LEGAL],
      isLoading: false,
      error: undefined,
    });
    mockSaveConfig.mockResolvedValue(true);
    mockSaveRunSettings.mockResolvedValue({ budget: 'normal' });
    useSaveDreamingConfig.mockReturnValue({ saveConfig: mockSaveConfig, isSaving: false });
    useRunSettingsActions.mockReturnValue({ save: mockSaveRunSettings });
    useRunSettings.mockReturnValue({
      runSettings: normalRunSettings({ budget: 'heavy' }),
      isLoading: false,
      isError: false,
    });
    useDreaming(SAVED_DREAMING);
  });

  it('is shown only with memory', () => {
    expect(dreamingStep.isAvailable?.(progress)).toBe(true);
    expect(dreamingStep.isAvailable?.({ ...progress, isMemoryEnabled: false })).toBe(false);
  });

  it('is done once dreaming is set up', () => {
    expect(dreamingStep.isDone(progress)).toBe(false);
    expect(dreamingStep.isDone({ ...progress, dreaming: { enabled: true } })).toBe(true);
  });

  it('is called Shape dreaming', () => {
    expect(dreamingStep.texts.stepTitle).toBe('Shape dreaming');
    expect(dreamingStep.texts.title).toBe('Shape dreaming');
  });

  describe('when dreaming is not set up', () => {
    beforeEach(() => {
      useDreaming({ enabled: false });
      useRunSettings.mockReturnValue({
        runSettings: normalRunSettings({ budget: 'normal', dreaming_status: 'not_set_up' }),
        isLoading: false,
        isError: false,
      });
    });

    it('shows the starting point, instructions, a types summary, Customize types and the budget', () => {
      renderStep();

      expect(screen.getByTestId('contextDreamingStartingPoint')).toBeInTheDocument();
      expect(screen.getByTestId('contextSetupWizardDreamingInstructions')).toBeInTheDocument();
      expect(screen.getByTestId('contextSetupWizardDreamingCustomizeTypes')).toHaveTextContent(
        'Customize types'
      );
      const budget = screen.getByTestId('contextSetupWizardDreamingBudget');
      expect(budget).toBeInTheDocument();
      expect(screen.getByText('Light')).toBeInTheDocument();
      expect(screen.getByText('Normal')).toBeInTheDocument();
      expect(screen.getByText('Heavy')).toBeInTheDocument();
    });

    it('has no Custom tick and none of the Customize settings', () => {
      renderStep();

      expect(screen.queryByText('Custom')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextRunSettingsKnobs')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextRunSettingsLearnEvery')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextRunSettingsTidyUpSwitch')).not.toBeInTheDocument();
    });

    it('opens with nothing picked, and Skip moves on without saving', () => {
      const { onContinue } = renderStep();
      const skipButton = screen.getByTestId('contextSetupWizardSkip');
      expect(skipButton).toHaveTextContent('Skip');
      expect(skipButton).toHaveAttribute('data-ebt-action', setupWizardAction.SKIP);

      fireEvent.click(skipButton);

      expect(onContinue).toHaveBeenCalledWith(undefined);
      expect(mockSaveConfig).not.toHaveBeenCalled();
    });

    it('fills the instructions and summarizes the types once a starting point is picked', async () => {
      renderStep();

      await pickStartingPoint('customer_support');

      expect(screen.getByTestId('contextSetupWizardDreamingInstructions')).toHaveValue(
        'Customer support knowledge base.\n\nRecord confirmed fixes.'
      );
      const summary = screen.getByTestId('contextSetupWizardDreamingTypesSummary');
      expect(summary).toHaveTextContent('1 fact type');
      expect(summary).toHaveTextContent('1 entity type');
      expect(summary).toHaveTextContent('1 relationship type');
      expect(screen.getByTestId('contextSetupWizardContinue')).toBeEnabled();
      expect(screen.getByTestId('contextSetupWizardContinue')).toHaveAttribute(
        'data-ebt-action',
        setupWizardAction.SAVE_AND_CONTINUE
      );
    });

    it('stores the budget, then turns dreaming on, on Save and continue', async () => {
      const calls: string[] = [];
      mockSaveRunSettings.mockImplementation(async () => (calls.push('budget'), {}));
      mockSaveConfig.mockImplementation(async () => (calls.push('content'), true));
      const layout = renderStep();

      await pickStartingPoint('customer_support');
      chooseTier(2);
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
      const [save] = (layout.onContinue as jest.Mock).mock.calls[0];
      await save();

      expect(calls).toEqual(['budget', 'content']);
      expect(mockSaveRunSettings).toHaveBeenCalledWith({ budget: 'heavy' });
      expect(mockSaveConfig).toHaveBeenCalledWith({
        aiIndexId: testAiIndex.id,
        config: expect.objectContaining({
          enabled: true,
          instructions: 'Customer support knowledge base.\n\nRecord confirmed fixes.',
          facts: [{ type: 'solution', description: 'A confirmed fix.' }],
          entities: SUPPORT.dreaming.entities,
          relationships: SUPPORT.dreaming.relationships,
        }),
      });
    });

    it('lands on Normal when the budget is left alone', async () => {
      const layout = renderStep();

      await pickStartingPoint('legal_assistant');
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
      await (layout.onContinue as jest.Mock).mock.calls[0][0]();

      expect(mockSaveRunSettings).toHaveBeenCalledWith({ budget: 'normal', budget_only: true });
    });

    it('does not save the content and stays on the step when the budget fails to save', async () => {
      mockSaveRunSettings.mockResolvedValue(undefined);
      const layout = renderStep();

      await pickStartingPoint('legal_assistant');
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
      const saved = await (layout.onContinue as jest.Mock).mock.calls[0][0]();

      expect(saved).toBe(false);
      expect(mockSaveConfig).not.toHaveBeenCalled();
    });

    it('sets dreaming up on its defaults, without storing a budget, without the Workflows update privilege', async () => {
      mockCapabilities.mockReturnValue({
        ...createMockWorkflowsCapabilities(),
        canUpdateWorkflow: false,
      });
      const layout = renderStep();

      expect(screen.getByTestId('contextSetupWizardDreamingBudget')).toBeDisabled();
      expect(screen.getByText(/Workflows update privilege/)).toBeInTheDocument();
      await pickStartingPoint('legal_assistant');
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
      const saved = await (layout.onContinue as jest.Mock).mock.calls[0][0]();

      expect(saved).toBe(true);
      expect(mockSaveRunSettings).not.toHaveBeenCalled();
      expect(mockSaveConfig).toHaveBeenCalled();
    });

    it('stores only the budget when only the budget changed', async () => {
      const layout = renderStep();

      chooseTier(0);
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
      await (layout.onContinue as jest.Mock).mock.calls[0][0]();

      expect(mockSaveRunSettings).toHaveBeenCalledWith({ budget: 'light' });
      expect(mockSaveConfig).not.toHaveBeenCalled();
    });

    it('shows a hint when dreaming would learn nothing, and does not allow saving it', async () => {
      renderStep();

      await pickStartingPoint('custom');

      expect(screen.getByTestId('contextSetupWizardDreamingLearnsNothing')).toHaveTextContent(
        'Add a fact type, or turn on entities and add an entity type'
      );
      expect(screen.getByTestId('contextSetupWizardContinue')).toBeDisabled();
    });

    it('lets the user customize the types in the step', async () => {
      renderStep();
      await pickStartingPoint('legal_assistant');

      await userEvent.click(screen.getByTestId('contextSetupWizardDreamingCustomizeTypes'));
      fireEvent.click(await screen.findByRole('button', { name: 'Delete obligation' }));

      await waitFor(() =>
        expect(screen.getByTestId('contextSetupWizardDreamingLearnsNothing')).toBeInTheDocument()
      );
    });

    it('shows an error when the starting points cannot load', () => {
      useDreamingTemplates.mockReturnValue({
        templates: [],
        isLoading: false,
        error: new Error('no templates'),
      });
      renderStep();

      expect(screen.getByTestId('contextDreamingTemplatesError')).toHaveTextContent('no templates');
    });
  });

  describe('when dreaming is already set up', () => {
    it('shows what is saved, with the saved budget', () => {
      renderStep({ isDone: true });

      expect(screen.getByTestId('contextSetupWizardDreamingInstructions')).toHaveValue(
        'Record confirmed fixes.'
      );
      expect(screen.getByTestId('contextSetupWizardDreamingTypesSummary')).toHaveTextContent(
        '1 fact type'
      );
      expect(screen.getByTestId('contextSetupWizardDreamingBudget')).toHaveValue('2');
    });

    it('saves edited instructions without touching how often dreaming runs or the budget', async () => {
      const layout = renderStep({ isDone: true });

      fireEvent.change(screen.getByTestId('contextSetupWizardDreamingInstructions'), {
        target: { value: 'Record the fix.' },
      });
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
      await (layout.onContinue as jest.Mock).mock.calls[0][0]();

      expect(mockSaveConfig).toHaveBeenCalledWith({
        aiIndexId: testAiIndex.id,
        config: expect.objectContaining({
          enabled: true,
          schedule: { interval: '6h' },
          instructions: 'Record the fix.',
        }),
      });
      expect(mockSaveRunSettings).not.toHaveBeenCalled();
    });

    it('saves a different budget as a tier', async () => {
      const layout = renderStep({ isDone: true });

      chooseTier(0);
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
      await (layout.onContinue as jest.Mock).mock.calls[0][0]();

      expect(mockSaveRunSettings).toHaveBeenCalledWith({ budget: 'light' });
      expect(mockSaveConfig).not.toHaveBeenCalled();
    });

    it('does not overwrite a Custom budget by touching the slider on the tier it shows', async () => {
      useRunSettings.mockReturnValue({
        runSettings: normalRunSettings({ budget: 'custom', based_on: 'heavy' }),
        isLoading: false,
        isError: false,
      });
      const layout = renderStep({ isDone: true });

      expect(screen.getByTestId('contextSetupWizardDreamingBudget')).toHaveValue('2');
      chooseTier(2);
      fireEvent.change(screen.getByTestId('contextSetupWizardDreamingInstructions'), {
        target: { value: 'Record the fix.' },
      });
      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));
      await (layout.onContinue as jest.Mock).mock.calls[0][0]();

      expect(mockSaveConfig).toHaveBeenCalled();
      expect(mockSaveRunSettings).not.toHaveBeenCalled();
    });

    it('continues without saving when nothing changed', () => {
      const { onContinue } = renderStep({ isDone: true });

      fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

      expect(onContinue).toHaveBeenCalledWith(undefined);
    });

    it('links to Settings', () => {
      renderStep({ isDone: true });

      expect(screen.getByTestId('contextSetupWizardDreamingSettingsLink')).toHaveAttribute(
        'data-ebt-action',
        setupWizardAction.OPEN_SETTINGS
      );
    });
  });

  it('shows a skeleton while the config loads', () => {
    useAiIndexDreaming.mockReturnValue({
      dreaming: undefined,
      workflowIds: [],
      isLoading: true,
      isError: false,
    });
    renderStep();

    expect(screen.getByTestId('contextSetupWizardDreamingLoading')).toBeInTheDocument();
  });
});

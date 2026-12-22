/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiHorizontalRule,
  EuiLink,
  EuiRange,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTextArea,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { getRouterLinkProps } from '@kbn/router-utils';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import React, { useState } from 'react';
import type { AiIndexDreamingConfig } from '../../../../../../common/dreaming';
import { BUDGET_TIERS, type BudgetTier } from '../../../../../../common/run_settings_model';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../../common/telemetry';
import { useAiIndexDreaming } from '../../../../hooks/use_ai_index_dreaming';
import { useNavigation } from '../../../../hooks/use_navigation';
import { useRunSettings } from '../../../../hooks/use_run_settings';
import { useRunSettingsActions } from '../../../../hooks/use_run_settings_actions';
import { getAiIndexSettingsPath } from '../../../../paths';
import { isDreamingSetUp, typesOfDraft } from '../../../dreaming_config/dreaming_config_editor';
import { loadErrorTitle } from '../../../dreaming_setup/translations';
import { DreamingLearnsRows } from '../../settings/dreaming_learns_rows';
import { tierLabels } from '../../settings/run_settings_labels';
import { StartingPointSelect } from '../../settings/starting_point_select';
import { useDreamingContentEditor } from '../../settings/use_dreaming_content_editor';
import { SetupWizardStepLayout } from '../setup_wizard_step_layout';
import type { SetupWizardStep, SetupWizardStepContentProps } from '../types';

const dreamingStepId = 'dreaming';

const saveAndContinueLabel = i18n.translate(
  'xpack.contextEngine.setupWizard.dreaming.saveAndContinue',
  { defaultMessage: 'Save and continue' }
);

const saveAndFinishLabel = i18n.translate(
  'xpack.contextEngine.setupWizard.dreaming.saveAndFinish',
  { defaultMessage: 'Save and finish setup' }
);

const settingsLinkLabel = i18n.translate('xpack.contextEngine.setupWizard.dreaming.settingsLink', {
  defaultMessage: 'Settings',
});

const SettingsDescription = ({ aiIndexId }: { aiIndexId: string }) => {
  const { createContextEngineUrl, navigateToContextEngine } = useNavigation();
  const settingsPath = getAiIndexSettingsPath(aiIndexId);
  const { href, onClick } = getRouterLinkProps({
    href: createContextEngineUrl(settingsPath),
    onClick: () => navigateToContextEngine(settingsPath),
  });

  return (
    <FormattedMessage
      id="xpack.contextEngine.setupWizard.dreaming.pickDescription"
      defaultMessage="Pick what this AI index learns and how much effort to spend. You can change all of this later in {settingsLink}."
      values={{
        settingsLink: (
          <EuiLink
            href={href}
            onClick={onClick}
            data-test-subj="contextSetupWizardDreamingSettingsLink"
            {...getEbtProps({
              element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageSetupWizard,
              action: CONTEXT_ENGINE_UI_EBT.action.setupWizard.OPEN_SETTINGS,
              detail: dreamingStepId,
            })}
          >
            {settingsLinkLabel}
          </EuiLink>
        ),
      }}
    />
  );
};

const DraftErrorHint = ({ message }: { message: string }) => (
  <>
    <EuiSpacer size="m" />
    <EuiText size="s" color="subdued" data-test-subj="contextSetupWizardDreamingLearnsNothing">
      <p>{message}</p>
    </EuiText>
  </>
);

interface DreamingFormProps extends SetupWizardStepContentProps {
  dreaming: AiIndexDreamingConfig;
  isSetUp: boolean;
}

const DreamingForm = ({ aiIndex, layout, dreaming, isSetUp }: DreamingFormProps) => {
  const editor = useDreamingContentEditor(aiIndex.id, dreaming, { isSetUp });
  const { runSettings } = useRunSettings(aiIndex.id);
  const { save: saveRunSettings } = useRunSettingsActions(aiIndex.id);
  // Storing the budget changes workflows, which needs the Workflows update privilege. Without it,
  // dreaming still sets up, on its defaults.
  const { canUpdateWorkflow } = useWorkflowsCapabilities();
  const [pickedTier, setPickedTier] = useState<BudgetTier>();
  const customizeId = useGeneratedHtmlId({ prefix: 'contextSetupWizardDreamingTypes' });
  const [isSaveStarted, setIsSaveStarted] = useState(false);

  const savedBudget = runSettings?.budget;
  const savedTier: BudgetTier | undefined =
    savedBudget === 'custom' ? runSettings?.based_on : savedBudget;
  const tier: BudgetTier = pickedTier ?? savedTier ?? 'normal';
  // A Custom budget shows the tier it is based on. Leaving the slider on that tier changes
  // nothing, so a tier is only stored when the pick differs from the one shown.
  const isTierChanged = canUpdateWorkflow && pickedTier !== undefined && pickedTier !== savedTier;
  const hasContent = editor.dirtyCount > 0;
  const hasChanges = hasContent || isTierChanged;
  const types = typesOfDraft(editor.draft);
  const counts = [
    {
      key: 'facts',
      count: types.facts.length,
      label: i18n.translate('xpack.contextEngine.setupWizard.dreaming.factTypes', {
        defaultMessage: '{count, plural, one {# fact type} other {# fact types}}',
        values: { count: types.facts.length },
      }),
    },
    {
      key: 'entities',
      count: types.entities?.nodes.length ?? 0,
      label: i18n.translate('xpack.contextEngine.setupWizard.dreaming.entityTypes', {
        defaultMessage: '{count, plural, one {# entity type} other {# entity types}}',
        values: { count: types.entities?.nodes.length ?? 0 },
      }),
    },
    {
      key: 'relationships',
      count: types.relationships.length,
      label: i18n.translate('xpack.contextEngine.setupWizard.dreaming.relationshipTypes', {
        defaultMessage: '{count, plural, one {# relationship type} other {# relationship types}}',
        values: { count: types.relationships.length },
      }),
    },
  ].filter(({ count }) => count > 0);

  const save = async (): Promise<boolean> => {
    setIsSaveStarted(true);
    // Before dreaming is set up the budget is stored first, so the first save lands on it.
    const needsBudget = canUpdateWorkflow && (isTierChanged || (!isSetUp && hasContent));
    const storeBudget = async () =>
      !needsBudget ||
      (await saveRunSettings({ budget: tier, ...(!isTierChanged && { budget_only: true }) })) !==
        undefined;
    const storeContent = async () => !hasContent || (await editor.save());
    const isSaved = isSetUp
      ? (await storeContent()) && (await storeBudget())
      : (await storeBudget()) && (await storeContent());
    if (!isSaved) {
      setIsSaveStarted(false);
    }
    return isSaved;
  };

  return (
    <SetupWizardStepLayout
      {...layout}
      hasChanges={hasChanges}
      canContinue={!hasContent || editor.canSave}
      onSave={save}
      description={<SettingsDescription aiIndexId={aiIndex.id} />}
      {...((hasChanges || isSaveStarted) && {
        continueLabel: layout.isLastStep ? saveAndFinishLabel : saveAndContinueLabel,
      })}
    >
      <EuiFormRow
        fullWidth
        label={i18n.translate('xpack.contextEngine.setupWizard.dreaming.startingPoint', {
          defaultMessage: 'Starting point',
        })}
        helpText={i18n.translate('xpack.contextEngine.setupWizard.dreaming.startingPointHelp', {
          defaultMessage: 'Sets instructions and types. You can change both after.',
        })}
      >
        {editor.templatesError ? (
          <KbnDangerCallout title={loadErrorTitle} data-test-subj="contextDreamingTemplatesError">
            {editor.templatesError.message}
          </KbnDangerCallout>
        ) : (
          <StartingPointSelect
            templates={editor.templates}
            value={editor.startingPoint}
            isLoading={editor.isLoadingTemplates}
            isDisabled={layout.isBusy}
            onChange={editor.pickStartingPoint}
          />
        )}
      </EuiFormRow>
      <EuiFormRow
        fullWidth
        label={i18n.translate('xpack.contextEngine.setupWizard.dreaming.instructions', {
          defaultMessage: 'Instructions',
        })}
      >
        <EuiTextArea
          fullWidth
          rows={3}
          value={editor.instructions}
          disabled={layout.isBusy}
          placeholder={i18n.translate(
            'xpack.contextEngine.setupWizard.dreaming.instructionsPlaceholder',
            { defaultMessage: 'Tell dreaming what is worth remembering for this index' }
          )}
          onChange={(event) => editor.setInstructions(event.target.value)}
          data-test-subj="contextSetupWizardDreamingInstructions"
        />
      </EuiFormRow>
      <EuiFormRow
        fullWidth
        label={i18n.translate('xpack.contextEngine.setupWizard.dreaming.learns', {
          defaultMessage: 'Learns',
        })}
      >
        <div>
          <EuiFlexGroup
            gutterSize="xs"
            responsive={false}
            wrap
            data-test-subj="contextSetupWizardDreamingTypesSummary"
          >
            {counts.map(({ key, label }) => (
              <EuiFlexItem grow={false} key={key}>
                <EuiBadge color="hollow">{label}</EuiBadge>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
          <EuiSpacer size="s" />
          <EuiAccordion
            id={customizeId}
            buttonContent={i18n.translate('xpack.contextEngine.setupWizard.dreaming.customize', {
              defaultMessage: 'Customize types',
            })}
            paddingSize="s"
            buttonProps={{ 'data-test-subj': 'contextSetupWizardDreamingCustomizeTypes' }}
          >
            {editor.isLoadingTemplates ? (
              <EuiSkeletonText lines={4} />
            ) : (
              <DreamingLearnsRows
                draft={editor.draft}
                onChange={editor.setDraft}
                isDisabled={layout.isBusy}
                {...(editor.suggestedEntities && { suggestedEntities: editor.suggestedEntities })}
              />
            )}
          </EuiAccordion>
        </div>
      </EuiFormRow>
      <EuiHorizontalRule margin="m" />
      <EuiFormRow
        fullWidth
        label={i18n.translate('xpack.contextEngine.setupWizard.dreaming.budget', {
          defaultMessage: 'Budget',
        })}
        helpText={
          canUpdateWorkflow
            ? i18n.translate('xpack.contextEngine.setupWizard.dreaming.budgetHelp', {
                defaultMessage:
                  'Applies to every managed automation of this AI index. More options in Settings > Effort and cost.',
              })
            : i18n.translate('xpack.contextEngine.setupWizard.dreaming.budgetNoAccess', {
                defaultMessage:
                  'You need the Workflows update privilege to set the budget. Dreaming will start on its default schedule.',
              })
        }
      >
        <EuiRange
          fullWidth
          min={0}
          max={BUDGET_TIERS.length - 1}
          step={1}
          showTicks
          aria-label={i18n.translate('xpack.contextEngine.setupWizard.dreaming.budgetAria', {
            defaultMessage: 'Budget',
          })}
          ticks={BUDGET_TIERS.map((value, index) => ({ label: tierLabels[value], value: index }))}
          value={BUDGET_TIERS.indexOf(tier)}
          disabled={layout.isBusy || !canUpdateWorkflow}
          onChange={(event) =>
            setPickedTier(BUDGET_TIERS[Number(event.currentTarget.value)] ?? 'normal')
          }
          data-test-subj="contextSetupWizardDreamingBudget"
        />
      </EuiFormRow>
      {hasContent && editor.draftError && <DraftErrorHint message={editor.draftError} />}
    </SetupWizardStepLayout>
  );
};

const DreamingStepContent = (props: SetupWizardStepContentProps) => {
  const { aiIndex, layout } = props;
  const { dreaming, isLoading } = useAiIndexDreaming(aiIndex.id, { enabled: true });

  if (isLoading || !dreaming) {
    return (
      <SetupWizardStepLayout {...layout}>
        <EuiSkeletonText lines={6} data-test-subj="contextSetupWizardDreamingLoading" />
      </SetupWizardStepLayout>
    );
  }
  const isSetUp = isDreamingSetUp(dreaming);
  return (
    <DreamingForm
      key={`${aiIndex.id}:${isSetUp}:${JSON.stringify(dreaming)}`}
      {...props}
      dreaming={dreaming}
      isSetUp={isSetUp}
    />
  );
};

export const dreamingStep: SetupWizardStep = {
  id: dreamingStepId,
  texts: {
    stepTitle: i18n.translate('xpack.contextEngine.setupWizard.dreaming.stepTitle', {
      defaultMessage: 'Shape dreaming',
    }),
    title: i18n.translate('xpack.contextEngine.setupWizard.dreaming.title', {
      defaultMessage: 'Shape dreaming',
    }),
    description: i18n.translate('xpack.contextEngine.setupWizard.dreaming.description', {
      defaultMessage:
        'Pick what this AI index learns and how much effort to spend. You can change all of this later in Settings.',
    }),
    docsLinkLabel: i18n.translate('xpack.contextEngine.setupWizard.dreaming.docsLink', {
      defaultMessage: 'How dreaming works',
    }),
  },
  getDocsLink: ({ memory }) => memory,
  // Without memory there is no dreaming.
  isAvailable: ({ isMemoryEnabled }) => isMemoryEnabled,
  isDone: ({ dreaming }) => dreaming !== undefined && isDreamingSetUp(dreaming),
  Content: DreamingStepContent,
};

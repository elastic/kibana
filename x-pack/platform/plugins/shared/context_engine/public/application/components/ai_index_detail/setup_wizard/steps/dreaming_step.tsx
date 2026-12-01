/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFormRow,
  EuiHorizontalRule,
  EuiLink,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTextArea,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { getRouterLinkProps } from '@kbn/router-utils';
import { KbnDangerCallout } from '@kbn/ui-callout';
import React, { useState } from 'react';
import type { AiIndexDreamingConfig } from '../../../../../../common/dreaming';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../../common/telemetry';
import { useAiIndexDreaming } from '../../../../hooks/use_ai_index_dreaming';
import { useApplyDreamingTemplate } from '../../../../hooks/use_apply_dreaming_template';
import { useNavigation } from '../../../../hooks/use_navigation';
import { getAiIndexSettingsPath } from '../../../../paths';
import {
  DreamingConfigEditor,
  isDreamingSetUp,
} from '../../../dreaming_config/dreaming_config_editor';
import { DreamingTemplatePicker } from '../../../dreaming_setup/dreaming_template_picker';
import {
  applyDisabledTitle,
  customHelpText,
  loadErrorTitle,
  startFromLabel,
  summaryHelpText,
  summaryLabel,
} from '../../../dreaming_setup/translations';
import { useDreamingSetupDraft } from '../../../dreaming_setup/use_dreaming_setup_draft';
import { DreamingInstructionsRow } from '../../settings/dreaming_instructions_row';
import { DreamingLearnsRows } from '../../settings/dreaming_learns_rows';
import { useDreamingEditor } from '../../settings/use_dreaming_editor';
import { SetupWizardStepLayout } from '../setup_wizard_step_layout';
import type {
  SetupWizardStep,
  SetupWizardStepContentProps,
  SetupWizardStepLayoutControls,
} from '../types';

const dreamingStepId = 'dreaming';

const saveAndContinueLabel = i18n.translate(
  'xpack.contextEngine.setupWizard.dreaming.saveAndContinue',
  { defaultMessage: 'Save and continue' }
);

const saveAndFinishLabel = i18n.translate(
  'xpack.contextEngine.setupWizard.dreaming.saveAndFinish',
  { defaultMessage: 'Save and finish setup' }
);

const LearnsNothingHint = () => (
  <>
    <EuiSpacer size="m" />
    <EuiText size="s" color="subdued" data-test-subj="contextSetupWizardDreamingLearnsNothing">
      <p>{applyDisabledTitle}</p>
    </EuiText>
  </>
);

const settingsLinkLabel = i18n.translate('xpack.contextEngine.setupWizard.dreaming.settingsLink', {
  defaultMessage: 'Settings',
});

/** The step description once dreaming is set up: the rest of its options are in Settings. */
const DreamingSetUpDescription = ({ aiIndexId }: { aiIndexId: string }) => {
  const { createContextEngineUrl, navigateToContextEngine } = useNavigation();
  const settingsPath = getAiIndexSettingsPath(aiIndexId);
  const { href, onClick } = getRouterLinkProps({
    href: createContextEngineUrl(settingsPath),
    onClick: () => navigateToContextEngine(settingsPath),
  });

  return (
    <FormattedMessage
      id="xpack.contextEngine.setupWizard.dreaming.setUpDescription"
      defaultMessage="Dreaming is set up. You can change what it learns here. Its schedule and other options are in {settingsLink}."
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

interface DreamingSavedFormProps {
  aiIndexId: string;
  dreaming: AiIndexDreamingConfig;
  layout: SetupWizardStepLayoutControls;
}

/** A done step: the Settings rows for what dreaming is told and learns, saved on Continue. */
const DreamingSavedForm = ({ aiIndexId, dreaming, layout }: DreamingSavedFormProps) => {
  const {
    draft,
    setDraft,
    suggestedEntities,
    instructions,
    setInstructions,
    isDirty,
    canSave,
    save,
  } = useDreamingEditor(aiIndexId, dreaming);
  // A save clears the edits, so this keeps the save label while the wizard reloads and moves on.
  const [isSaveStarted, setIsSaveStarted] = useState(false);
  const saveLabel = layout.isLastStep ? saveAndFinishLabel : saveAndContinueLabel;

  const saveEdits = async (): Promise<boolean> => {
    setIsSaveStarted(true);
    const isSaved = await save();
    if (!isSaved) {
      setIsSaveStarted(false);
    }
    return isSaved;
  };

  return (
    <SetupWizardStepLayout
      {...layout}
      hasChanges={isDirty}
      canContinue={!isDirty || canSave}
      onSave={saveEdits}
      description={<DreamingSetUpDescription aiIndexId={aiIndexId} />}
      {...((isDirty || isSaveStarted) && { continueLabel: saveLabel })}
    >
      {/* Changes made during the save would not be saved. */}
      <DreamingInstructionsRow
        value={instructions}
        onChange={setInstructions}
        isDisabled={layout.isBusy}
      />
      <EuiHorizontalRule margin="m" />
      <DreamingLearnsRows
        draft={draft}
        onChange={setDraft}
        isDisabled={layout.isBusy}
        {...(suggestedEntities && { suggestedEntities })}
      />
      {!canSave && <LearnsNothingHint />}
    </SetupWizardStepLayout>
  );
};

const DreamingSetupStepForm = ({ aiIndex, layout }: SetupWizardStepContentProps) => {
  const { applyTemplate } = useApplyDreamingTemplate();
  const {
    templates,
    isLoading,
    error,
    selectedId,
    isCustom,
    selected,
    select,
    summary,
    setSummary,
    draft,
    setDraft,
    canApply,
    buildConfig,
  } = useDreamingSetupDraft({ preselectFirst: false });

  const save = async (): Promise<boolean> => {
    const config = buildConfig();
    return config !== undefined && applyTemplate({ aiIndexId: aiIndex.id, config });
  };

  const layoutProps = {
    ...layout,
    // A draft that saves nothing offers Skip again, so the user is never stuck on the step.
    // Set up elsewhere meanwhile (e.g. Settings in another tab): Continue keeps that setup.
    hasChanges: canApply && !layout.isDone,
    canContinue: canApply || layout.isDone,
    onSave: save,
  };

  const aboutTemplate = isCustom ? customHelpText : selected?.description;

  return (
    <SetupWizardStepLayout {...layoutProps}>
      {error && (
        <>
          {/* Custom needs no examples, so the picker still shows it. */}
          <KbnDangerCallout title={loadErrorTitle} data-test-subj="contextDreamingTemplatesError">
            {error.message}
          </KbnDangerCallout>
          <EuiSpacer size="m" />
        </>
      )}
      <DreamingTemplatePicker
        ariaLabel={startFromLabel}
        templates={templates}
        selectedId={selectedId}
        isLoading={isLoading}
        // Changes made during the save would not be saved.
        isDisabled={layout.isBusy}
        onSelect={select}
      />
      {draft && (
        <>
          <EuiSpacer size="m" />
          <EuiText size="s" color="subdued" data-test-subj="contextSetupWizardDreamingAbout">
            <p>{aboutTemplate}</p>
          </EuiText>
          <EuiSpacer size="l" />
          <EuiFormRow label={summaryLabel} helpText={summaryHelpText} fullWidth>
            <EuiTextArea
              fullWidth
              rows={3}
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              disabled={layout.isBusy}
              data-test-subj="contextSetupWizardDreamingSummary"
            />
          </EuiFormRow>
          <EuiSpacer size="l" />
          <DreamingConfigEditor draft={draft} onChange={setDraft} isDisabled={layout.isBusy} />
          {!canApply && <LearnsNothingHint />}
        </>
      )}
    </SetupWizardStepLayout>
  );
};

const DreamingStepContent = (props: SetupWizardStepContentProps) => {
  const { aiIndex, layout } = props;
  // Read once: after Continue saves, the step stays on its form until the wizard moves on.
  const [wasDoneOnOpen] = useState(layout.isDone);

  // The wizard loaded this config to know the step is done, so it comes from the cache.
  const { dreaming } = useAiIndexDreaming(aiIndex.id, { enabled: wasDoneOnOpen });

  if (!wasDoneOnOpen) {
    return <DreamingSetupStepForm {...props} />;
  }
  if (!dreaming) {
    return (
      <SetupWizardStepLayout {...layout}>
        <EuiSkeletonText lines={6} data-test-subj="contextSetupWizardDreamingLoading" />
      </SetupWizardStepLayout>
    );
  }
  return <DreamingSavedForm aiIndexId={aiIndex.id} dreaming={dreaming} layout={layout} />;
};

export const dreamingStep: SetupWizardStep = {
  id: dreamingStepId,
  texts: {
    stepTitle: i18n.translate('xpack.contextEngine.setupWizard.dreaming.stepTitle', {
      defaultMessage: 'Shape dreaming',
    }),
    title: i18n.translate('xpack.contextEngine.setupWizard.dreaming.title', {
      defaultMessage: 'Shape what dreaming learns',
    }),
    description: i18n.translate('xpack.contextEngine.setupWizard.dreaming.description', {
      defaultMessage:
        'Dreaming reads what your agent saves and turns it into facts. Pick the template closest to your agent.',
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

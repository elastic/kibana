/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiHorizontalRule, EuiPanel, EuiSkeletonText, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import React from 'react';
import {
  DREAMING_DISABLED,
  maintenanceConfigOf,
  type AiIndexDreamingConfig,
} from '../../../../../common/dreaming';
import type { AiIndexHttpItem } from '../../../../../common/http_api/ai_indices';
import type { BudgetTier } from '../../../../../common/run_settings_model';
import { useAiIndexDreaming } from '../../../hooks/use_ai_index_dreaming';
import { useRunSettings } from '../../../hooks/use_run_settings';
import { isDreamingSetUp } from '../../dreaming_config/dreaming_config_editor';
import { loadErrorTitle } from '../../dreaming_setup/translations';
import { DreamingInstructionsRow } from './dreaming_instructions_row';
import { DreamingLearnsRows } from './dreaming_learns_rows';
import { DreamingStatusHeader } from './dreaming_status_header';
import { MaintenanceSettings } from './maintenance_settings';
import { SettingsRow } from './settings_row';
import { useSaveBarSection } from './settings_save_bar';
import { StartingPointSelect } from './starting_point_select';
import { useDreamingContentEditor } from './use_dreaming_content_editor';

const startingPointTitle = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.startingPointTitle',
  { defaultMessage: 'Starting point' }
);

const startingPointDescription = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.startingPointDescription',
  {
    defaultMessage: 'Fills instructions and types for a common use. You can change both after.',
  }
);

const tidyUpTitle = i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.maintenance.title', {
  defaultMessage: 'Tidy up',
});

const tidyUpDescription = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.maintenance.help',
  {
    defaultMessage:
      'Merges duplicates, settles contradictions and removes items whose memories are gone. Items a person edited are only changed when a person decides so in review.',
  }
);

interface DreamingContentProps {
  aiIndexId: string;
  dreaming: AiIndexDreamingConfig;
  isSetUp: boolean;
  /** The tier the budget shows, stored with the first save. */
  shownTier?: BudgetTier;
}

const DreamingContent = ({ aiIndexId, dreaming, isSetUp, shownTier }: DreamingContentProps) => {
  // Storing the budget changes workflows, which needs the Workflows update privilege. Without it,
  // dreaming still sets up, on the defaults.
  const { canUpdateWorkflow } = useWorkflowsCapabilities();
  const editor = useDreamingContentEditor(aiIndexId, dreaming, {
    isSetUp,
    ...(shownTier && canUpdateWorkflow && { budgetOnFirstSave: shownTier }),
  });
  const { isSaving } = useSaveBarSection({
    id: 'dreaming',
    order: 1,
    dirtyCount: editor.dirtyCount,
    canSave: editor.canSave,
    save: editor.save,
    discard: editor.discard,
  });

  return (
    <>
      {!isSetUp && (
        <>
          <SettingsRow title={startingPointTitle} description={startingPointDescription}>
            {editor.templatesError ? (
              <KbnDangerCallout
                announceOnMount={false}
                title={loadErrorTitle}
                data-test-subj="contextDreamingTemplatesError"
              >
                {editor.templatesError.message}
              </KbnDangerCallout>
            ) : (
              <StartingPointSelect
                templates={editor.templates}
                value={editor.startingPoint}
                isLoading={editor.isLoadingTemplates}
                isDisabled={editor.isSaving || isSaving}
                onChange={editor.pickStartingPoint}
              />
            )}
          </SettingsRow>
          <EuiHorizontalRule margin="m" />
        </>
      )}
      {!isSetUp && !canUpdateWorkflow && (
        <>
          <EuiText size="xs" color="subdued" data-test-subj="contextAiIndexDreamingNoBudgetAccess">
            <p>
              {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.noBudgetAccess', {
                defaultMessage:
                  'You need the Workflows update privilege to set the budget. Dreaming will start on its default schedule.',
              })}
            </p>
          </EuiText>
          <EuiHorizontalRule margin="m" />
        </>
      )}
      <DreamingInstructionsRow
        value={editor.instructions}
        onChange={editor.setInstructions}
        isDisabled={editor.isSaving || isSaving}
      />
      <EuiHorizontalRule margin="m" />
      <DreamingLearnsRows
        draft={editor.draft}
        onChange={editor.setDraft}
        isDisabled={editor.isSaving || isSaving}
        {...(editor.suggestedEntities && { suggestedEntities: editor.suggestedEntities })}
      />
      {isSetUp && maintenanceConfigOf(dreaming.maintenance).enabled && (
        <>
          <EuiHorizontalRule margin="m" />
          <SettingsRow title={tidyUpTitle} description={tidyUpDescription}>
            <MaintenanceSettings
              conflictResolution={editor.conflictResolution}
              onChange={editor.setConflictResolution}
              isDisabled={editor.isSaving || isSaving}
            />
          </SettingsRow>
        </>
      )}
      {editor.draftError && (
        <>
          <EuiSpacer size="m" />
          <EuiText size="s" color="subdued" data-test-subj="contextAiIndexDreamingDraftError">
            <p>{editor.draftError}</p>
          </EuiText>
        </>
      )}
    </>
  );
};

interface DreamingPanelProps {
  aiIndex: AiIndexHttpItem;
}

/**
 * What dreaming is doing and what it learns. How often it runs, and whether it runs, are the
 * budget's to say, in Effort and cost. Edits are saved with the Settings tab's save bar.
 */
export const DreamingPanel = ({ aiIndex }: DreamingPanelProps) => {
  const {
    dreaming: savedDreaming,
    workflowIds,
    isLoading,
  } = useAiIndexDreaming(aiIndex.id, { enabled: true });
  const { runSettings } = useRunSettings(aiIndex.id);
  const dreaming = savedDreaming ?? DREAMING_DISABLED;
  const isSetUp = isDreamingSetUp(dreaming);

  return (
    <EuiPanel hasBorder paddingSize="l" data-test-subj="contextAiIndexDreamingPanel">
      {isLoading ? (
        <EuiSkeletonText lines={3} data-test-subj="contextAiIndexDreamingLoading" />
      ) : (
        <>
          <DreamingStatusHeader
            aiIndexId={aiIndex.id}
            runSettings={runSettings}
            isSetUp={isSetUp}
            workflowIds={workflowIds}
          />
          <EuiSpacer size="m" />
          <EuiHorizontalRule margin="m" />
          <DreamingContent
            key={`${aiIndex.id}:${isSetUp}:${JSON.stringify(dreaming)}`}
            aiIndexId={aiIndex.id}
            dreaming={dreaming}
            isSetUp={isSetUp}
            {...(runSettings &&
              runSettings.budget !== 'custom' && { shownTier: runSettings.budget })}
          />
        </>
      )}
    </EuiPanel>
  );
};

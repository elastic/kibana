/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiHorizontalRule,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSkeletonText,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
  useIsWithinMaxBreakpoint,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import React, { useCallback, useState } from 'react';
import { DREAMING_DISABLED, type AiIndexDreamingConfig } from '../../../../../common/dreaming';
import type { AiIndexHttpItem } from '../../../../../common/http_api/ai_indices';
import { useAiIndexDreaming } from '../../../hooks/use_ai_index_dreaming';
import {
  useLatestWorkflowExecution,
  type LatestWorkflowExecution,
} from '../../../hooks/use_latest_workflow_execution';
import { useApplyDreamingTemplate } from '../../../hooks/use_apply_dreaming_template';
import { isBudgetTier, type AiIndexBudget } from '../../../../../common/dreaming_budget';
import { draftBuildsAnything, isDreamingSetUp } from '../../dreaming_config/dreaming_config_editor';
import { BudgetSlider } from '../../dreaming_setup/budget_slider';
import {
  budgetDescription,
  budgetTitle,
  discardChangesLabel,
  saveChangesLabel,
} from '../../dreaming_setup/translations';
import { DreamingInstructionsRow } from './dreaming_instructions_row';
import { DreamingLastRunStatus } from './dreaming_last_run_status';
import { DreamingLearnsRows } from './dreaming_learns_rows';
import { DreamingSetupForm } from './dreaming_setup_form';
import { DreamingRunsSection } from './dreaming_runs_section';
import { MaintenanceSettings } from './maintenance_settings';
import { SettingsPanel } from './settings_panel';
import { SettingsRow } from './settings_row';
import { useDreamingEditor } from './use_dreaming_editor';

/** Maximum height of the dreaming config JSON, in pixels, before it scrolls. */
export const DREAMING_JSON_MAX_HEIGHT = 480;

const enabledLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.enabledLabel', {
  defaultMessage: 'Dream on a schedule',
});
const turnOnDreamingLabel = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.setup.turnOnLabel',
  { defaultMessage: 'Turn on dreaming' }
);
const notSetUpDescription = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.notSetUpDescription',
  {
    defaultMessage:
      'Dreaming is not set up. Turn it on to choose what this AI index learns from its memories. Nothing is saved until you save your changes.',
  }
);
const scheduleDescription = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.scheduleDescription',
  {
    defaultMessage:
      'How often dreaming runs when it is caught up. While memories are waiting, the next run is queued as soon as the previous one ends, and runs after any other dreaming workflow already queued for this AI index.',
  }
);
const intervalPrependLabel = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.intervalLabel',
  {
    defaultMessage: 'Every',
  }
);
const intervalAriaLabel = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.intervalAriaLabel',
  { defaultMessage: 'Dreaming interval' }
);

const DreamingJsonModal = ({
  dreaming,
  onClose,
}: {
  dreaming: AiIndexDreamingConfig;
  onClose: () => void;
}) => {
  const titleId = useGeneratedHtmlId();
  return (
    <EuiModal
      aria-labelledby={titleId}
      onClose={onClose}
      style={{ width: 800 }}
      data-test-subj="contextAiIndexDreamingJsonModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>
          {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.jsonTitle', {
            defaultMessage: 'Dreaming config',
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiCodeBlock
          language="json"
          fontSize="s"
          paddingSize="m"
          overflowHeight={DREAMING_JSON_MAX_HEIGHT}
          isCopyable
          data-test-subj="contextAiIndexDreamingJson"
        >
          {JSON.stringify(dreaming, null, 2)}
        </EuiCodeBlock>
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButton onClick={onClose} data-test-subj="contextAiIndexDreamingJsonClose">
          {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.jsonClose', {
            defaultMessage: 'Close',
          })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};

interface DreamingEditorProps {
  aiIndexId: string;
  dreaming: AiIndexDreamingConfig;
  budget: AiIndexBudget;
  workflowIds: readonly string[];
  latestExecution: LatestWorkflowExecution;
  onStarted: (executionIds: string[]) => void;
}

const DreamingEditor = ({
  aiIndexId,
  dreaming,
  budget: savedBudget,
  workflowIds,
  latestExecution,
  onStarted,
}: DreamingEditorProps) => {
  const {
    draft,
    setDraft,
    suggestedEntities,
    instructions,
    setInstructions,
    enabled,
    setEnabled,
    interval,
    setScheduleInterval,
    intervalError,
    maintenance,
    setMaintenance,
    budget,
    setBudget,
    isDirty,
    canSave,
    isSaving,
    save,
    discard,
  } = useDreamingEditor(aiIndexId, dreaming, savedBudget);
  const isLocked = isBudgetTier(budget);
  const { euiTheme } = useEuiTheme();
  const isCompact = useIsWithinMaxBreakpoint('l');
  const enabledSwitchId = useGeneratedHtmlId({
    prefix: 'contextAiIndexDreamingEnabled',
  });

  return (
    <>
      <SettingsRow title={budgetTitle} description={budgetDescription}>
        <BudgetSlider
          budget={budget}
          onChange={setBudget}
          buildsAnything={draftBuildsAnything(draft)}
          isDisabled={isSaving}
        />
      </SettingsRow>
      <EuiHorizontalRule margin="m" />
      <SettingsRow
        title={i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.scheduleTitle', {
          defaultMessage: 'Schedule',
        })}
        description={scheduleDescription}
      >
        <div
          css={{
            display: 'grid',
            gridTemplateColumns: isCompact ? '1fr' : 'auto 1fr',
            alignItems: 'start',
            rowGap: euiTheme.size.s,
            columnGap: euiTheme.size.l,
          }}
        >
          <div
            css={{
              display: 'flex',
              alignItems: 'center',
              minHeight: euiTheme.size.xl,
            }}
          >
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiText size="s">
                  <label htmlFor={enabledSwitchId}>{enabledLabel}</label>
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiSwitch
                  id={enabledSwitchId}
                  showLabel={false}
                  label={enabledLabel}
                  checked={enabled}
                  disabled={isLocked}
                  onChange={(event) => setEnabled(event.target.checked)}
                  data-test-subj="contextAiIndexDreamingEnabled"
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          </div>
          {/* Spans the "Last run" row so help text and errors do not push it away from the toggle. */}
          <div css={isCompact ? undefined : { gridRow: 'span 2' }}>
            <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
              {enabled ? (
                <EuiFlexItem grow={isCompact ? true : 4}>
                  <EuiFormRow
                    display="rowCompressed"
                    fullWidth
                    isInvalid={intervalError !== undefined}
                    error={intervalError}
                  >
                    <EuiFieldText
                      compressed
                      fullWidth
                      prepend={intervalPrependLabel}
                      aria-label={intervalAriaLabel}
                      value={interval}
                      isInvalid={intervalError !== undefined}
                      readOnly={isLocked}
                      onChange={(event) => setScheduleInterval(event.target.value)}
                      data-test-subj="contextAiIndexDreamingInterval"
                    />
                  </EuiFormRow>
                </EuiFlexItem>
              ) : null}
              {isCompact ? null : <EuiFlexItem grow={6} />}
              <EuiFlexItem grow={false}>
                <DreamingRunsSection
                  aiIndexId={aiIndexId}
                  savedDreaming={dreaming}
                  latestIsRunning={latestExecution.isRunning}
                  isDirty={isDirty}
                  onStarted={onStarted}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          </div>
          <DreamingLastRunStatus
            workflowIds={workflowIds}
            executions={latestExecution.executions}
            unavailableWorkflowIds={latestExecution.unavailableWorkflowIds}
          />
        </div>
      </SettingsRow>
      <EuiHorizontalRule margin="m" />
      <DreamingInstructionsRow value={instructions} onChange={setInstructions} />
      <EuiHorizontalRule margin="m" />
      <DreamingLearnsRows
        draft={draft}
        onChange={setDraft}
        {...(suggestedEntities && { suggestedEntities })}
      />
      <EuiHorizontalRule margin="m" />
      <SettingsRow
        title={i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.maintenance.title', {
          defaultMessage: 'Maintenance',
        })}
        description={i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.maintenance.help', {
          defaultMessage:
            'Merges duplicates, settles contradictions and removes items whose memories are gone. Items a person edited are never changed.',
        })}
      >
        <MaintenanceSettings
          maintenance={maintenance}
          onChange={setMaintenance}
          isLocked={isLocked}
        />
      </SettingsRow>
      {isDirty && (
        <>
          <EuiSpacer size="l" />
          <EuiFlexGroup justifyContent="flexEnd" gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                onClick={discard}
                isDisabled={isSaving}
                data-test-subj="contextAiIndexDreamingDiscard"
              >
                {discardChangesLabel}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                onClick={save}
                isLoading={isSaving}
                isDisabled={!canSave}
                data-test-subj="contextAiIndexDreamingSave"
              >
                {saveChangesLabel}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      )}
    </>
  );
};

interface DreamingPanelProps {
  aiIndex: AiIndexHttpItem;
}

/**
 * Shows and edits what an AI index's dreaming learns and how often it runs.
 * When dreaming is not set up, a switch reveals the setup form.
 */
export const DreamingPanel = ({ aiIndex }: DreamingPanelProps) => {
  const [isJsonOpen, setIsJsonOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const { applyTemplate, isSaving: isApplying } = useApplyDreamingTemplate();
  const {
    dreaming: savedDreaming,
    budget,
    workflowIds,
    isLoading,
  } = useAiIndexDreaming(aiIndex.id, { enabled: true });
  const [startedExecutionIds, setStartedExecutionIds] = useState<string[]>();
  const clearStartedExecutionIds = useCallback(() => setStartedExecutionIds(undefined), []);
  const { canReadWorkflow, canReadWorkflowExecution, canReadManagedWorkflowExecution } =
    useWorkflowsCapabilities();
  const canReadRunHistory =
    canReadWorkflow && canReadWorkflowExecution && canReadManagedWorkflowExecution;
  const latestExecution = useLatestWorkflowExecution(workflowIds, {
    enabled: workflowIds.length > 0 && canReadRunHistory,
    awaitedExecutionIds: startedExecutionIds,
    onAwaitedObserved: clearStartedExecutionIds,
  });
  const dreaming = savedDreaming ?? DREAMING_DISABLED;
  const isSetUp = isDreamingSetUp(dreaming);

  const renderContent = () => {
    if (isLoading) {
      return <EuiSkeletonText lines={3} data-test-subj="contextAiIndexDreamingLoading" />;
    }
    if (isSetUp) {
      return (
        <DreamingEditor
          key={JSON.stringify(dreaming)}
          aiIndexId={aiIndex.id}
          dreaming={dreaming}
          budget={budget}
          workflowIds={workflowIds}
          latestExecution={latestExecution}
          onStarted={setStartedExecutionIds}
        />
      );
    }
    return (
      <>
        <SettingsRow title={turnOnDreamingLabel} description={notSetUpDescription}>
          <EuiSwitch
            showLabel={false}
            label={turnOnDreamingLabel}
            checked={isCreating}
            disabled={isApplying}
            onChange={(event) => setIsCreating(event.target.checked)}
            data-test-subj="contextAiIndexDreamingSetUpToggle"
          />
        </SettingsRow>
        {isCreating ? (
          <>
            <EuiHorizontalRule margin="m" />
            <DreamingSetupForm
              isSaving={isApplying}
              onApply={(config, budgetToApply) =>
                applyTemplate({
                  aiIndexId: aiIndex.id,
                  config,
                  budget: budgetToApply,
                })
              }
              onDiscard={() => setIsCreating(false)}
            />
          </>
        ) : null}
      </>
    );
  };

  return (
    <>
      <SettingsPanel
        data-test-subj="contextAiIndexDreamingPanel"
        title={
          <FormattedMessage
            id="xpack.contextEngine.aiIndexDetail.dreaming.title"
            defaultMessage="Dreaming"
          />
        }
        headerAction={
          <EuiButtonEmpty
            size="s"
            iconType="code"
            onClick={() => setIsJsonOpen(true)}
            data-test-subj="contextAiIndexDreamingViewJson"
          >
            {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.viewJson', {
              defaultMessage: 'View JSON',
            })}
          </EuiButtonEmpty>
        }
      >
        {renderContent()}
      </SettingsPanel>
      {isJsonOpen && <DreamingJsonModal dreaming={dreaming} onClose={() => setIsJsonOpen(false)} />}
    </>
  );
};

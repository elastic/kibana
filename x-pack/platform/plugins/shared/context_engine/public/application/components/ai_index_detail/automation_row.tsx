/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButtonIcon,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiPopover,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { WORKFLOWS_APP_ID } from '@kbn/deeplinks-workflows';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { getInputsFromDefinition } from '@kbn/workflows/spec/lib/field_conversion';
import {
  RunWorkflowInputsModal,
  requiresUserSuppliedInputs,
  useWorkflowsCapabilities,
} from '@kbn/workflows-ui';
import React, { useCallback, useMemo, useState } from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../common/telemetry';
import type { AiIndexAutomation } from '../../../../common/http_api/ai_indices';
import { useAutomationRowMenuItems } from '../../hooks/use_automation_row_menu_items';
import { useKibana } from '../../hooks/use_kibana';
import { useLatestWorkflowExecution } from '../../hooks/use_latest_workflow_execution';
import { useRefreshKnowledgeDocumentsAfterRun } from '../../hooks/use_refresh_knowledge_documents_after_run';
import { useRunAutomation } from '../../hooks/use_run_automation';
import {
  getWorkflowExecutionPath,
  getWorkflowExecutionsPath,
} from '../../utils/get_workflow_execution_path';
import { hasReadableWorkflow, type WorkflowSummary } from '../../hooks/use_workflow_summaries';
import { ItemRow } from '../item_row';
import { ItemRowIcon } from '../item_row_icon';
import { AutomationDeleteConfirmModal } from './automation_delete_confirm_modal';
import { WorkflowYamlPreviewFlyout } from './workflow_yaml_preview_flyout';
import { WorkflowLastExecution } from './workflow_last_execution';

const runLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.automations.runAction', {
  defaultMessage: 'Run',
});
const runningLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.automations.running', {
  defaultMessage: 'Running. Open the execution.',
});

interface AutomationRowProps {
  aiIndexId?: string;
  automation: AiIndexAutomation;
  workflowSummary?: WorkflowSummary;
  editHref: string;
  isReadOnly: boolean;
  isBusy: boolean;
  canRun: boolean;
  onDelete: () => Promise<boolean>;
}

export const AutomationRow = ({
  aiIndexId,
  automation,
  workflowSummary,
  editHref,
  isReadOnly,
  isBusy,
  canRun,
  onDelete,
}: AutomationRowProps) => {
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isInputsModalOpen, setIsInputsModalOpen] = useState(false);
  const [startedExecutionId, setStartedExecutionId] = useState<string>();
  const clearStartedExecutionId = useCallback(() => setStartedExecutionId(undefined), []);
  const { runAutomation, isLoading } = useRunAutomation({ onStarted: setStartedExecutionId });
  const {
    services: { application },
  } = useKibana();
  const { canReadWorkflowExecution, canReadManagedWorkflowExecution } = useWorkflowsCapabilities();
  const canReadExecutionHistory =
    canReadWorkflowExecution &&
    (workflowSummary?.managed !== true || canReadManagedWorkflowExecution);
  const displayName = workflowSummary?.name ?? automation.value;
  const enabled = workflowSummary?.enabled;
  const definition = workflowSummary?.definition;
  const hasWorkflowDefinition = hasReadableWorkflow(workflowSummary);
  const awaitedExecutionIds = startedExecutionId === undefined ? undefined : [startedExecutionId];
  const latest = useLatestWorkflowExecution([automation.value], {
    enabled: hasWorkflowDefinition,
    awaitedExecutionIds,
    onAwaitedObserved: clearStartedExecutionId,
  });
  useRefreshKnowledgeDocumentsAfterRun(aiIndexId, latest.isRunning);
  const latestExecution = latest.executions?.[0]?.execution;
  const isRunning = isLoading || latest.isRunning;
  const runningExecutionId = latest.activeExecutionId ?? startedExecutionId;
  const runningHref = runningExecutionId
    ? application.getUrlForApp(WORKFLOWS_APP_ID, {
        path: getWorkflowExecutionPath(automation.value, runningExecutionId),
      })
    : undefined;
  const latestExecutionHref = latestExecution
    ? application.getUrlForApp(WORKFLOWS_APP_ID, {
        path: getWorkflowExecutionPath(automation.value, latestExecution.id),
      })
    : undefined;

  const executionHistoryHref = application.getUrlForApp(WORKFLOWS_APP_ID, {
    path: getWorkflowExecutionsPath(automation.value),
  });

  const actionsAriaLabel = i18n.translate(
    'xpack.contextEngine.aiIndexDetail.automations.actionsAriaLabel',
    { defaultMessage: 'Actions for {name}', values: { name: displayName } }
  );

  const normalizedInputs = useMemo(() => getInputsFromDefinition(definition), [definition]);
  const needsManualInputs = useMemo(
    () => requiresUserSuppliedInputs(normalizedInputs),
    [normalizedInputs]
  );

  const closeMenu = useCallback(() => setIsMenuOpen(false), []);
  const openPreview = useCallback(() => setIsPreviewOpen(true), []);
  const openDeleteModal = useCallback(() => setIsDeleteModalOpen(true), []);
  const handleRun = useCallback(() => {
    if (!hasWorkflowDefinition) {
      return;
    }
    if (needsManualInputs) {
      setIsInputsModalOpen(true);
    } else {
      runAutomation(automation.value);
    }
  }, [automation.value, hasWorkflowDefinition, needsManualInputs, runAutomation]);

  const menuItems = useAutomationRowMenuItems({
    editHref,
    isReadOnly,
    isBusy,
    onCloseMenu: closeMenu,
    onPreview: openPreview,
    onDelete: openDeleteModal,
  });
  const isRunDisabled = isBusy || enabled === false || !hasWorkflowDefinition;

  return (
    <>
      <ItemRow
        label={displayName}
        icon={<ItemRowIcon iconType="workflow" />}
        actions={
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            {isRunning ? (
              <EuiFlexItem grow={false}>
                <EuiToolTip content={runningLabel} disableScreenReaderOutput>
                  {runningHref ? (
                    <EuiLink
                      href={runningHref}
                      aria-label={runningLabel}
                      data-test-subj="contextAutomationRunning"
                    >
                      <EuiLoadingSpinner size="m" />
                    </EuiLink>
                  ) : (
                    <EuiLoadingSpinner
                      size="m"
                      aria-label={runningLabel}
                      data-test-subj="contextAutomationRunning"
                    />
                  )}
                </EuiToolTip>
              </EuiFlexItem>
            ) : canRun ? (
              <EuiFlexItem grow={false}>
                <EuiToolTip content={runLabel} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType="play"
                    color="text"
                    aria-label={runLabel}
                    isDisabled={isRunDisabled}
                    onClick={handleRun}
                    data-test-subj="contextRunAutomationButton"
                    {...getEbtProps({
                      element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageAutomationsPanel,
                      action: CONTEXT_ENGINE_UI_EBT.action.automations.RUN_WORKFLOW,
                    })}
                  />
                </EuiToolTip>
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              <EuiPopover
                panelPaddingSize="none"
                anchorPosition="downRight"
                isOpen={isMenuOpen}
                closePopover={() => setIsMenuOpen(false)}
                aria-label={actionsAriaLabel}
                button={
                  <EuiToolTip content={actionsAriaLabel} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="ellipsis"
                      color="text"
                      aria-label={actionsAriaLabel}
                      onClick={() => setIsMenuOpen((open) => !open)}
                      data-test-subj="contextAutomationRowActionsButton"
                      {...getEbtProps({
                        element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageAutomationsPanel,
                        action: CONTEXT_ENGINE_UI_EBT.action.automations.ROW_ACTIONS_MENU,
                      })}
                    />
                  </EuiToolTip>
                }
              >
                <EuiContextMenuPanel items={menuItems} />
              </EuiPopover>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
        data-test-subj="contextAiIndexAutomationRow"
      >
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
            <EuiText size="s" className="eui-textTruncate">
              <strong>{displayName}</strong>
            </EuiText>
          </EuiFlexItem>
          {enabled !== undefined ? (
            <EuiFlexItem grow={false}>
              <EuiBadge color={enabled ? 'success' : 'hollow'}>
                {enabled
                  ? i18n.translate('xpack.contextEngine.aiIndexDetail.automations.enabledBadge', {
                      defaultMessage: 'Enabled',
                    })
                  : i18n.translate('xpack.contextEngine.aiIndexDetail.automations.disabledBadge', {
                      defaultMessage: 'Disabled',
                    })}
              </EuiBadge>
            </EuiFlexItem>
          ) : null}
          {latest.isError ? (
            <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
              <EuiText size="xs" color="danger" data-test-subj="contextAutomationLastExecution">
                {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.statusUnavailable', {
                  defaultMessage: 'Status unavailable',
                })}
              </EuiText>
            </EuiFlexItem>
          ) : hasWorkflowDefinition && latest.executions !== undefined ? (
            <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
              <WorkflowLastExecution
                {...(latestExecution
                  ? {
                      status: latestExecution.status,
                      startedAt: latestExecution.startedAt,
                    }
                  : { hasExecution: false })}
                href={latestExecution ? latestExecutionHref : undefined}
                data-test-subj="contextAutomationLastExecution"
              />
            </EuiFlexItem>
          ) : null}
          {hasWorkflowDefinition && canReadExecutionHistory ? (
            <EuiFlexItem grow={false}>
              <EuiText size="xs">
                <EuiLink
                  href={executionHistoryHref}
                  data-test-subj="contextAutomationExecutionHistoryLink"
                >
                  {i18n.translate(
                    'xpack.contextEngine.aiIndexDetail.automations.executionHistory',
                    {
                      defaultMessage: 'Execution history',
                    }
                  )}
                </EuiLink>
              </EuiText>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      </ItemRow>
      {isPreviewOpen ? (
        <WorkflowYamlPreviewFlyout
          workflowId={automation.value}
          workflowName={displayName}
          onClose={() => setIsPreviewOpen(false)}
        />
      ) : null}
      {isDeleteModalOpen ? (
        <AutomationDeleteConfirmModal
          name={displayName}
          onCancel={() => setIsDeleteModalOpen(false)}
          onConfirm={async () => {
            const saved = await onDelete();
            if (saved) {
              setIsDeleteModalOpen(false);
            }
          }}
        />
      ) : null}
      {isInputsModalOpen && normalizedInputs ? (
        <RunWorkflowInputsModal
          workflowName={displayName}
          inputs={normalizedInputs}
          onSubmit={(values) => {
            setIsInputsModalOpen(false);
            runAutomation(automation.value, values);
          }}
          onCancel={() => setIsInputsModalOpen(false)}
        />
      ) : null}
    </>
  );
};

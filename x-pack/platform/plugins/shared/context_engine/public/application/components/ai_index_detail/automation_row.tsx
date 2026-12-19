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
  EuiIconTip,
  EuiLink,
  EuiLoadingSpinner,
  EuiPopover,
  EuiTableRow,
  EuiTableRowCell,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { WORKFLOWS_APP_ID } from '@kbn/deeplinks-workflows';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import { ExecutionStatus } from '@kbn/workflows';
import { getInputsFromDefinition } from '@kbn/workflows/spec/lib/field_conversion';
import {
  RunWorkflowInputsModal,
  requiresUserSuppliedInputs,
  useWorkflowsCapabilities,
} from '@kbn/workflows-ui';
import React, { useCallback, useMemo, useState } from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../common/telemetry';
import type { RunSettingsWorkflow } from '../../../../common/http_api/run_settings';
import { parseIntervalMinutes } from '../../../../common/validation';
import { useAutomationRowMenuItems } from '../../hooks/use_automation_row_menu_items';
import { useCanWriteContextEngine } from '../../hooks/use_can_write_context_engine';
import { useKibana } from '../../hooks/use_kibana';
import { useLatestWorkflowExecution } from '../../hooks/use_latest_workflow_execution';
import { useRefreshKnowledgeDocumentsAfterRun } from '../../hooks/use_refresh_knowledge_documents_after_run';
import { useRunAutomation } from '../../hooks/use_run_automation';
import {
  getWorkflowExecutionPath,
  getWorkflowExecutionsPath,
} from '../../utils/get_workflow_execution_path';
import { hasReadableWorkflow, type WorkflowSummary } from '../../hooks/use_workflow_summaries';
import { AutomationDeleteConfirmModal } from './automation_delete_confirm_modal';
import { ChangeScheduleModal } from './change_schedule_modal';
import { managedAutomationLabels } from './settings/run_settings_labels';
import { WorkflowYamlPreviewFlyout } from './workflow_yaml_preview_flyout';
import { getWorkflowExecutionStatusDisplay } from './workflow_last_execution';

const FAILED: ReadonlySet<string> = new Set([ExecutionStatus.FAILED, ExecutionStatus.TIMED_OUT]);

const runLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.automations.runAction', {
  defaultMessage: 'Run',
});
const runningLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.automations.running', {
  defaultMessage: 'Running. Open the execution.',
});

const ownerLabels = {
  managed: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.owner.managed', {
    defaultMessage: 'Managed',
  }),
  custom: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.owner.custom', {
    defaultMessage: 'Custom',
  }),
  template: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.owner.template', {
    defaultMessage: 'Template',
  }),
} as const;

const ownerColors = { managed: 'hollow', custom: 'default', template: 'accent' } as const;

interface AutomationRowProps {
  aiIndexId?: string;
  row: RunSettingsWorkflow;
  /** The caller cannot read this workflow, so whether it is enabled or valid is not known. */
  isStateUnknown?: boolean;
  workflowSummary?: WorkflowSummary;
  editHref: string;
  isReadOnly: boolean;
  isBusy: boolean;
  canRun: boolean;
  onDelete: () => Promise<boolean>;
  onChangeSchedule: (interval: string) => Promise<boolean>;
}

/** One automation of an AI index as a table row: who owns it, how often it runs, and its state. */
export const AutomationRow = ({
  aiIndexId,
  row,
  isStateUnknown = false,
  workflowSummary,
  editHref,
  isReadOnly,
  isBusy,
  canRun,
  onDelete,
  onChangeSchedule,
}: AutomationRowProps) => {
  const { workflow_id: workflowId, owner, kind, scheduled, interval, enabled, valid } = row;
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);
  const [isInputsModalOpen, setIsInputsModalOpen] = useState(false);
  const [startedExecutionId, setStartedExecutionId] = useState<string>();
  const clearStartedExecutionId = useCallback(() => setStartedExecutionId(undefined), []);
  const { runAutomation, isLoading } = useRunAutomation({ onStarted: setStartedExecutionId });
  const {
    services: { application },
  } = useKibana();
  const { canReadWorkflowExecution, canReadManagedWorkflowExecution, canUpdateWorkflow } =
    useWorkflowsCapabilities();
  const canReadExecutionHistory =
    canReadWorkflowExecution && (owner !== 'managed' || canReadManagedWorkflowExecution);
  const displayName = kind ? managedAutomationLabels[kind] : (workflowSummary?.name ?? row.name);
  const definition = workflowSummary?.definition;
  const hasWorkflowDefinition =
    hasReadableWorkflow(workflowSummary) || (valid && owner === 'managed');
  const awaitedExecutionIds = startedExecutionId === undefined ? undefined : [startedExecutionId];
  const latest = useLatestWorkflowExecution([workflowId], {
    enabled: valid && canReadExecutionHistory,
    awaitedExecutionIds,
    onAwaitedObserved: clearStartedExecutionId,
  });
  useRefreshKnowledgeDocumentsAfterRun(aiIndexId, latest.isRunning);
  const latestExecution = latest.executions?.[0]?.execution;
  const isRunning = isLoading || latest.isRunning;
  const runningExecutionId = latest.activeExecutionId ?? startedExecutionId;
  const runningHref = runningExecutionId
    ? application.getUrlForApp(WORKFLOWS_APP_ID, {
        path: getWorkflowExecutionPath(workflowId, runningExecutionId),
      })
    : undefined;
  const latestExecutionHref = latestExecution
    ? application.getUrlForApp(WORKFLOWS_APP_ID, {
        path: getWorkflowExecutionPath(workflowId, latestExecution.id),
      })
    : undefined;
  const executionHistoryHref = application.getUrlForApp(WORKFLOWS_APP_ID, {
    path: getWorkflowExecutionsPath(workflowId),
  });

  const normalizedInputs = useMemo(() => getInputsFromDefinition(definition), [definition]);
  const needsManualInputs = useMemo(
    () => requiresUserSuppliedInputs(normalizedInputs),
    [normalizedInputs]
  );

  const closeMenu = useCallback(() => setIsMenuOpen(false), []);
  const openPreview = useCallback(() => setIsPreviewOpen(true), []);
  const openDeleteModal = useCallback(() => setIsDeleteModalOpen(true), []);
  const openScheduleModal = useCallback(() => setIsScheduleModalOpen(true), []);
  const handleRun = useCallback(() => {
    if (!hasWorkflowDefinition) {
      return;
    }
    if (needsManualInputs) {
      setIsInputsModalOpen(true);
    } else {
      runAutomation(workflowId);
    }
  }, [hasWorkflowDefinition, needsManualInputs, runAutomation, workflowId]);

  const canWriteContextEngine = useCanWriteContextEngine();
  // Rescheduling updates the workflow, and deleting changes the AI index.
  const canChangeSchedule =
    !isStateUnknown &&
    scheduled &&
    interval !== undefined &&
    valid &&
    !isReadOnly &&
    canWriteContextEngine &&
    canUpdateWorkflow;
  const menuItems = useAutomationRowMenuItems({
    editHref,
    isReadOnly,
    isBusy,
    canDelete: !isReadOnly && owner !== 'managed' && canWriteContextEngine,
    ...(canChangeSchedule && { onChangeSchedule: openScheduleModal }),
    onCloseMenu: closeMenu,
    onPreview: openPreview,
    onDelete: openDeleteModal,
  });

  const runDisabledReason = isStateUnknown
    ? i18n.translate('xpack.contextEngine.aiIndexDetail.automations.runDisabledUnknown', {
        defaultMessage:
          'Whether this automation is enabled is not known without the Workflows read privilege.',
      })
    : !valid
      ? i18n.translate('xpack.contextEngine.aiIndexDetail.automations.runDisabledInvalid', {
          defaultMessage: 'This workflow is invalid. Fix it in Workflows to run it.',
        })
      : !enabled
        ? i18n.translate('xpack.contextEngine.aiIndexDetail.automations.runDisabledPaused', {
            defaultMessage: 'This automation is paused. Resume it to run it.',
          })
        : undefined;
  const isRunDisabled = isBusy || runDisabledReason !== undefined || !hasWorkflowDefinition;
  const runAriaLabel = runDisabledReason
    ? i18n.translate('xpack.contextEngine.aiIndexDetail.automations.runNamedDisabled', {
        defaultMessage: 'Run {name}. Not available: {reason}',
        values: { name: displayName, reason: runDisabledReason },
      })
    : i18n.translate('xpack.contextEngine.aiIndexDetail.automations.runNamed', {
        defaultMessage: 'Run {name}',
        values: { name: displayName },
      });
  const actionsAriaLabel = i18n.translate(
    'xpack.contextEngine.aiIndexDetail.automations.actionsAriaLabel',
    { defaultMessage: 'Actions for {name}', values: { name: displayName } }
  );

  const lastFailed = latestExecution !== undefined && FAILED.has(latestExecution.status);
  const status = isStateUnknown
    ? {
        label: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.status.unknown', {
          defaultMessage: 'Unknown',
        }),
        color: 'default',
      }
    : !valid
      ? {
          label: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.status.invalid', {
            defaultMessage: 'Invalid',
          }),
          color: 'danger',
        }
      : lastFailed
        ? {
            label: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.status.failed', {
              defaultMessage: 'Last run failed',
            }),
            color: 'danger',
          }
        : !enabled
          ? {
              label: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.status.paused', {
                defaultMessage: 'Paused',
              }),
              color: 'default',
            }
          : scheduled
            ? {
                label: i18n.translate(
                  'xpack.contextEngine.aiIndexDetail.automations.status.enabled',
                  { defaultMessage: 'Enabled' }
                ),
                color: 'success',
              }
            : {
                label: i18n.translate(
                  'xpack.contextEngine.aiIndexDetail.automations.status.ready',
                  {
                    defaultMessage: 'Ready',
                  }
                ),
                color: 'success',
              };

  const intervalMinutes = interval ? parseIntervalMinutes(interval) : undefined;
  const nextRun =
    !isStateUnknown && enabled && valid && latestExecution?.startedAt && intervalMinutes
      ? new Date(new Date(latestExecution.startedAt).getTime() + intervalMinutes * 60_000)
      : undefined;

  return (
    <>
      <EuiTableRow data-test-subj="contextAiIndexAutomationRow">
        <EuiTableRowCell
          mobileOptions={{ header: columnLabels.automation }}
          textOnly={false}
          data-test-subj="contextAutomationName"
        >
          <EuiText size="s" className="eui-textTruncate">
            <strong>{displayName}</strong>
          </EuiText>
        </EuiTableRowCell>
        <EuiTableRowCell mobileOptions={{ header: columnLabels.owner }} textOnly={false}>
          <EuiBadge color={ownerColors[owner]} data-test-subj="contextAutomationOwner">
            {ownerLabels[owner]}
          </EuiBadge>
        </EuiTableRowCell>
        <EuiTableRowCell mobileOptions={{ header: columnLabels.runs }} textOnly={false}>
          {scheduled ? (
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <span data-test-subj="contextAutomationRuns">
                  {interval
                    ? i18n.translate('xpack.contextEngine.aiIndexDetail.automations.every', {
                        defaultMessage: 'Every {interval}',
                        values: { interval },
                      })
                    : i18n.translate('xpack.contextEngine.aiIndexDetail.automations.scheduled', {
                        defaultMessage: 'Scheduled',
                      })}
                </span>
              </EuiFlexItem>
              {row.edited && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip
                    content={i18n.translate(
                      'xpack.contextEngine.aiIndexDetail.automations.editedTooltip',
                      {
                        defaultMessage:
                          'Changed from this row. It differs from what the budget sets.',
                      }
                    )}
                  >
                    <EuiBadge color="warning" tabIndex={0} data-test-subj="contextAutomationEdited">
                      {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.edited', {
                        defaultMessage: 'Edited',
                      })}
                    </EuiBadge>
                  </EuiToolTip>
                </EuiFlexItem>
              )}
              {row.budget_controlled && (
                <EuiFlexItem grow={false} data-test-subj="contextAutomationBudgetHint">
                  <EuiIconTip
                    type="controls"
                    color="subdued"
                    content={i18n.translate(
                      'xpack.contextEngine.aiIndexDetail.automations.budgetHint',
                      { defaultMessage: 'Schedule set by the budget.' }
                    )}
                  />
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          ) : (
            <EuiText size="s" color="subdued" data-test-subj="contextAutomationRuns">
              {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.manual', {
                defaultMessage: 'Manual',
              })}
            </EuiText>
          )}
        </EuiTableRowCell>
        <EuiTableRowCell mobileOptions={{ header: columnLabels.status }} textOnly={false}>
          <EuiBadge color={status.color} data-test-subj="contextAutomationStatus">
            {status.label}
          </EuiBadge>
        </EuiTableRowCell>
        <EuiTableRowCell mobileOptions={{ header: columnLabels.lastRun }} textOnly={false}>
          <span data-test-subj="contextAutomationLastExecution">
            {!canReadExecutionHistory ? (
              '-'
            ) : latest.isError ? (
              i18n.translate('xpack.contextEngine.aiIndexDetail.automations.statusUnavailable', {
                defaultMessage: 'Status unavailable',
              })
            ) : latestExecution?.startedAt ? (
              <EuiLink href={latestExecutionHref}>
                <FormattedRelative value={new Date(latestExecution.startedAt)} />
              </EuiLink>
            ) : latestExecution ? (
              (getWorkflowExecutionStatusDisplay(latestExecution.status)?.label ??
              latestExecution.status)
            ) : (
              i18n.translate('xpack.contextEngine.aiIndexDetail.automations.neverRun', {
                defaultMessage: 'Never run',
              })
            )}
          </span>
        </EuiTableRowCell>
        <EuiTableRowCell mobileOptions={{ header: columnLabels.nextRun }} textOnly={false}>
          <span data-test-subj="contextAutomationNextRun">
            {nextRun ? (
              <EuiToolTip
                content={i18n.translate(
                  'xpack.contextEngine.aiIndexDetail.automations.nextRunEstimate',
                  { defaultMessage: 'Estimated from the last run and the schedule.' }
                )}
              >
                <span tabIndex={0}>
                  {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.estimated', {
                    defaultMessage: 'Est.',
                  })}{' '}
                  <FormattedRelative value={nextRun} />
                </span>
              </EuiToolTip>
            ) : !isStateUnknown && !enabled && valid ? (
              i18n.translate('xpack.contextEngine.aiIndexDetail.automations.nextPaused', {
                defaultMessage: 'Paused',
              })
            ) : (
              '-'
            )}
          </span>
        </EuiTableRowCell>
        <EuiTableRowCell
          align="right"
          mobileOptions={{ header: columnLabels.actions }}
          textOnly={false}
        >
          <EuiFlexGroup
            gutterSize="xs"
            alignItems="center"
            justifyContent="flexEnd"
            responsive={false}
          >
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
                <EuiToolTip content={runDisabledReason ?? runLabel} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType="play"
                    color="text"
                    aria-label={runAriaLabel}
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
            {valid && canReadExecutionHistory ? (
              <EuiFlexItem grow={false}>
                <EuiLink
                  href={executionHistoryHref}
                  aria-label={i18n.translate(
                    'xpack.contextEngine.aiIndexDetail.automations.executionHistoryNamed',
                    {
                      defaultMessage: 'Execution history of {name}',
                      values: { name: displayName },
                    }
                  )}
                  data-test-subj="contextAutomationExecutionHistoryLink"
                >
                  {i18n.translate(
                    'xpack.contextEngine.aiIndexDetail.automations.executionHistory',
                    { defaultMessage: 'Execution history' }
                  )}
                </EuiLink>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
        </EuiTableRowCell>
      </EuiTableRow>
      {isPreviewOpen ? (
        <WorkflowYamlPreviewFlyout
          workflowId={workflowId}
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
      {isScheduleModalOpen && interval !== undefined ? (
        <ChangeScheduleModal
          name={displayName}
          interval={interval}
          isBudgetControlled={owner === 'managed'}
          isSaving={isSavingSchedule}
          onCancel={() => setIsScheduleModalOpen(false)}
          onApply={async (next) => {
            setIsSavingSchedule(true);
            const saved = await onChangeSchedule(next);
            setIsSavingSchedule(false);
            if (saved) {
              setIsScheduleModalOpen(false);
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
            runAutomation(workflowId, values);
          }}
          onCancel={() => setIsInputsModalOpen(false)}
        />
      ) : null}
    </>
  );
};

/** The column headers of the automations table, shared with its mobile layout. */
export const columnLabels = {
  automation: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.column.automation', {
    defaultMessage: 'Automation',
  }),
  owner: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.column.owner', {
    defaultMessage: 'Owner',
  }),
  runs: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.column.runs', {
    defaultMessage: 'Runs',
  }),
  status: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.column.status', {
    defaultMessage: 'Status',
  }),
  lastRun: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.column.lastRun', {
    defaultMessage: 'Last run',
  }),
  nextRun: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.column.nextRun', {
    defaultMessage: 'Next run',
  }),
  actions: i18n.translate('xpack.contextEngine.aiIndexDetail.automations.column.actions', {
    defaultMessage: 'Actions',
  }),
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonIcon, EuiPageTemplate, EuiToolTip } from '@elastic/eui';
import { css } from '@emotion/react';
import { selectUnit } from '@formatjs/intl-utils';
import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux-v7';
import { useLocation, useParams } from 'react-router-dom';
import useObservable from 'react-use/lib/useObservable';
import type { AppHeaderBack, AppHeaderBadge } from '@kbn/app-header';
import { AppHeader } from '@kbn/app-header';
import { ChangeHistoryModalContext } from '@kbn/change-history-ui';
import type { AppMenuConfig, AppMenuItemType } from '@kbn/core-chrome-app-menu-components';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { i18n } from '@kbn/i18n';
import {
  getFormTriggerId,
  getRunAsServiceAccountId,
  isFormTrigger,
  WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID,
} from '@kbn/workflows';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { useRunAsBadges } from './use_run_as_badges';
import { useTriggerQuotaBadges } from './use_trigger_quota_badges';
import { WorkflowAccessControlModal } from './workflow_access_control_modal';
import { WorkflowSettingsFlyout } from './workflow_settings_flyout';
import { PLUGIN_ID, WORKFLOWS_DOCUMENTATION_URL } from '../../../../common';
import { useUpdateWorkflow } from '../../../entities/workflows/model/use_update_workflow';
import {
  selectEditorWorkflowDefinition,
  selectHasChanges,
  selectHasYamlSchemaValidationErrors,
  selectIsSaveInProgress,
  selectIsYamlSynced,
  selectIsYamlSyntaxValid,
  selectWorkflow,
} from '../../../entities/workflows/store/workflow_detail/selectors';
import { useDisableWorkflowsConfirmation } from '../../../features/linked_rules/model/use_disable_workflows_confirmation';
import { useSaveYamlWithConfirmation } from '../../../features/linked_rules/model/use_save_yaml_with_confirmation';
import {
  getFormShareStatusView,
  useWorkflowForm,
  WorkflowFormShareModal,
} from '../../../features/share_form';
import { useWorkflowDependentsContext } from '../../../features/workflow_dependents/model/workflow_dependents_context';
import {
  getCalledWorkflowsBadge,
  getDependentsBadge,
} from '../../../features/workflow_dependents/ui/get_dependents_badge';
import { useKibana } from '../../../hooks/use_kibana';
import { useWorkflowEditorReadOnly } from '../../../hooks/use_workflow_editor_read_only';
import { useWorkflowUrlState } from '../../../hooks/use_workflow_url_state';
import { useWorkflowsExperimentalUiSetting } from '../../../hooks/use_workflows_experimental_ui_setting';
import { getSaveWorkflowTooltipContent } from '../../../shared/ui';
import { getAddConnectorsMenuItem } from '../../../shared/ui/get_add_connectors_menu_item';
import {
  getReturnDestinationFromSearch,
  navigateToWorkflowsList,
  type WorkflowDetailRouteState,
} from '../../../shared/utils/workflow_navigation';
import { triggerSchemas } from '../../../trigger_schemas';
import {
  accessAndRunAsTitle,
  RunAsPanel,
} from '../../../widgets/workflow_yaml_editor/ui/service_accounts/run_as_panel';

const executionsTabReadExecutionDisabledTooltip = i18n.translate(
  'workflows.workflowDetailHeader.executionsTabReadExecutionDisabledTooltip',
  {
    defaultMessage:
      'You need the Workflows "Read Workflow Execution" privilege to view workflow executions.',
  }
);

const executionsTabReadManagedExecutionDisabledTooltip = i18n.translate(
  'workflows.workflowDetailHeader.executionsTabReadManagedExecutionDisabledTooltip',
  {
    defaultMessage:
      'You need the Workflows "Read workflow executions" and "Read managed workflow executions" privileges to view managed workflow executions.',
  }
);

const useWorkflowDetailHeaderBack = (): AppHeaderBack => {
  const { application } = useKibana().services;
  const location = useLocation<WorkflowDetailRouteState | undefined>();
  const appList = useObservable(application.applications$);

  // Honor `returnApp`/`returnPath` query params when the app is known.
  return useMemo<AppHeaderBack>(() => {
    const returnDestination = getReturnDestinationFromSearch(location.search);
    const returnApp = returnDestination && appList?.get(returnDestination.returnAppId);

    if (returnDestination && returnApp) {
      return {
        href: application.getUrlForApp(returnDestination.returnAppId, {
          path: returnDestination.returnPath,
        }),
        label: returnApp.title,
        onClick: (event) => {
          event.preventDefault();
          application.navigateToApp(
            returnDestination.returnAppId,
            returnDestination.returnPath ? { path: returnDestination.returnPath } : undefined
          );
        },
      };
    }

    return {
      href: `/app/${PLUGIN_ID}`,
      label: i18n.translate('workflows.workflowDetailHeader.backLinkLabel', {
        defaultMessage: 'Workflows',
      }),
      onClick: (event) => {
        event.preventDefault();
        void navigateToWorkflowsList(application, location.state);
      },
    };
  }, [application, appList, location.search, location.state]);
};

export interface WorkflowDetailHeaderProps {
  isLoading: boolean;
  onEditGranted?: () => void;
  // TODO: manage it in a workflow state context
  highlightDiff: boolean;
  setHighlightDiff: React.Dispatch<React.SetStateAction<boolean>>;
  /** When provided, Executions opens the flyout list instead of switching editor tabs. */
  onOpenExecutionList?: () => void;
}

export const WorkflowDetailHeader = React.memo(
  ({
    isLoading,
    onEditGranted,
    highlightDiff,
    setHighlightDiff,
    onOpenExecutionList,
  }: WorkflowDetailHeaderProps) => {
    const { id: workflowId } = useParams<{ id?: string }>();
    const { application, workflowsManagement } = useKibana().services;
    const modesEnabled = workflowsManagement?.runAsModesEnabled === true;
    const back = useWorkflowDetailHeaderBack();
    const styles = useMemoCss(componentStyles);
    const [isAccessOpen, setIsAccessOpen] = useState(false);
    const [isFormShareOpen, setIsFormShareOpen] = useState(false);
    const {
      canCreateWorkflow,
      canUpdateWorkflow: hasUpdatePrivilege,
      canReadWorkflow,
      canReadWorkflowExecution,
      canReadManagedWorkflowExecution,
      canExecuteWorkflow,
    } = useWorkflowsCapabilities();

    const { activeTab, isViewingExecution, setActiveTab } = useWorkflowUrlState();
    const isExecutionsTab = activeTab === 'executions';

    const workflow = useSelector(selectWorkflow);
    const editorDefinition = useSelector(selectEditorWorkflowDefinition);
    const canUpdateWorkflow = hasUpdatePrivilege && workflow?.permissions?.edit !== false;
    const canManageAccess = hasUpdatePrivilege && workflow?.permissions?.manage === true;
    // The form API checks this workflow's ACL, like Run and Test do.
    const canShareForm = canExecuteWorkflow && workflow?.permissions?.execute !== false;
    const isManagedWorkflow = workflow?.managed === true;
    const isEditorReadOnly = useWorkflowEditorReadOnly();
    const isVisualEditorEnabled = useWorkflowsExperimentalUiSetting(
      WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID
    );
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    // The settings flyout is always reachable, but only editable with the visual editor on and
    // when the user can edit the workflow.
    const isSettingsReadOnly = !isVisualEditorEnabled || isEditorReadOnly;
    const canReadVisibleWorkflowExecution =
      canReadWorkflowExecution && (!isManagedWorkflow || canReadManagedWorkflowExecution);
    const quotaBadges = useTriggerQuotaBadges(
      workflowId,
      workflow,
      canReadVisibleWorkflowExecution
    );

    const executionsTabDisabledTooltip = isManagedWorkflow
      ? executionsTabReadManagedExecutionDisabledTooltip
      : executionsTabReadExecutionDisabledTooltip;
    const isSyntaxValid = useSelector(selectIsYamlSyntaxValid);
    const hasYamlSchemaValidationErrors = useSelector(selectHasYamlSchemaValidationErrors);
    const hasUnsavedChanges = useSelector(selectHasChanges);
    // A workflow that was never saved has nothing to be unchanged from, even when it was seeded (a
    // remix): only a saved one has no reason to save without a change. This is Save's rule; the
    // "Unsaved changes" badge keeps `hasUnsavedChanges`, so a seeded page still shows none.
    const hasSomethingToSave = !workflowId || hasUnsavedChanges;
    const isYamlSynced = useSelector(selectIsYamlSynced);

    const { name, isEnabled, lastUpdatedAt } = useMemo(
      () => ({
        name: editorDefinition?.name ?? workflow?.name ?? 'New workflow',
        isEnabled: workflow?.enabled ?? false,
        lastUpdatedAt: workflow ? new Date(workflow.lastUpdatedAt) : null,
      }),
      [editorDefinition?.name, workflow]
    );

    const openSettings = useCallback(() => {
      setIsSettingsOpen(true);
    }, []);
    const closeSettings = useCallback(() => {
      setIsSettingsOpen(false);
    }, []);

    const settingsAriaLabel = i18n.translate('workflows.workflowDetailHeader.settingsAriaLabel', {
      defaultMessage: 'Workflow settings',
    });

    const { confirmDisable, confirmModal: disableConfirmModal } = useDisableWorkflowsConfirmation();
    const saveYaml = useSaveYamlWithConfirmation(confirmDisable);
    const isSaving = useSelector(selectIsSaveInProgress);
    const runAsBadges = useRunAsBadges(
      modesEnabled && !isManagedWorkflow,
      canUpdateWorkflow && !isSaving && !isLoading
    );
    const handleSaveWorkflow = useCallback(() => {
      saveYaml();
    }, [saveYaml]);

    const workflowDependents = useWorkflowDependentsContext();
    const openLinks = workflowDependents?.openLinks;
    const openDependents = useCallback(() => openLinks?.('usedBy'), [openLinks]);
    const openCalledWorkflows = useCallback(() => openLinks?.('runs'), [openLinks]);

    const updateWorkflow = useUpdateWorkflow();

    const [savedLabel, setSavedLabel] = useState<string>('');

    useEffect(() => {
      if (hasUnsavedChanges || !workflowId || !lastUpdatedAt) {
        return;
      }

      const formatter = new Intl.RelativeTimeFormat(i18n.getLocale(), {
        numeric: 'auto',
        style: 'short',
      });

      const updateLabel = () => {
        const { value, unit } = selectUnit(lastUpdatedAt);
        if (unit === 'second') {
          setSavedLabel(
            i18n.translate('workflows.savedJustNow', {
              defaultMessage: 'Saved just now',
            })
          );
        } else {
          setSavedLabel(
            i18n.translate('workflows.savedAgo', {
              defaultMessage: 'Saved {relativeTime}',
              values: { relativeTime: formatter.format(value, unit) },
            })
          );
        }
      };

      updateLabel();
      const interval = setInterval(updateLabel, 30_000);

      return () => clearInterval(interval);
    }, [hasUnsavedChanges, workflowId, lastUpdatedAt]);

    // Combined validity: syntax must parse AND no strict validation errors AND server considers it valid.
    // workflow?.valid !== false covers the initial page load before Monaco validates.
    const isSchemaValid =
      isSyntaxValid && !hasYamlSchemaValidationErrors && workflow?.valid !== false;
    // Validation errors block turning the workflow on, not off.
    const canToggleEnabled = isEnabled || isSchemaValid;

    const saveWorkflowTooltipContent = useMemo(() => {
      const isCreate = !workflowId;
      return getSaveWorkflowTooltipContent({
        isExecutionsTab: isViewingExecution,
        canSaveWorkflow: isCreate ? canCreateWorkflow : canUpdateWorkflow,
        isCreate,
        hasUnsavedChanges: hasSomethingToSave,
        isManagedWorkflow,
      });
    }, [
      isViewingExecution,
      workflowId,
      canCreateWorkflow,
      canUpdateWorkflow,
      hasSomethingToSave,
      isManagedWorkflow,
    ]);

    const canSaveWorkflow = useMemo(() => {
      return workflowId ? canUpdateWorkflow : canCreateWorkflow;
    }, [canUpdateWorkflow, canCreateWorkflow, workflowId]);

    const enabledSwitchTooltipContent = useMemo(() => {
      if (hasUnsavedChanges) {
        return i18n.translate('workflows.workflowDetailHeader.unsaved', {
          defaultMessage: 'Save changes to enable/disable workflow',
        });
      }
      if (!canToggleEnabled) {
        return i18n.translate('workflows.workflowDetailHeader.invalid', {
          defaultMessage: 'Fix validation errors to enable workflow',
        });
      }
      return undefined;
    }, [hasUnsavedChanges, canToggleEnabled]);

    const toggleExecutionsPanel = useCallback(() => {
      if (onOpenExecutionList) {
        onOpenExecutionList();
        return;
      }
      setActiveTab(isExecutionsTab ? 'workflow' : 'executions');
    }, [isExecutionsTab, onOpenExecutionList, setActiveTab]);

    const executionsToggleItem = useMemo<AppMenuItemType>(
      () => ({
        id: 'toggleExecutions',
        order: 0,
        label: i18n.translate('workflows.workflowDetailHeader.executionsButton', {
          defaultMessage: 'Executions',
        }),
        iconType: 'videoPlayer',
        isSelected: isExecutionsTab,
        run: toggleExecutionsPanel,
        disableButton: !canReadVisibleWorkflowExecution,
        tooltipContent: !canReadVisibleWorkflowExecution ? executionsTabDisabledTooltip : undefined,
        testId: 'workflowDetailExecutionsButton',
      }),
      [
        isExecutionsTab,
        toggleExecutionsPanel,
        canReadVisibleWorkflowExecution,
        executionsTabDisabledTooltip,
      ]
    );

    const changeHistoryModal = useContext(ChangeHistoryModalContext);
    const openHistoryModal = useCallback(() => {
      changeHistoryModal?.openModal();
    }, [changeHistoryModal]);
    const showHistoryButton = Boolean(canReadWorkflow && !isViewingExecution && changeHistoryModal);

    const historyItem = useMemo<AppMenuItemType | undefined>(() => {
      if (!showHistoryButton) {
        return undefined;
      }

      return {
        id: 'workflowHistory',
        order: 2,
        label: i18n.translate('workflows.workflowDetailHeader.historyButton', {
          defaultMessage: 'History',
        }),
        iconType: 'clock',
        run: openHistoryModal,
        testId: 'workflowDetailHistoryButton',
      };
    }, [showHistoryButton, openHistoryModal]);

    // The form serves the saved definition, so the button follows the saved form trigger.
    const savedFormTrigger = useMemo(
      () =>
        triggerSchemas.getTriggerSchemaOptions().includeFormTrigger
          ? workflow?.definition?.triggers?.find(isFormTrigger)
          : undefined,
      [workflow?.definition?.triggers]
    );
    const formId = savedFormTrigger ? getFormTriggerId(savedFormTrigger) : undefined;
    const { data: sharedForm } = useWorkflowForm(workflowId, formId, { enabled: canShareForm });
    const formShareStatus = useMemo(
      () => (sharedForm ? getFormShareStatusView(sharedForm, 'header') : undefined),
      [sharedForm]
    );

    const shareFormItem = useMemo<AppMenuItemType | undefined>(() => {
      if (!workflowId || !savedFormTrigger || !canShareForm || isViewingExecution) {
        return undefined;
      }
      return {
        id: 'shareForm',
        // Before History: for a workflow with a form, sharing it is the main thing to do here.
        order: 1,
        label: i18n.translate('workflows.workflowDetailHeader.shareFormButton', {
          defaultMessage: 'Share form',
        }),
        iconType: 'link',
        tooltipContent: formShareStatus?.tooltip,
        run: () => setIsFormShareOpen(true),
        testId: 'workflowDetailShareFormButton',
      };
    }, [workflowId, savedFormTrigger, canShareForm, isViewingExecution, formShareStatus]);

    const enabledSwitchConfig = useMemo<NonNullable<AppMenuConfig['switch']> | undefined>(() => {
      if (!workflowId) {
        return undefined;
      }

      return {
        id: 'enabledSwitch',
        label: i18n.translate('workflows.workflowDetailHeader.enabled', {
          defaultMessage: 'Enabled',
        }),
        labelProps: {},
        checked: isEnabled,
        onChange: async (checked: boolean) => {
          if (!checked && !(await confirmDisable([workflowId]))) {
            return;
          }
          updateWorkflow({ workflow: { enabled: checked } });
        },
        disabled: isLoading || !canUpdateWorkflow || !canToggleEnabled || hasUnsavedChanges,
        tooltipContent: enabledSwitchTooltipContent,
        'data-test-subj': 'workflowEnabledSwitch',
      };
    }, [
      workflowId,
      isEnabled,
      confirmDisable,
      updateWorkflow,
      isLoading,
      canUpdateWorkflow,
      canToggleEnabled,
      hasUnsavedChanges,
      enabledSwitchTooltipContent,
    ]);

    const addConnectorsMenuItem = useMemo(
      () => getAddConnectorsMenuItem(application),
      [application]
    );

    const badges = useMemo<AppHeaderBadge[]>(() => {
      const result: AppHeaderBadge[] = [...runAsBadges];

      result.push({
        label: settingsAriaLabel,
        // Custom gear control sits beside the title; AppHeader has no public titleAppend.
        renderCustomBadge: () => (
          <EuiToolTip content={settingsAriaLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="gear"
              color="text"
              aria-label={settingsAriaLabel}
              onClick={openSettings}
              data-test-subj="workflowSettingsButton"
            />
          </EuiToolTip>
        ),
      });

      result.push(...quotaBadges);
      if (formShareStatus) {
        result.push({
          label: formShareStatus.label,
          color: formShareStatus.color,
          tooltip: formShareStatus.tooltip,
          onClick: () => setIsFormShareOpen(true),
          onClickAriaLabel: i18n.translate('workflows.workflowDetailHeader.shareFormStatusBadge', {
            defaultMessage: 'Share form, {status}',
            values: { status: formShareStatus.label },
          }),
          'data-test-subj': 'workflowDetailFormStatusBadge',
        });
      }

      if (isManagedWorkflow) {
        result.push({
          label: i18n.translate('workflows.managedWorkflowBadge.label', {
            defaultMessage: 'Managed',
          }),
          color: 'primary',
          tooltip: i18n.translate('workflows.managedWorkflowBadge.tooltip', {
            defaultMessage: 'Elastic manages this workflow.',
          }),
          'data-test-subj': 'workflowDetailManagedBadge',
        });
      }

      if (hasUnsavedChanges) {
        result.push({
          label: i18n.translate('workflows.unsavedChangesBadge', {
            defaultMessage: 'Unsaved changes',
          }),
          color: 'warning',
          // A new workflow has no saved version to diff against, so the badge is not a toggle.
          ...(workflowId && {
            onClick: () => setHighlightDiff((state) => !state),
            onClickAriaLabel: highlightDiff
              ? i18n.translate('workflows.unsavedChangesBadge.hideDiff', {
                  defaultMessage: 'Unsaved changes, hide diff highlighting',
                })
              : i18n.translate('workflows.unsavedChangesBadge.showDiff', {
                  defaultMessage: 'Unsaved changes, show diff highlighting',
                }),
          }),
          'data-test-subj': 'workflowUnsavedChangesBadge',
        });
      } else if (workflowId && savedLabel) {
        result.push({
          label: savedLabel,
          color: 'primary',
          'data-test-subj': 'workflowSavedChangesBadge',
        });
      }

      const dependentsBadge = getDependentsBadge({
        analysis: workflowDependents?.dependents.analysis,
        onClick: openDependents,
      });
      if (dependentsBadge) {
        result.push(dependentsBadge);
      }
      const calledBadge = getCalledWorkflowsBadge({
        calledWorkflows: workflowDependents?.dependents.calledWorkflows,
        onClick: openCalledWorkflows,
      });
      if (calledBadge) {
        result.push(calledBadge);
      }

      return result;
    }, [
      quotaBadges,
      runAsBadges,
      formShareStatus,
      settingsAriaLabel,
      openSettings,
      isManagedWorkflow,
      hasUnsavedChanges,
      workflowId,
      savedLabel,
      highlightDiff,
      setHighlightDiff,
      workflowDependents?.dependents.analysis,
      workflowDependents?.dependents.calledWorkflows,
      openDependents,
      openCalledWorkflows,
    ]);

    const appMenu = useMemo<AppMenuConfig>(() => {
      const items: AppMenuItemType[] = [];
      if (workflowId) {
        items.push(executionsToggleItem);
      }
      if (historyItem) {
        items.push(historyItem);
      }
      if (shareFormItem) {
        items.push(shareFormItem);
      }
      if (addConnectorsMenuItem) {
        items.push(addConnectorsMenuItem);
      }

      return {
        primaryActionItem: {
          id: 'saveWorkflow',
          label: i18n.translate('workflows.saveButtonText', {
            defaultMessage: 'Save',
          }),
          iconType: 'save',
          run: handleSaveWorkflow,
          disableButton:
            isViewingExecution ||
            !canSaveWorkflow ||
            isLoading ||
            isSaving ||
            isManagedWorkflow ||
            !isYamlSynced ||
            !hasSomethingToSave,
          isLoading: isSaving,
          tooltipContent: saveWorkflowTooltipContent ?? undefined,
          testId: 'saveWorkflowHeaderButton',
        },
        switch: enabledSwitchConfig,
        items,
      };
    }, [
      isViewingExecution,
      workflowId,
      historyItem,
      executionsToggleItem,
      shareFormItem,
      addConnectorsMenuItem,
      enabledSwitchConfig,
      handleSaveWorkflow,
      canSaveWorkflow,
      isLoading,
      isSaving,
      isManagedWorkflow,
      isYamlSynced,
      hasSomethingToSave,
      saveWorkflowTooltipContent,
    ]);

    // An administrator can manage sharing without permission to save the workflow.
    const showRunAsPanel = modesEnabled && (canSaveWorkflow || !canManageAccess);
    const share = useMemo(() => {
      if (showRunAsPanel && !isManagedWorkflow) {
        const disabledReason = isViewingExecution
          ? i18n.translate('workflows.accessAndRunAs.viewingExecution', {
              defaultMessage: 'Return to the editor to change access and Run as.',
            })
          : !canSaveWorkflow
            ? saveWorkflowTooltipContent
            : !isYamlSynced || isSaving || isLoading
              ? i18n.translate('workflows.accessAndRunAs.busy', {
                  defaultMessage: 'Wait for the workflow editor to finish updating.',
                })
              : undefined;
        return {
          label: accessAndRunAsTitle,
          onClick: () => setIsAccessOpen(true),
          isDisabled: Boolean(disabledReason),
          tooltip: disabledReason ? { content: disabledReason } : undefined,
        };
      }
      if (!workflowId || isManagedWorkflow) return undefined;
      return {
        label: i18n.translate('workflows.access.buttonLabel', { defaultMessage: 'Access control' }),
        onClick: () => setIsAccessOpen(true),
        isDisabled: !canManageAccess,
        tooltip: !canManageAccess
          ? {
              content:
                workflow?.permissions?.manage === false
                  ? i18n.translate('workflows.access.ownerOnlyTooltip', {
                      defaultMessage:
                        'Only the workflow owner and administrators can manage access.',
                    })
                  : i18n.translate('workflows.access.updatePrivilegeTooltip', {
                      defaultMessage: 'You need the Workflows Update privilege to manage access.',
                    }),
            }
          : undefined,
      };
    }, [
      showRunAsPanel,
      saveWorkflowTooltipContent,
      canSaveWorkflow,
      isYamlSynced,
      isViewingExecution,
      isSaving,
      isLoading,
      canManageAccess,
      isManagedWorkflow,
      workflow?.permissions?.manage,
      workflowId,
    ]);

    return (
      <>
        <EuiPageTemplate offset={0} minHeight={0} grow={false} css={styles.pageTemplate}>
          <AppHeader
            title={name}
            back={back}
            badges={badges}
            share={share}
            menu={appMenu}
            docLink={WORKFLOWS_DOCUMENTATION_URL}
            spacing="compact"
          />
        </EuiPageTemplate>
        <WorkflowSettingsFlyout
          isOpen={isSettingsOpen}
          onClose={closeSettings}
          readOnly={isSettingsReadOnly}
        />
        {isAccessOpen && showRunAsPanel && <RunAsPanel onClose={() => setIsAccessOpen(false)} />}
        {isAccessOpen && !showRunAsPanel && workflow && (
          <WorkflowAccessControlModal
            workflow={workflow}
            onClose={() => setIsAccessOpen(false)}
            onEditGranted={modesEnabled ? onEditGranted : undefined}
          />
        )}
        {isFormShareOpen && workflowId && savedFormTrigger && (
          <WorkflowFormShareModal
            workflowId={workflowId}
            formId={getFormTriggerId(savedFormTrigger)}
            serviceAccountId={
              modesEnabled
                ? getRunAsServiceAccountId(workflow?.definition?.settings)
                : workflow?.definition?.settings?.run_as
            }
            onClose={() => setIsFormShareOpen(false)}
          />
        )}
        {disableConfirmModal}
      </>
    );
  }
);
WorkflowDetailHeader.displayName = 'WorkflowDetailHeader';

const componentStyles = {
  pageTemplate: css({
    flexGrow: 0,
  }),
};

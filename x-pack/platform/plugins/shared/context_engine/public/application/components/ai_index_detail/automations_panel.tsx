/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiPopover,
  EuiSpacer,
  EuiTable,
  EuiTableBody,
  EuiTableHeader,
  EuiTableHeaderCell,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { WORKFLOWS_APP_ID } from '@kbn/deeplinks-workflows';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import React, { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { css } from '@emotion/react';
import { CONTEXT_ENGINE_APP_ID } from '../../../../common/features';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../common/telemetry';
import { MAX_AI_INDEX_AUTOMATIONS } from '../../../../common/constants';
import { isDreamingAutomation } from '../../../../common/dreaming';
import type { RunSettingsWorkflow } from '../../../../common/http_api/run_settings';
import type { GetAiIndexResponse } from '../../../../common/http_api/ai_indices';
import { useAutomationsEditor } from '../../hooks/use_automations_editor';
import { useKibana } from '../../hooks/use_kibana';
import { useMemoryEnabled } from '../../hooks/use_memory_enabled';
import { useRunSettings } from '../../hooks/use_run_settings';
import { useRunSettingsActions } from '../../hooks/use_run_settings_actions';
import { useSuggestAutomation } from '../../hooks/use_suggest_automation';
import { useWorkflowSummaries } from '../../hooks/use_workflow_summaries';
import { getVisibleAutomations } from '../../utils/visible_automations';
import { AiIndexDetailPanelDescription } from './ai_index_detail_panel_description';
import {
  AiIndexDetailPanelEmptyState,
  AiIndexDetailPanelEmptyStateSkeleton,
} from './ai_index_detail_panel_empty_prompt';
import { AutomationRow, columnLabels } from './automation_row';
import { AUTOMATIONS_HEADING_ID, AUTOMATIONS_PANEL_ID } from './automations_panel_id';

/**
 * Builds the query string that tells the Workflows app to send its back button
 * to `returnPath` (the AI index tab the user came from) instead of the Workflows list.
 */
const getWorkflowReturnSearch = (returnPath: string): string =>
  new URLSearchParams({
    returnApp: CONTEXT_ENGINE_APP_ID,
    returnPath,
  }).toString();

interface AutomationsPanelProps {
  isLoading: boolean;
  aiIndex: GetAiIndexResponse | undefined;
  onSaved: () => void;
  isManaged: boolean;
  /**
   * Replaces the default "Add automation" menu in the panel header. When set, the
   * empty state has no add button either, so the page decides where adding happens.
   */
  headerAction?: ReactNode;
}

export const AutomationsPanel = ({
  isLoading,
  aiIndex,
  onSaved,
  isManaged,
  headerAction,
}: AutomationsPanelProps) => {
  const {
    services: { application },
  } = useKibana();
  const { automations, isCreating, isBusy, deleteAutomation, createAndAttach } =
    useAutomationsEditor({ aiIndex, onSaved });
  const isMemoryEnabled = useMemoryEnabled();
  const visibleAutomations = useMemo(
    () => getVisibleAutomations(automations, isMemoryEnabled),
    [automations, isMemoryEnabled]
  );
  const { runSettings, isLoading: isLoadingRunSettings } = useRunSettings(aiIndex?.id ?? '', {
    enabled: aiIndex !== undefined,
  });
  const { setSchedule } = useRunSettingsActions(aiIndex?.id ?? '');
  // The rows come from the run settings, which know the owner and the schedule of each automation.
  // An attached automation the run settings leave out, because the caller may not read it, or all
  // of them without run settings, still shows by its id, as a custom one.
  const baseRows = useMemo<RunSettingsWorkflow[]>(() => {
    const known = new Set<string>();
    const fromRunSettings = runSettings
      ? runSettings.workflows.filter((row) => {
          known.add(row.workflow_id);
          return (
            isMemoryEnabled ||
            row.kind === 'feedback_analysis' ||
            (row.kind === undefined &&
              !isDreamingAutomation({ type: 'workflow', value: row.workflow_id }))
          );
        })
      : [];
    const attached = visibleAutomations
      .filter((automation) => automation.type === 'workflow' && !known.has(automation.value))
      .map(({ value }) => ({
        workflow_id: value,
        name: value,
        owner: 'custom' as const,
        scheduled: true,
        enabled: true,
        valid: true,
        edited: false,
        budget_controlled: false,
      }));
    return [...fromRunSettings, ...attached];
  }, [isMemoryEnabled, runSettings, visibleAutomations]);
  const visibleWorkflowIds = useMemo(() => baseRows.map((row) => row.workflow_id), [baseRows]);
  const {
    summaries,
    isLoading: isLoadingSummaries,
    missingReadPrivilege,
  } = useWorkflowSummaries(visibleWorkflowIds);
  // For a row the run settings do not describe, what the workflow itself says about being enabled
  // and scheduled.
  const rows = useMemo<RunSettingsWorkflow[]>(() => {
    const described = new Set(runSettings?.workflows.map((row) => row.workflow_id));
    return baseRows.map((row) => {
      if (described.has(row.workflow_id)) {
        return row;
      }
      const summary = summaries.get(row.workflow_id);
      const triggers = summary?.definition?.triggers;
      return {
        ...row,
        enabled: summary?.enabled ?? row.enabled,
        scheduled: triggers ? triggers.some(({ type }) => type === 'scheduled') : row.scheduled,
      };
    });
  }, [baseRows, runSettings, summaries]);
  // An attached automation the run settings leave out and the caller cannot read: whether it is
  // enabled or valid is not known, so it is not shown as healthy.
  const unknownStateIds = useMemo(() => {
    const described = new Set(runSettings?.workflows.map((row) => row.workflow_id));
    return new Set(
      baseRows
        .filter(
          (row) =>
            !described.has(row.workflow_id) && summaries.get(row.workflow_id)?.enabled === undefined
        )
        .map((row) => row.workflow_id)
    );
  }, [baseRows, runSettings, summaries]);
  const { canSuggest, isSuggesting, suggestAutomation } = useSuggestAutomation({
    aiIndex,
    isManaged,
    onSaved,
  });
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);
  const { euiTheme } = useEuiTheme();
  const { canExecuteWorkflow } = useWorkflowsCapabilities();

  const canCreateWorkflow = application.capabilities.workflowsManagement?.createWorkflow === true;

  const { pathname } = useLocation();
  const returnSearch = aiIndex ? `?${getWorkflowReturnSearch(pathname)}` : '';

  const handleCreate = async () => {
    setIsAddMenuOpen(false);
    const workflowId = await createAndAttach();
    if (workflowId) {
      application.navigateToApp(WORKFLOWS_APP_ID, {
        path: `/${encodeURIComponent(workflowId)}${returnSearch}`,
      });
    }
  };

  const handleSuggest = () => {
    setIsAddMenuOpen(false);
    suggestAutomation();
  };

  const canAddMore = automations.length < MAX_AI_INDEX_AUTOMATIONS;
  const hasAutomations = rows.length > 0;
  const showAddAutomation = !isManaged && headerAction === undefined;
  const createTooltip = !canCreateWorkflow
    ? i18n.translate('xpack.contextEngine.aiIndexDetail.automations.missingCreateWorkflowTooltip', {
        defaultMessage: 'You need the Workflows create privilege to create a workflow.',
      })
    : !canAddMore
      ? i18n.translate('xpack.contextEngine.aiIndexDetail.automations.maxAutomationsTooltip', {
          defaultMessage: 'You have reached the maximum number of automations.',
        })
      : undefined;

  const addAutomationLabel = i18n.translate(
    'xpack.contextEngine.aiIndexDetail.automations.addButton',
    {
      defaultMessage: 'Add automation',
    }
  );

  const menuItems = [
    ...(canSuggest
      ? [
          <EuiContextMenuItem
            key="suggest"
            icon="productAgent"
            onClick={handleSuggest}
            data-test-subj="contextSuggestAutomationButton"
            {...getEbtProps({
              element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageAutomationsPanel,
              action: CONTEXT_ENGINE_UI_EBT.action.automations.SUGGEST,
            })}
          >
            {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.suggestButton', {
              defaultMessage: 'Create with AI Agent',
            })}
          </EuiContextMenuItem>,
        ]
      : []),
    <EuiContextMenuItem
      key="create"
      icon="workflow"
      onClick={handleCreate}
      disabled={isCreating || !canAddMore || !canCreateWorkflow}
      toolTipContent={createTooltip}
      data-test-subj="contextCreateAutomationButton"
      {...getEbtProps({
        element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageAutomationsPanel,
        action: CONTEXT_ENGINE_UI_EBT.action.automations.CREATE,
      })}
    >
      {/* We can't use the `external` prop because the menu item is a button and not a link  */}
      <>
        {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.createButton', {
          defaultMessage: 'Create workflow',
        })}

        <EuiIcon
          type="external"
          size="m"
          color={euiTheme.colors.textDisabled}
          css={css`
            margin-left: ${euiTheme.size.xs};
          `}
          aria-hidden={true}
        />
      </>
    </EuiContextMenuItem>,
  ];

  const renderAddAutomationButton = ({ fill }: { fill: boolean }) => (
    <EuiPopover
      panelPaddingSize="none"
      anchorPosition="downCenter"
      isOpen={isAddMenuOpen}
      closePopover={() => setIsAddMenuOpen(false)}
      aria-label={addAutomationLabel}
      button={
        <EuiButton
          size="s"
          fill={fill}
          iconType="chevronSingleDown"
          iconSide="right"
          isLoading={isSuggesting}
          isDisabled={isBusy || isSuggesting || aiIndex === undefined}
          data-test-subj="contextAddAutomationButton"
          onClick={() => setIsAddMenuOpen((open) => !open)}
          {...getEbtProps({
            element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageAutomationsPanel,
            action: CONTEXT_ENGINE_UI_EBT.action.automations.ADD_MENU,
          })}
        >
          {addAutomationLabel}
        </EuiButton>
      }
    >
      <EuiContextMenuPanel items={menuItems} />
    </EuiPopover>
  );

  const panelDescription = i18n.translate(
    'xpack.contextEngine.aiIndexDetail.automations.description',
    {
      defaultMessage: 'Automations keep knowledge documents current as your sources change.',
    }
  );

  return (
    <EuiPanel hasBorder paddingSize="l" id={AUTOMATIONS_PANEL_ID}>
      <EuiFlexGroup alignItems="flexStart" gutterSize="m" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h2 id={AUTOMATIONS_HEADING_ID} tabIndex={-1}>
              {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.title', {
                defaultMessage: 'Automations',
              })}
            </h2>
          </EuiTitle>
          <AiIndexDetailPanelDescription>{panelDescription}</AiIndexDetailPanelDescription>
        </EuiFlexItem>
        {headerAction !== undefined && <EuiFlexItem grow={false}>{headerAction}</EuiFlexItem>}
        {showAddAutomation && !isLoading && hasAutomations && (
          <EuiFlexItem grow={false}>{renderAddAutomationButton({ fill: false })}</EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {missingReadPrivilege && (
        <>
          <KbnWarningCallout
            announceOnMount
            size="s"
            title={i18n.translate(
              'xpack.contextEngine.aiIndexDetail.automations.missingWorkflowPrivilege',
              {
                defaultMessage: 'You need the Workflows read privilege to see automation details.',
              }
            )}
            data-test-subj="contextAutomationsMissingPrivilegeCallout"
          />
          <EuiSpacer size="m" />
        </>
      )}
      {isLoading || isLoadingSummaries || isLoadingRunSettings ? (
        <>
          <EuiSpacer size="m" />
          <AiIndexDetailPanelEmptyStateSkeleton dataTestSubj="contextAiIndexAutomationsLoading" />
        </>
      ) : (
        <>
          {!hasAutomations ? (
            <>
              <EuiSpacer size="m" />
              <AiIndexDetailPanelEmptyState
                iconType="workflow"
                dataTestSubj="contextAiIndexAutomationsEmpty"
                message={
                  isManaged
                    ? i18n.translate(
                        'xpack.contextEngine.aiIndexDetail.automations.emptyBodyManaged',
                        { defaultMessage: 'No automations configured.' }
                      )
                    : i18n.translate('xpack.contextEngine.aiIndexDetail.automations.emptyBody', {
                        defaultMessage:
                          'No automations yet. Turn on dreaming or add an automation from a template.',
                      })
                }
                action={showAddAutomation ? renderAddAutomationButton({ fill: true }) : undefined}
              />
            </>
          ) : (
            <EuiTable
              tableLayout="auto"
              aria-label={i18n.translate(
                'xpack.contextEngine.aiIndexDetail.automations.tableAriaLabel',
                { defaultMessage: 'Automations of this AI index' }
              )}
              data-test-subj="contextAiIndexAutomationsTable"
            >
              <EuiTableHeader>
                <EuiTableHeaderCell>{columnLabels.automation}</EuiTableHeaderCell>
                <EuiTableHeaderCell width="110px">{columnLabels.owner}</EuiTableHeaderCell>
                <EuiTableHeaderCell>{columnLabels.runs}</EuiTableHeaderCell>
                <EuiTableHeaderCell width="130px">{columnLabels.status}</EuiTableHeaderCell>
                <EuiTableHeaderCell width="130px">{columnLabels.lastRun}</EuiTableHeaderCell>
                <EuiTableHeaderCell width="130px">{columnLabels.nextRun}</EuiTableHeaderCell>
                <EuiTableHeaderCell align="right">{columnLabels.actions}</EuiTableHeaderCell>
              </EuiTableHeader>
              <EuiTableBody>
                {rows.map((row) => (
                  <AutomationRow
                    key={row.workflow_id}
                    aiIndexId={aiIndex?.id}
                    row={row}
                    isStateUnknown={unknownStateIds.has(row.workflow_id)}
                    workflowSummary={summaries.get(row.workflow_id)}
                    editHref={application.getUrlForApp(WORKFLOWS_APP_ID, {
                      path: `/${encodeURIComponent(row.workflow_id)}${returnSearch}`,
                    })}
                    isReadOnly={isManaged}
                    isBusy={isBusy}
                    canRun={canExecuteWorkflow}
                    onDelete={() => deleteAutomation(row.workflow_id)}
                    onChangeSchedule={(interval) => setSchedule(row.workflow_id, interval)}
                  />
                ))}
              </EuiTableBody>
            </EuiTable>
          )}
        </>
      )}
    </EuiPanel>
  );
};

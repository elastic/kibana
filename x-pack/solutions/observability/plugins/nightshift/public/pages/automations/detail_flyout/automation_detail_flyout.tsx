/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEbtProps } from '@kbn/ebt-click';
import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiAvatar,
  EuiBadge,
  EuiBadgeGroup,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiConfirmModal,
  EuiContextMenu,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiPopover,
  EuiSpacer,
  EuiSwitch,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useHistory, useLocation } from 'react-router-dom';
import { cloneActionIcon, deleteActionIcon } from '../action_menu_icons';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_DETAILS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../common/ebt_constants';
import {
  AUTOMATION_RUN_INVESTIGATION_EXECUTION_PARAM,
  AUTOMATION_RUN_INVESTIGATION_STARTED_PARAM,
} from '../../../common/url_params';
import { NIGHTSHIFT_APP_ROUTE } from '../../../../common/constants';
import { useKibana } from '../../../hooks/use_kibana';
import { useAllRelayAppBindings } from '../../../data/relay_apps/use_relay_app_bindings';
import { useRuleCatalog } from '../../../data/rules/use_rule_catalog';
import { AutomationFormBody } from '../../../components/entities/automation/form/automation_form_body';
import {
  toAutomationFormValues,
  type AutomationFormValues,
} from '../../../components/entities/automation/form/automation_form_values';
import {
  canSaveAutomation,
  getInstructionsError,
  getSaveBlocker,
  isTriggerValid,
} from '../../../components/entities/automation/form/validation';
import { useInvestigationQuotas } from '../../../data/run_quotas/use_investigation_quotas';
import {
  RUN_AUTOMATION_LABEL,
  getRunAutomationDisabledReason,
  getManualRunQuotaDisabledReason,
} from '../utils/run_automation';
import { toAutomationUpdateBody } from '../../../components/entities/automation/form/to_automation_request';
import {
  SectionHeader,
  FormSection,
} from '../../../components/entities/automation/form/section_header';
import {
  useAutomationRunsInRange,
  useAutomationsRunCounts,
  useAutomationDetail,
  useAutomationRunActivity,
  useToggleAutomation,
  useUpdateAutomation,
  type Automation,
} from '../../../data/automations/use_automations';
import { isAutomationRateLimited, statusLabels } from '../utils/filter_automations';
import type { RunRange } from '../hooks/use_automation_usage';
import { useGlobalLimit } from '../../../data/run_quotas/use_global_limit';
import { AutomationUsageCell } from '../list/cells/usage_cell';
import { RunsSparkline } from '../list/cells/runs_sparkline';
import { AutomationWorkflowWarning, getWorkflowRepairDisabledReason } from '../workflow_recovery';
import { getUnconnectedSlackChannels } from '../../../components/entities/automation/unconnected_slack_channels';
import { InfoStrip } from './info_strip';
import { RunHistory, STATUSES, type Run } from './run_history';
import { RunDetail } from './run_detail';
import { UnconnectedSlackChannelsCallout } from './unconnected_slack_channels_callout';

const OPEN_IN_AUTOMATIONS = i18n.translate('xpack.nightshift.flyout.openInAutomations', {
  defaultMessage: 'Open in Automations',
});

const HOSTED_RUN_FLYOUT_TITLE = i18n.translate('xpack.nightshift.flyout.runFlyoutTitle', {
  defaultMessage: 'Run',
});

const HOSTED_READ_ONLY_REASON = i18n.translate('xpack.nightshift.flyout.automationReadOnlyReason', {
  defaultMessage: 'Manage this automation from the Automations page.',
});

const LINKED_RUN_LOOKBACK_MS = 48 * 60 * 60 * 1000;

const labels = {
  title: i18n.translate('xpack.nightshift.automations.detail.title', {
    defaultMessage: 'Automation',
  }),
  overview: i18n.translate('xpack.nightshift.automations.detail.overview', {
    defaultMessage: 'Overview',
  }),
  runHistory: i18n.translate('xpack.nightshift.automations.detail.runHistory', {
    defaultMessage: 'Run history',
  }),
  enabled: i18n.translate('xpack.nightshift.automations.enabledStatus', {
    defaultMessage: 'Enabled',
  }),
  back: i18n.translate('xpack.nightshift.automations.detail.back', { defaultMessage: 'Back' }),
  noDescription: i18n.translate('xpack.nightshift.automations.detail.noDescription', {
    defaultMessage: 'No description.',
  }),
  previous: i18n.translate('xpack.nightshift.automations.detail.previous', {
    defaultMessage: 'Previous automation (↑)',
  }),
  next: i18n.translate('xpack.nightshift.automations.detail.next', {
    defaultMessage: 'Next automation (↓)',
  }),
  close: i18n.translate('xpack.nightshift.automations.detail.close', {
    defaultMessage: 'Close flyout',
  }),
  edit: i18n.translate('xpack.nightshift.automations.detail.edit', { defaultMessage: 'Edit' }),
  clone: i18n.translate('xpack.nightshift.automations.cloneAction', { defaultMessage: 'Clone' }),
  delete: i18n.translate('xpack.nightshift.automations.deleteAction', { defaultMessage: 'Delete' }),
  save: i18n.translate('xpack.nightshift.automations.flyout.save', { defaultMessage: 'Save' }),
  cancel: i18n.translate('xpack.nightshift.automations.cancelButton', { defaultMessage: 'Cancel' }),
  actions: i18n.translate('xpack.nightshift.automations.detail.actions', {
    defaultMessage: 'Actions',
  }),
  discardTitle: i18n.translate('xpack.nightshift.automations.detail.discardTitle', {
    defaultMessage: 'Discard unsaved changes?',
  }),
  keepEditing: i18n.translate('xpack.nightshift.automations.flyout.keepEditing', {
    defaultMessage: 'Keep editing',
  }),
  discard: i18n.translate('xpack.nightshift.automations.flyout.discard', {
    defaultMessage: 'Discard',
  }),
  editAutomation: i18n.translate('xpack.nightshift.automations.detail.editAutomation', {
    defaultMessage: 'Edit automation',
  }),
  description: i18n.translate('xpack.nightshift.automations.detail.description', {
    defaultMessage: 'Description',
  }),
  automationTags: i18n.translate('xpack.nightshift.automations.detail.automationTags', {
    defaultMessage: 'Automation tags',
  }),
  author: i18n.translate('xpack.nightshift.automations.detail.author', {
    defaultMessage: 'Author',
  }),
  todayUsage: i18n.translate('xpack.nightshift.automations.detail.todayUsage', {
    defaultMessage: "Today's usage",
  }),
  runsTitle: i18n.translate('xpack.nightshift.automations.detail.runsTitle', {
    defaultMessage: 'Runs',
  }),
};

interface SharedDetailFlyoutProps {
  automations: Automation[];
  automation: Automation;
  canManage: boolean;
  /** Why editing is not possible, shown on the disabled controls instead of hiding them. */
  editDisabledReason?: string;
  usedToday: number;
  runRange: RunRange;
  rangeLabel: string;
  onClose: () => void;
  /** When omitted, Actions → Clone is hidden. */
  onClone?: (automation: Automation) => void;
  /**
   * Embedded (onboarding) hosts select another automation without routing. When set, prev/next
   * and keyboard shortcuts call this instead of `history.push`.
   */
  onSelectAutomation?: (automation: Automation) => void;
  /**
   * Keep Overview / Run history off `/automations/:id[/runs]` routes, so the flyout can sit on a
   * page that is not the Automations list. Tab state is owned by the host so prev/next keep it.
   */
  embedded?: boolean;
  embeddedRunsTab?: boolean;
  onEmbeddedRunsTabChange?: (isRunsTab: boolean) => void;
}

interface ManagedDetailFlyoutProps extends SharedDetailFlyoutProps {
  historyKey?: undefined;
  onRun: (automation: Automation) => void;
  isRunPending: boolean;
  onDelete: (automation: Automation) => void;
}

interface HostedDetailFlyoutProps extends SharedDetailFlyoutProps {
  /** Stacks a read-only flyout in the history group of another flyout, so its menu offers Back. */
  historyKey: symbol;
  canManage: false;
  onRun?: undefined;
  isRunPending?: undefined;
  onDelete?: undefined;
}

type AutomationDetailFlyoutProps = ManagedDetailFlyoutProps | HostedDetailFlyoutProps;

export const AutomationDetailFlyout = ({
  automations,
  automation,
  canManage,
  editDisabledReason,
  usedToday,
  runRange,
  rangeLabel,
  onClose,
  onRun,
  isRunPending,
  onClone,
  onDelete,
  onSelectAutomation,
  embedded = false,
  embeddedRunsTab = false,
  onEmbeddedRunsTabChange,
  historyKey,
}: AutomationDetailFlyoutProps) => {
  const titleId = useGeneratedHtmlId();
  const runTitleId = useGeneratedHtmlId();
  const { euiTheme } = useEuiTheme();
  const history = useHistory();
  const {
    application,
    http: { basePath },
  } = useKibana().services;
  const { isReached: isGlobalLimitReached } = useGlobalLimit();
  const { pathname, search } = useLocation();
  const searchParams = new URLSearchParams(search);
  const statusParam = searchParams.get('status');
  const initialRunFilter = STATUSES.find((status) => status === statusParam);
  const [isEditing, setIsEditing] = useState(false);
  const [isDiscardOpen, setIsDiscardOpen] = useState(false);
  const [blockedPath, setBlockedPath] = useState<string>();
  const [exit, setExit] = useState<{ path?: string }>();
  const [isNameInvalid, setIsNameInvalid] = useState(false);
  const [showValidationErrors, setShowValidationErrors] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string>();
  const [isActionsOpen, setIsActionsOpen] = useState(false);
  const activity = useAutomationRunActivity(automation, { enabled: isActionsOpen });
  const quotas = useInvestigationQuotas({ enabled: isActionsOpen, poll: isActionsOpen });
  const originalValues = useMemo(() => toAutomationFormValues(automation), [automation]);
  const [values, setValues] = useState<AutomationFormValues>(originalValues);
  const updateAutomation = useUpdateAutomation();
  const toggleAutomation = useToggleAutomation();
  const workflowCheck = useAutomationDetail(automation.id);
  const workflowRepairReason = getWorkflowRepairDisabledReason(workflowCheck);
  const runDisabledReason =
    workflowRepairReason ??
    getRunAutomationDisabledReason(automation, activity) ??
    getManualRunQuotaDisabledReason(quotas);
  const toggleDisabledReason = automation.isEnabled ? undefined : workflowRepairReason;
  const isRunsTab = embedded ? embeddedRunsTab : pathname.endsWith('/runs');
  const linkedInvestigationExecutionId =
    isRunsTab && !embedded
      ? (searchParams.get(AUTOMATION_RUN_INVESTIGATION_EXECUTION_PARAM) ?? undefined)
      : undefined;
  const linkedInvestigationStartedAt = Date.parse(
    searchParams.get(AUTOMATION_RUN_INVESTIGATION_STARTED_PARAM) ?? ''
  );
  // A linked run can be older than the time range selected on the Automations page.
  const selectedRunRange =
    linkedInvestigationExecutionId && linkedInvestigationStartedAt >= 0
      ? {
          startedAfter: new Date(
            Math.max(0, linkedInvestigationStartedAt - LINKED_RUN_LOOKBACK_MS)
          ).toISOString(),
          startedBefore: new Date(linkedInvestigationStartedAt).toISOString(),
        }
      : runRange;
  const isDirty = JSON.stringify(values) !== JSON.stringify(originalValues);
  const { data: catalog, isComplete } = useRuleCatalog();
  const completeCatalog = isComplete ? catalog : undefined;
  const blocker = getSaveBlocker(values, completeCatalog);
  const valid = canSaveAutomation(values, completeCatalog);
  const runsQuery = useAutomationRunsInRange(
    automation.id,
    selectedRunRange.startedAfter,
    selectedRunRange.startedBefore,
    isRunsTab ? (selectedRunId ?? linkedInvestigationExecutionId) : undefined
  );
  const runs = runsQuery.runs as Run[];
  const selectedRun = selectedRunId
    ? runs.find(({ id }) => id === selectedRunId)
    : linkedInvestigationExecutionId
      ? runs.find(
          ({ investigationExecutionId }) =>
            investigationExecutionId === linkedInvestigationExecutionId
        )
      : undefined;
  const runCounts = useAutomationsRunCounts(
    [automation.id],
    runRange.startedAfter,
    runRange.startedBefore
  )?.[automation.id];
  const startedRuns = runCounts && runCounts.succeeded + runCounts.running + runCounts.failed;
  const dailyLimit = automation.runtime.dailyDispatchLimit;
  const currentIndex = automations.findIndex(({ id: rowId }) => rowId === automation.id);
  const isInList = currentIndex !== -1;
  const previous = isInList ? automations[currentIndex - 1] : undefined;
  const next = isInList ? automations[currentIndex + 1] : undefined;
  const runCount = (status: Run['status']) => runCounts?.[status] ?? 0;
  const runsTooltip = !runCounts
    ? undefined
    : i18n.translate('xpack.nightshift.automations.detail.runsTooltip', {
        defaultMessage: '{counts} in {range}',
        values: {
          counts:
            [
              runCount('succeeded') > 0 &&
                i18n.translate('xpack.nightshift.automations.detail.successfulCount', {
                  defaultMessage: '{count} successful',
                  values: { count: runCount('succeeded') },
                }),
              runCount('running') > 0 &&
                i18n.translate('xpack.nightshift.automations.detail.runningCount', {
                  defaultMessage: '{count} running',
                  values: { count: runCount('running') },
                }),
              runCount('failed') > 0 &&
                i18n.translate('xpack.nightshift.automations.detail.failedCount', {
                  defaultMessage: '{count} failed',
                  values: { count: runCount('failed') },
                }),
            ]
              .filter(Boolean)
              .join(' · ') || '0',
          range: rangeLabel,
        },
      });

  const navigate = (path: string) => {
    if (embedded) {
      onEmbeddedRunsTabChange?.(path.endsWith('/runs'));
      return;
    }
    history.push(path);
  };
  const automationAppHref = basePath.prepend(
    `${NIGHTSHIFT_APP_ROUTE}/automations/${automation.id}`
  );
  const hasUnsavedChanges = isEditing && isDirty;
  const requestClose = () => {
    if (hasUnsavedChanges) {
      setBlockedPath(undefined);
      setIsDiscardOpen(true);
      return;
    }
    onClose();
  };
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    return history.block(({ pathname: path, search: query, hash }) => {
      setBlockedPath(`${path}${query}${hash}`);
      setIsDiscardOpen(true);
      return false;
    });
  }, [hasUnsavedChanges, history]);
  useEffect(() => {
    if (!exit || isEditing) return;
    setExit(undefined);
    if (!exit.path) {
      onClose();
      return;
    }
    if (exit.path.startsWith(NIGHTSHIFT_APP_ROUTE)) {
      history.push(exit.path.slice(NIGHTSHIFT_APP_ROUTE.length) || '/');
      return;
    }
    void application.navigateToUrl(basePath.prepend(exit.path));
  }, [exit, isEditing, history, onClose, application, basePath]);
  const selectAutomation = (selected: Automation) => {
    if (onSelectAutomation) {
      onSelectAutomation(selected);
      return;
    }
    navigate(`/automations/${selected.id}${isRunsTab ? '/runs' : ''}`);
  };
  useEffect(() => {
    if (isEditing || selectedRun || !isInList || historyKey) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        !(target instanceof HTMLElement) ||
        target.isContentEditable ||
        target.closest(
          'input, textarea, select, [role="dialog"]:not([data-test-subj="automationDetailFlyout"]), [role="menu"]'
        )
      ) {
        return;
      }
      if (event.key === 'ArrowUp' && previous) {
        event.preventDefault();
        selectAutomation(previous);
      }
      if (event.key === 'ArrowDown' && next) {
        event.preventDefault();
        selectAutomation(next);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // selectAutomation closes over stable callbacks for the current automation list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing, next, previous, selectedRun, isRunsTab, isInList, onSelectAutomation]);
  const startEditing = (changes: Partial<AutomationFormValues> = {}) => {
    if (workflowRepairReason) return;
    setValues({ ...originalValues, ...changes });
    setIsNameInvalid(false);
    setShowValidationErrors(false);
    setIsEditing(true);
    setIsActionsOpen(false);
  };
  const headerCss = css`
    padding: ${euiTheme.size.base} ${euiTheme.size.s} ${euiTheme.size.s} ${euiTheme.size.base};
  `;
  const bodyCss = css`
    padding: ${euiTheme.size.base};
  `;
  const save = () => {
    if (workflowRepairReason) return;
    if (!values.trigger || !isTriggerValid(values.trigger) || blocker) return;
    setShowValidationErrors(true);
    const isNameMissing = !values.name.trim();
    setIsNameInvalid(isNameMissing);
    if (isNameMissing || getInstructionsError(values.instructions, values.trigger)) return;
    updateAutomation.mutate(
      {
        id: automation.id,
        body: toAutomationUpdateBody({ ...values, trigger: values.trigger }, automation),
      },
      { onSuccess: () => setIsEditing(false) }
    );
  };

  const connectedChannels = useAllRelayAppBindings();
  const unconnectedSlackChannels = getUnconnectedSlackChannels(
    automation.trigger.rows,
    connectedChannels
  );

  const workflowWarning = (
    <AutomationWorkflowWarning
      automation={automation}
      check={workflowCheck}
      canManage={canManage}
      editDisabledReason={editDisabledReason}
    />
  );

  return (
    <EuiFlyout
      type="overlay"
      side="right"
      size={780}
      minWidth={420}
      maxWidth={960}
      paddingSize="none"
      hideCloseButton
      ownFocus={isEditing}
      session={historyKey ? 'start' : undefined}
      historyKey={historyKey}
      flyoutMenuProps={historyKey ? { title: automation.name } : undefined}
      aria-labelledby={titleId}
      onClose={requestClose}
      data-test-subj="automationDetailFlyout"
    >
      <div
        css={css`
          display: flex;
          flex-direction: column;
          height: 100%;
        `}
      >
        {!historyKey && (
          <div
            css={css`
              display: flex;
              align-items: center;
              gap: ${euiTheme.size.s};
              padding: 0 ${isEditing ? euiTheme.size.base : euiTheme.size.s};
              min-height: ${euiTheme.size.xxxl};
              border-bottom: ${euiTheme.border.thin};
            `}
          >
            {isRunsTab && selectedRun ? (
              <EuiButtonEmpty
                iconType="undo"
                size="xs"
                color="text"
                data-test-subj="automationRunDetailBack"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.BACK_TO_AUTOMATION_RUNS,
                  element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                })}
                onClick={() => {
                  setSelectedRunId(undefined);
                  navigate(`/automations/${automation.id}/runs`);
                }}
              >
                {labels.back}
              </EuiButtonEmpty>
            ) : isEditing ? (
              <EuiTitle size="xs">
                <h2 id={titleId}>{labels.editAutomation}</h2>
              </EuiTitle>
            ) : isInList ? (
              <>
                <EuiToolTip content={labels.previous} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType="chevronSingleUp"
                    size="xs"
                    color="text"
                    aria-label={labels.previous}
                    data-test-subj="automationPreviousButton"
                    isDisabled={!previous}
                    onClick={() => previous && selectAutomation(previous)}
                  />
                </EuiToolTip>
                <EuiToolTip content={labels.next} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType="chevronSingleDown"
                    size="xs"
                    color="text"
                    aria-label={labels.next}
                    data-test-subj="automationNextButton"
                    isDisabled={!next}
                    onClick={() => next && selectAutomation(next)}
                  />
                </EuiToolTip>
              </>
            ) : null}
            <EuiFlexItem />
            <EuiToolTip content={labels.close} disableScreenReaderOutput>
              <EuiButtonIcon
                data-test-subj="automationCloseButton"
                iconType="cross"
                size="xs"
                color="text"
                aria-label={labels.close}
                onClick={requestClose}
              />
            </EuiToolTip>
          </div>
        )}
        {isRunsTab && selectedRun && !historyKey ? (
          <RunDetail
            run={selectedRun}
            automationName={automation.name}
            titleId={titleId}
            headerCss={headerCss}
            bodyCss={bodyCss}
          />
        ) : (
          <>
            {!isEditing && (
              <>
                <header css={headerCss}>
                  <EuiTitle size="s">
                    <h2 id={titleId}>{automation.name}</h2>
                  </EuiTitle>
                  <EuiSpacer size="s" />
                  <EuiBadgeGroup gutterSize="xs">
                    <EuiBadge color="hollow">{labels.title}</EuiBadge>
                    <EuiBadge color={automation.isEnabled ? 'success' : 'hollow'}>
                      {automation.isEnabled ? labels.enabled : statusLabels.paused}
                    </EuiBadge>
                  </EuiBadgeGroup>
                </header>
                <div css={{ padding: `${euiTheme.size.s} ${euiTheme.size.base}` }}>
                  {workflowWarning}
                  <InfoStrip
                    items={[
                      {
                        title: labels.enabled,
                        value: (
                          <EuiToolTip
                            content={
                              historyKey
                                ? HOSTED_READ_ONLY_REASON
                                : (editDisabledReason ?? toggleDisabledReason)
                            }
                          >
                            <EuiSwitch
                              compressed
                              showLabel={false}
                              label={labels.enabled}
                              checked={automation.isEnabled}
                              {...getEbtProps({
                                action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_AUTOMATION,
                                element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                                detail: automation.isEnabled
                                  ? NIGHTSHIFT_EBT_DETAILS.PAUSE
                                  : NIGHTSHIFT_EBT_DETAILS.ENABLE,
                              })}
                              disabled={
                                !canManage ||
                                Boolean(toggleDisabledReason) ||
                                toggleAutomation.isLoading
                              }
                              onChange={(event) =>
                                toggleAutomation.mutate({
                                  id: automation.id,
                                  name: automation.name,
                                  isEnabled: event.target.checked,
                                })
                              }
                            />
                          </EuiToolTip>
                        ),
                      },
                      {
                        title: labels.author,
                        value: automation.author ? (
                          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                            <EuiFlexItem grow={false}>
                              <EuiAvatar size="s" name={automation.author} />
                            </EuiFlexItem>
                            <EuiFlexItem className="eui-textTruncate">
                              {automation.author}
                            </EuiFlexItem>
                          </EuiFlexGroup>
                        ) : (
                          '—'
                        ),
                      },
                      {
                        title: labels.runsTitle,
                        gap: 'xs',
                        tooltip: runsTooltip,
                        onClick: () => navigate(`/automations/${automation.id}/runs`),
                        ebt: {
                          action: NIGHTSHIFT_EBT_ACTIONS.VIEW_AUTOMATION_RUNS,
                          element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                        },
                        value: (
                          <div css={{ inlineSize: '100%' }}>
                            {startedRuns}
                            {startedRuns !== undefined && startedRuns > 0 && (
                              <RunsSparkline
                                runs={runs}
                                startedAfter={runRange.startedAfter}
                                startedBefore={runRange.startedBefore}
                              />
                            )}
                          </div>
                        ),
                      },
                      {
                        title: labels.todayUsage,
                        gap: 'xs',
                        value: (
                          <AutomationUsageCell
                            used={usedToday}
                            limit={dailyLimit}
                            isRateLimited={isAutomationRateLimited(automation, usedToday)}
                            isGlobalLimitReached={isGlobalLimitReached}
                            align="start"
                          />
                        ),
                      },
                    ]}
                  />
                </div>
                <div css={{ padding: `${euiTheme.size.s} ${euiTheme.size.base} 0` }}>
                  <EuiTabs>
                    {[labels.overview, labels.runHistory].map((label, index) => (
                      <EuiTab
                        key={label}
                        isSelected={Boolean(index) === isRunsTab}
                        {...getEbtProps({
                          action: index
                            ? NIGHTSHIFT_EBT_ACTIONS.VIEW_AUTOMATION_RUNS
                            : NIGHTSHIFT_EBT_ACTIONS.VIEW_AUTOMATION_OVERVIEW,
                          element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT_TABS,
                        })}
                        onClick={() => {
                          setSelectedRunId(undefined);
                          navigate(`/automations/${automation.id}${index ? '/runs' : ''}`);
                        }}
                      >
                        {label}
                      </EuiTab>
                    ))}
                  </EuiTabs>
                </div>
              </>
            )}
            <EuiFlyoutBody>
              <div css={bodyCss}>
                {isEditing && workflowWarning}
                {isEditing ? (
                  <AutomationFormBody
                    readOnly={Boolean(workflowRepairReason)}
                    usedToday={usedToday}
                    values={values}
                    tagSuggestions={automations.flatMap(({ tags }) => tags ?? [])}
                    isNameInvalid={isNameInvalid}
                    showValidationErrors={showValidationErrors}
                    savedLimit={dailyLimit}
                    onChange={(changes) => {
                      setValues((current) => ({ ...current, ...changes }));
                      if ('name' in changes) setIsNameInvalid(false);
                      if ('trigger' in changes && changes.trigger?.kind !== values.trigger?.kind) {
                        setShowValidationErrors(false);
                      }
                    }}
                  />
                ) : isRunsTab ? (
                  <RunHistory
                    key={initialRunFilter}
                    initialFilter={initialRunFilter}
                    runs={runs}
                    runCounts={runCounts}
                    isLoading={runsQuery.isLoading}
                    isError={runsQuery.isError}
                    onRetry={runsQuery.retry}
                    startedAfter={selectedRunRange.startedAfter}
                    startedBefore={selectedRunRange.startedBefore}
                    rangeLabel={rangeLabel}
                    automationName={automation.name}
                    onSelect={({ id }) => setSelectedRunId(id)}
                  />
                ) : (
                  <>
                    {unconnectedSlackChannels.length > 0 && (
                      <UnconnectedSlackChannelsCallout channels={unconnectedSlackChannels} />
                    )}
                    {automation.description?.trim() && (
                      <FormSection>
                        <SectionHeader title={labels.description} />
                        <EuiSpacer size="s" />
                        <EuiText size="s">{automation.description}</EuiText>
                      </FormSection>
                    )}
                    {Boolean(automation.tags?.length) && (
                      <FormSection>
                        <SectionHeader title={labels.automationTags} />
                        <EuiSpacer size="s" />
                        <EuiBadgeGroup gutterSize="xs">
                          {automation.tags?.map((tag) => (
                            <EuiBadge key={tag} color="hollow">
                              {tag}
                            </EuiBadge>
                          ))}
                        </EuiBadgeGroup>
                      </FormSection>
                    )}
                    <AutomationFormBody
                      usedToday={usedToday}
                      values={originalValues}
                      tagSuggestions={[]}
                      isNameInvalid={false}
                      readOnly
                      showIdentityFields={false}
                      onRaiseLimit={
                        canManage && !workflowRepairReason
                          ? (limit) => startEditing({ dailyDispatchLimit: String(limit) })
                          : undefined
                      }
                      onChange={() => {}}
                    />
                  </>
                )}
              </div>
            </EuiFlyoutBody>
            <EuiFlyoutFooter
              css={css`
                background: ${euiTheme.colors.backgroundBasePlain};
                border-top: ${euiTheme.border.thin};
              `}
            >
              <EuiFlexGroup
                justifyContent="flexEnd"
                gutterSize="s"
                responsive={false}
                wrap
                css={{ padding: euiTheme.size.m }}
              >
                {historyKey ? (
                  <EuiButton
                    size="s"
                    href={automationAppHref}
                    data-test-subj="automationOpenInAppButton"
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.OPEN_AUTOMATION,
                      element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                    })}
                    onClick={(event: React.MouseEvent) => {
                      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) {
                        return;
                      }
                      event.preventDefault();
                      void application.navigateToUrl(automationAppHref);
                    }}
                  >
                    {OPEN_IN_AUTOMATIONS}
                  </EuiButton>
                ) : isEditing ? (
                  <>
                    <EuiButtonEmpty
                      data-test-subj="automationCancelEditButton"
                      {...getEbtProps({
                        action: NIGHTSHIFT_EBT_ACTIONS.CANCEL_AUTOMATION_EDIT,
                        element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                      })}
                      size="s"
                      onClick={() => {
                        setValues(originalValues);
                        setIsNameInvalid(false);
                        setIsEditing(false);
                      }}
                    >
                      {labels.cancel}
                    </EuiButtonEmpty>
                    <EuiToolTip content={workflowRepairReason ?? blocker}>
                      <EuiButton
                        fill
                        data-test-subj="automationSaveButton"
                        {...getEbtProps({
                          action: NIGHTSHIFT_EBT_ACTIONS.SAVE_AUTOMATION,
                          element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                        })}
                        size="s"
                        disabled={
                          Boolean(workflowRepairReason) ||
                          !valid ||
                          !isDirty ||
                          updateAutomation.isLoading
                        }
                        onClick={save}
                      >
                        {labels.save}
                      </EuiButton>
                    </EuiToolTip>
                  </>
                ) : editDisabledReason ? (
                  <EuiToolTip content={editDisabledReason}>
                    <EuiButton
                      data-test-subj="automationEditButton"
                      size="s"
                      iconType="pencil"
                      isDisabled
                    >
                      {labels.edit}
                    </EuiButton>
                  </EuiToolTip>
                ) : (
                  canManage && (
                    <>
                      <EuiToolTip content={workflowRepairReason}>
                        <EuiButton
                          data-test-subj="automationEditButton"
                          {...getEbtProps({
                            action: NIGHTSHIFT_EBT_ACTIONS.EDIT_AUTOMATION,
                            element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                          })}
                          size="s"
                          iconType="pencil"
                          disabled={Boolean(workflowRepairReason)}
                          onClick={() => startEditing()}
                        >
                          {labels.edit}
                        </EuiButton>
                      </EuiToolTip>
                      <EuiPopover
                        aria-label={labels.actions}
                        isOpen={isActionsOpen}
                        closePopover={() => setIsActionsOpen(false)}
                        panelPaddingSize="none"
                        anchorPosition="upRight"
                        button={
                          <EuiButton
                            data-test-subj="automationActionsButton"
                            {...getEbtProps({
                              action: NIGHTSHIFT_EBT_ACTIONS.OPEN_AUTOMATION_ACTIONS_MENU,
                              element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                            })}
                            size="s"
                            fill
                            iconType="chevronSingleDown"
                            iconSide="right"
                            onClick={() => setIsActionsOpen((open) => !open)}
                          >
                            {labels.actions}
                          </EuiButton>
                        }
                      >
                        <EuiContextMenu
                          initialPanelId={0}
                          panels={[
                            {
                              id: 0,
                              width: 240,
                              items: [
                                {
                                  name: RUN_AUTOMATION_LABEL,
                                  icon: 'play',
                                  disabled: Boolean(runDisabledReason) || isRunPending,
                                  toolTipContent: runDisabledReason,
                                  'data-test-subj': 'automationRunButton',
                                  ...getEbtProps({
                                    action: NIGHTSHIFT_EBT_ACTIONS.RUN_AUTOMATION,
                                    element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                                  }),
                                  onClick: () => {
                                    setIsActionsOpen(false);
                                    onRun?.(automation);
                                  },
                                },
                                ...(onClone
                                  ? [
                                      {
                                        name: labels.clone,
                                        icon: cloneActionIcon,
                                        disabled: Boolean(workflowRepairReason),
                                        toolTipContent: workflowRepairReason,
                                        'data-test-subj': 'automationCloneButton',
                                        ...getEbtProps({
                                          action: NIGHTSHIFT_EBT_ACTIONS.CLONE_AUTOMATION,
                                          element:
                                            NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                                        }),
                                        onClick: () => {
                                          onClone(automation);
                                          setIsActionsOpen(false);
                                        },
                                      },
                                      { isSeparator: true as const, key: 'divider' },
                                    ]
                                  : []),
                                {
                                  name: labels.delete,
                                  icon: deleteActionIcon,
                                  color: 'danger',
                                  'data-test-subj': 'automationDeleteButton',
                                  ...getEbtProps({
                                    action: NIGHTSHIFT_EBT_ACTIONS.DELETE_AUTOMATION,
                                    element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                                  }),
                                  onClick: () => {
                                    onDelete?.(automation);
                                    setIsActionsOpen(false);
                                  },
                                },
                              ],
                            },
                          ]}
                        />
                      </EuiPopover>
                    </>
                  )
                )}
              </EuiFlexGroup>
            </EuiFlyoutFooter>
          </>
        )}
      </div>
      {isDiscardOpen && (
        <EuiConfirmModal
          title={labels.discardTitle}
          aria-label={labels.discardTitle}
          onCancel={() => setIsDiscardOpen(false)}
          onConfirm={() => {
            setIsDiscardOpen(false);
            setIsEditing(false);
            setValues(originalValues);
            setExit({ path: blockedPath });
          }}
          cancelButtonText={labels.keepEditing}
          confirmButtonText={labels.discard}
          cancelButtonProps={getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.KEEP_EDITING_AUTOMATION_DRAFT,
            element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
          })}
          confirmButtonProps={getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.DISCARD_AUTOMATION_DRAFT,
            element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
          })}
          buttonColor="danger"
        >
          {i18n.translate('xpack.nightshift.automations.detail.discardBody', {
            defaultMessage:
              'You have unsaved changes to {name}. If you leave now, your edits will be lost.',
            values: { name: automation.name },
          })}
        </EuiConfirmModal>
      )}
      {historyKey && isRunsTab && selectedRun && (
        <EuiFlyout
          type="overlay"
          side="right"
          size={780}
          minWidth={420}
          maxWidth={960}
          paddingSize="none"
          hideCloseButton
          session="start"
          historyKey={historyKey}
          flyoutMenuProps={{ title: HOSTED_RUN_FLYOUT_TITLE }}
          aria-labelledby={runTitleId}
          onClose={() => setSelectedRunId(undefined)}
          data-test-subj="automationRunFlyout"
        >
          <RunDetail
            run={selectedRun}
            automationName={automation.name}
            titleId={runTitleId}
            headerCss={headerCss}
            bodyCss={bodyCss}
          />
        </EuiFlyout>
      )}
    </EuiFlyout>
  );
};

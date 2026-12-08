/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  EuiAccordion,
  EuiButtonEmpty,
  EuiFlyoutBody,
  EuiSkeletonText,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { PreferenceFormattedDate } from '../../../../common/components/formatted_date';
import { useHasGraphVisualizationLicense } from '../../../../common/hooks/use_has_graph_visualization_license';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { useAiAgentSessionDetail } from '../hooks/use_ai_agent_sessions';
import { usePolicyFindings } from '../hooks/use_policies';
import { useChatGptRun } from '../hooks/use_chatgpt_run';
import type { AgentIdentity } from '../types';
import type { ActivityStep, AgentSessions, RunAlertRecord } from '../activity/types';
import type { SessionRecord } from '../sessions/session_records';
import { rankSessionAlerts } from '../activity/notable_session';
import { FindingEvidence } from '../policies/finding_flyout';
import { alertsByProcess } from './session_alerts';
import {
  buildActionItems,
  countOnAction,
  describeToolReport,
  type ActionItem,
  getActionSeverity,
} from './action_model';
import { ActionPanel } from './action_panel';
import { DetectionSeverityBadge } from '../components/detection_badge';
import * as act from './action_translations';
import { ConversationAlert } from './conversation_alert';
import { ConversationFinding } from './conversation_finding';
import { ConversationTimeline } from './conversation_timeline';
import { SessionMap } from './session_map';
import * as t from './conversation_translations';

export const ACTIONS_EXPLORER_TEST_ID = 'aiActionsExplorer';

const SEVERITY = ['critical', 'high', 'medium', 'low'];
const severityRank = (severity?: string) => {
  const rank = SEVERITY.indexOf(severity?.toLowerCase() ?? '');
  return rank === -1 ? SEVERITY.length : rank;
};

const actionForAlert = (
  items: readonly ActionItem[],
  alert: RunAlertRecord
): ActionItem | undefined => {
  const matches = items.filter(({ alerts }) =>
    alerts.some(
      ({ id, index }) => id === alert.id && (!alert.index || !index || index === alert.index)
    )
  );
  return matches.length === 1 ? matches[0] : undefined;
};

const seekScrollContainer = (trigger: HTMLElement): HTMLElement | undefined => {
  let parent = trigger.parentElement;
  while (parent) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
    parent = parent.parentElement;
  }
};

const ActionRow = ({
  item,
  isOpen,
  selected,
  canOpenMap,
  agentName,
  onToggle,
  openEvidence,
  onToggleEvidence,
  onLocate,
  onOpenFinding,
  onRegister,
}: {
  item: ActionItem;
  agentName?: string;
  isOpen: boolean;
  selected: boolean;
  canOpenMap: boolean;
  onToggle: (isOpen: boolean) => void;
  openEvidence: ReadonlySet<string>;
  onToggleEvidence: (key: string, isOpen: boolean) => void;
  onLocate: (trigger: HTMLElement, view: 'timeline' | 'map', key: string) => void;
  onOpenFinding: (trigger: HTMLElement, finding: PolicyFinding) => void;
  onRegister: (key: string, id: string) => () => void;
}) => {
  const id = useGeneratedHtmlId({ prefix: 'aiConversationAction' });
  const { euiTheme } = useEuiTheme();
  const count = countOnAction(item);
  const buttonId = `${id}-trigger`;
  useLayoutEffect(() => onRegister(item.key, buttonId), [item.key, buttonId, onRegister]);
  return (
    <EuiAccordion
      id={id}
      forceState={isOpen ? 'open' : 'closed'}
      onToggle={onToggle}
      buttonProps={{ id: buttonId, 'aria-current': selected || undefined }}
      css={{
        padding: `${euiTheme.size.s} ${euiTheme.size.xs}`,
        borderTop: `1px solid ${euiTheme.colors.borderBaseSubdued}`,
        background: selected ? euiTheme.colors.backgroundBaseHighlighted : undefined,
      }}
      data-test-subj={`aiActionStep-${item.key}`}
      buttonContent={
        <span css={{ display: 'block', minWidth: 0, overflowWrap: 'anywhere' }}>
          <EuiText size="xs" component="span" color="subdued">
            <PreferenceFormattedDate value={new Date(item.time)} dateFormat="HH:mm:ss" />
          </EuiText>{' '}
          {/* The title is plain text, not a link. The whole command is on hover. */}
          <strong title={item.argumentsText ?? item.title}>{item.title}</strong>
          {item.kind === 'tool_call' && (
            <EuiText size="xs" component="span" color="subdued" css={{ marginInlineStart: 8 }}>
              {describeToolReport(item.report)}
            </EuiText>
          )}
        </span>
      }
      extraAction={
        count > 0 ? (
          <span
            css={{ display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}
            data-test-subj="aiActionCount"
          >
            <DetectionSeverityBadge severity={getActionSeverity(item)} />
            <EuiText size="xs" component="span" color="subdued">
              {act.ACTION_COUNT(
                item.alerts.length,
                item.policyFindings.filter(({ stillMatches }) => stillMatches).length
              )}
            </EuiText>
          </span>
        ) : undefined
      }
    >
      {isOpen && (
        <>
          <EuiSpacer size="s" />
          <ActionPanel
            item={item}
            canOpenMap={canOpenMap}
            agentName={agentName}
            openEvidence={openEvidence}
            onToggleEvidence={onToggleEvidence}
            onLocate={onLocate}
            onOpenFinding={onOpenFinding}
          />
        </>
      )}
    </EuiAccordion>
  );
};

const NO_ROWS: ReadonlySet<string> = new Set();

type Tab = 'overview' | 'timeline' | 'map';
type View =
  | { kind: 'overview' }
  | { kind: 'timeline' | 'map'; locateAction?: boolean }
  | { kind: 'finding'; finding: PolicyFinding };

export const ActionsExplorer = ({
  agent,
  sessions,
  record,
  partial,
  scopeId,
  requestedActionKey,
  initialAlertId,
  initialAlert,
  initialFinding,
  overviewIntro,
  renderHeader,
}: {
  agent: AgentIdentity;
  sessions: AgentSessions;
  record: SessionRecord;
  partial: boolean;
  scopeId: string;
  requestedActionKey?: string;
  initialAlertId?: string;
  initialAlert?: RunAlertRecord;
  initialFinding?: PolicyFinding;
  overviewIntro?: React.ReactNode;
  renderHeader: (tabs: React.ReactNode) => React.ReactNode;
}) => {
  const [session] = sessions.sessions;
  const detail = useAiAgentSessionDetail({ agent, sessions, session });
  const findings = usePolicyFindings();
  // A ChatGPT Enterprise run has no process and no vendor steps here: its connector calls are its actions.
  const chatGpt = useChatGptRun(record.vendorSessionId, record.agentName === 'chatgpt_enterprise');
  const canOpenMap = useHasGraphVisualizationLicense();
  const moreAlertsId = useGeneratedHtmlId({ prefix: 'aiConversationMoreAlerts' });
  const tabsId = useGeneratedHtmlId({ prefix: 'aiConversationTabs' });
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [disclosures, setDisclosures] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [pickedActionKey, setPickedActionKey] = useState<string>();
  // The evidence rows that are open belong to one action. Opening a row of another action closes them.
  const [evidenceOpen, setEvidenceOpen] = useState<{
    actionKey?: string;
    keys: ReadonlySet<string>;
  }>({ keys: new Set() });
  const [view, setView] = useState<View>({ kind: 'overview' });
  const body = useRef<HTMLDivElement>(null);
  const findingHeading = useRef<HTMLHeadingElement>(null);
  const mapPanel = useRef<HTMLDivElement>(null);
  const actionButtons = useRef(new Map<string, string>());
  const returnTo = useRef<{ trigger?: HTMLElement; scrollTop: number }>();

  const alertId = initialAlert?.id ?? initialAlertId;
  const findingKey = initialFinding?.actionKey ?? requestedActionKey;
  const originAlert = useMemo(() => {
    const recorded = alertId
      ? sessions.alerts.find(
          ({ id, index }) =>
            id === alertId && (!initialAlert?.index || index === initialAlert.index)
        )
      : undefined;
    return initialAlert
      ? {
          ...initialAlert,
          index: initialAlert.index ?? recorded?.index,
          ruleName: initialAlert.ruleName ?? recorded?.ruleName,
          ruleUuid: initialAlert.ruleUuid ?? recorded?.ruleUuid,
          processEntityId: initialAlert.processEntityId ?? recorded?.processEntityId,
          severity: initialAlert.severity ?? recorded?.severity,
        }
      : recorded;
  }, [alertId, initialAlert, sessions.alerts]);
  const originFinding =
    initialFinding ??
    (findingKey
      ? findings.data?.findings.find(({ actionKey }) => actionKey === findingKey)
      : undefined);
  const steps = useMemo(() => {
    const run = detail.data?.run;
    const activity = [
      ...(run?.sections.flatMap((section) => section.steps) ?? []),
      ...(detail.data?.unplacedSteps ?? []),
    ];
    const root = run?.root;
    if (
      root?.documentId &&
      !activity.some((step) => step.kind === 'process' && step.process.entityId === root.entityId)
    ) {
      const launch: ActivityStep = {
        kind: 'process',
        timestamp: root.timestamp,
        process: root,
        isAgentProcess: true,
        isSetup: false,
      };
      activity.unshift(launch);
    }
    return activity.sort((left, right) => left.timestamp.localeCompare(right.timestamp));
  }, [detail.data]);

  const rankedAlerts = useMemo(() => {
    const visible = rankSessionAlerts(
      [...session.alertIds, ...(detail.data?.run?.alertIds ?? [])],
      sessions.alerts
    ).alerts;
    return [
      ...new Map(
        [...visible, ...(originAlert ? [originAlert] : [])].map((alert) => [
          `${alert.index ?? ''}:${alert.id}`,
          alert,
        ])
      ).values(),
    ].sort((left, right) => severityRank(left.severity) - severityRank(right.severity));
  }, [session.alertIds, detail.data?.run?.alertIds, sessions.alerts, originAlert]);
  const alertSteps = useMemo(() => alertsByProcess(rankedAlerts), [rankedAlerts]);
  const items = useMemo(() => {
    const currentFindings = findings.data?.findings ?? [];
    const matchingFindings = originFinding
      ? [
          ...currentFindings.filter(
            ({ policyId, actionKey }) =>
              policyId !== originFinding.policyId || actionKey !== originFinding.actionKey
          ),
          originFinding,
        ]
      : currentFindings;
    return [
      ...buildActionItems({
        steps,
        hostId: record.hostId,
        conversationId: record.vendorSessionId,
        findings: matchingFindings,
        alertsByProcess: alertSteps,
      }),
      // A run's connector calls take the findings of their action, keyed by the run and the call.
      ...(chatGpt.data?.actions ?? []).map((action) => ({
        ...action,
        policyFindings: matchingFindings.filter(({ actionKey }) => actionKey === action.key),
      })),
    ];
  }, [
    steps,
    record.hostId,
    record.vendorSessionId,
    alertSteps,
    findings.data,
    originFinding,
    chatGpt.data,
  ]);

  const leadAlert = alertId ? originAlert : rankedAlerts[0];
  const observedFinding =
    !alertId && !findingKey && !leadAlert
      ? items
          .flatMap((action) =>
            action.policyFindings
              .filter(({ stillMatches }) => stillMatches)
              .map((finding) => ({ action, finding }))
          )
          .sort(
            (left, right) =>
              severityRank(getPolicy(left.finding.policyId)?.severity) -
              severityRank(getPolicy(right.finding.policyId)?.severity)
          )[0]
      : undefined;
  const leadFinding = originFinding ?? observedFinding?.finding;
  const otherAlerts = rankedAlerts.filter((alert) => alert !== leadAlert);
  const requestedAction = findingKey
    ? items.find(({ key }) => key === findingKey)
    : originAlert
    ? actionForAlert(items, originAlert)
    : undefined;
  const selectedActionKey = pickedActionKey ?? requestedAction?.key;
  const partialDetail =
    detail.data?.otelFailed === true || detail.data?.truncated === true || findings.isError;

  const registerAction = useCallback((key: string, id: string) => {
    actionButtons.current.set(key, id);
    return () => {
      actionButtons.current.delete(key);
    };
  }, []);
  const selectAction = (key: string) => {
    setPickedActionKey(key);
    setDisclosures((current) => new Map(current).set(key, true));
    setEvidenceOpen((current) => (current.actionKey === key ? current : { keys: new Set() }));
  };
  const locateAction = (key: string) => {
    selectAction(key);
    const id = actionButtons.current.get(key);
    if (id) document.getElementById(id)?.focus();
  };
  const openView = (nextView: View, trigger?: HTMLElement) => {
    if (view.kind === nextView.kind) return;
    if (view.kind === 'overview' && body.current) {
      const scroll = seekScrollContainer(body.current);
      returnTo.current = { trigger, scrollTop: scroll?.scrollTop ?? 0 };
    }
    setView(nextView);
  };
  const locateInView = (trigger: HTMLElement, kind: 'timeline' | 'map', key: string) => {
    selectAction(key);
    openView({ kind, locateAction: true }, trigger);
  };
  const openFinding = (trigger: HTMLElement, finding: PolicyFinding) =>
    openView({ kind: 'finding', finding }, trigger);

  useLayoutEffect(() => {
    const scroll = body.current ? seekScrollContainer(body.current) : undefined;
    if (view.kind === 'overview') {
      if (scroll) scroll.scrollTop = returnTo.current?.scrollTop ?? 0;
      returnTo.current?.trigger?.focus({ preventScroll: true });
      returnTo.current = undefined;
    } else {
      if (scroll) scroll.scrollTop = 0;
      if (view.kind === 'finding') findingHeading.current?.focus({ preventScroll: true });
      if (view.kind === 'map' && view.locateAction)
        mapPanel.current?.focus({ preventScroll: true });
    }
  }, [view]);

  const activeTab = view.kind === 'finding' ? 'overview' : view.kind;
  const tabs: Array<{ id: Tab; label: string; testId: string }> = [
    { id: 'overview', label: t.OVERVIEW, testId: 'aiSessionOverview' },
    { id: 'timeline', label: t.TIMELINE, testId: 'aiSessionTimeline' },
    ...(canOpenMap ? [{ id: 'map' as const, label: t.MAP, testId: 'aiSessionMapTab' }] : []),
  ];

  const renderAlert = (alert: RunAlertRecord) => (
    <ConversationAlert
      key={`${alert.index ?? ''}:${alert.id}`}
      alert={alert}
      action={actionForAlert(items, alert)}
      onLocateAction={locateAction}
      showAssociation={!detail.isLoading}
    />
  );

  return (
    <>
      {renderHeader(
        <>
          <EuiSpacer size="s" />
          <EuiTabs aria-label={t.VIEWS} size="s">
            {tabs.map(({ id, label, testId }) => (
              <EuiTab
                key={id}
                id={`${tabsId}-${id}`}
                aria-controls={`${tabsId}-panel`}
                isSelected={activeTab === id}
                onClick={() => openView({ kind: id })}
                data-test-subj={testId}
              >
                {label}
              </EuiTab>
            ))}
          </EuiTabs>
        </>
      )}
      <EuiFlyoutBody>
        <div
          ref={body}
          id={`${tabsId}-panel`}
          role="tabpanel"
          aria-labelledby={`${tabsId}-${activeTab}`}
          tabIndex={0}
        >
          <div hidden={view.kind !== 'overview'} data-test-subj={ACTIONS_EXPLORER_TEST_ID}>
            {overviewIntro}
            {partialDetail && !partial && (
              <>
                <KbnWarningCallout announceOnMount size="s" title={t.PARTIAL} />
                <EuiSpacer size="m" />
              </>
            )}
            {chatGpt.data?.failure && (
              <>
                <KbnDangerCallout
                  announceOnMount
                  size="s"
                  title={t.RUN_FAILED}
                  data-test-subj="aiSessionRunFailed"
                >
                  {chatGpt.data.failure.message}
                </KbnDangerCallout>
                <EuiSpacer size="m" />
              </>
            )}
            {(findingKey || leadFinding) && (
              <>
                <EuiTitle size="xs">
                  <h3>{t.POLICY_FINDING}</h3>
                </EuiTitle>
                <EuiSpacer size="s" />
                {leadFinding ? (
                  <ConversationFinding
                    finding={leadFinding}
                    action={requestedAction ?? observedFinding?.action}
                    onOpenFinding={openFinding}
                    onLocateAction={detail.isLoading ? undefined : locateAction}
                  />
                ) : findings.isLoading ? (
                  <EuiSkeletonText lines={2} />
                ) : (
                  <EuiText size="s">{t.FINDING_UNAVAILABLE}</EuiText>
                )}
                <EuiSpacer size="m" />
              </>
            )}
            {(leadAlert || alertId || otherAlerts.length > 0) && (
              <section aria-labelledby={`${moreAlertsId}-title`}>
                <EuiTitle size="xs">
                  <h3 id={`${moreAlertsId}-title`}>{t.SESSION_ALERTS}</h3>
                </EuiTitle>
                <EuiSpacer size="s" />
                {leadAlert
                  ? renderAlert(leadAlert)
                  : alertId && <EuiText size="s">{t.ALERT_RECORD_UNAVAILABLE}</EuiText>}
                {otherAlerts.length > 0 && (
                  <>
                    <div id={moreAlertsId} hidden={!showAllAlerts}>
                      {showAllAlerts &&
                        otherAlerts.map((alert) => (
                          <React.Fragment key={`${alert.index ?? ''}:${alert.id}`}>
                            <EuiSpacer size="s" />
                            {renderAlert(alert)}
                          </React.Fragment>
                        ))}
                    </div>
                    <EuiSpacer size="xs" />
                    <EuiButtonEmpty
                      size="s"
                      flush="left"
                      aria-expanded={showAllAlerts}
                      aria-controls={moreAlertsId}
                      onClick={() => setShowAllAlerts((shown) => !shown)}
                    >
                      {showAllAlerts ? t.HIDE_ALERTS : t.SHOW_MORE_ALERTS(otherAlerts.length)}
                    </EuiButtonEmpty>
                  </>
                )}
                <EuiSpacer size="m" />
              </section>
            )}
            <EuiTitle size="xs">
              <h3>{t.ACTIVITY}</h3>
            </EuiTitle>
            <EuiSpacer size="s" />
            {detail.isLoading ? (
              <EuiSkeletonText lines={4} />
            ) : detail.isError ? (
              <KbnDangerCallout announceOnMount size="s" title={t.ACTIONS_UNAVAILABLE} />
            ) : items.length > 0 ? (
              items.map((item) => (
                <ActionRow
                  key={item.key}
                  item={item}
                  isOpen={disclosures.get(item.key) ?? item.key === requestedAction?.key}
                  selected={item.key === selectedActionKey}
                  canOpenMap={canOpenMap}
                  agentName={record.agentName}
                  onToggle={(isOpen) =>
                    setDisclosures((current) => new Map(current).set(item.key, isOpen))
                  }
                  openEvidence={evidenceOpen.actionKey === item.key ? evidenceOpen.keys : NO_ROWS}
                  onToggleEvidence={(rowKey, isOpen) =>
                    setEvidenceOpen((current) => {
                      const keys = new Set(current.actionKey === item.key ? current.keys : []);
                      if (isOpen) keys.add(rowKey);
                      else keys.delete(rowKey);
                      return { actionKey: item.key, keys };
                    })
                  }
                  onLocate={locateInView}
                  onOpenFinding={openFinding}
                  onRegister={registerAction}
                />
              ))
            ) : (
              <EuiText size="s" color="subdued">
                {partial || partialDetail ? t.ACTIONS_UNAVAILABLE : t.NO_ACTIONS}
              </EuiText>
            )}
          </div>
          {view.kind === 'timeline' &&
            (detail.isLoading ? (
              <EuiSkeletonText lines={4} />
            ) : detail.isError ? (
              <KbnDangerCallout announceOnMount size="s" title={t.ACTIONS_UNAVAILABLE} />
            ) : (
              <ConversationTimeline
                steps={steps}
                hostId={record.hostId}
                conversationId={record.vendorSessionId}
                selectedActionKey={selectedActionKey}
                locateAction={view.locateAction}
                alertSteps={alertSteps}
              />
            ))}
          {view.kind === 'map' && (
            <div ref={mapPanel} tabIndex={-1} aria-label={t.MAP}>
              <SessionMap
                session={record}
                actions={items}
                selectedActionKey={selectedActionKey}
                onSelectAction={selectAction}
                partial={partial || partialDetail || detail.isError}
                scopeId={scopeId}
              />
            </div>
          )}
          {view.kind === 'finding' && (
            <>
              <EuiButtonEmpty
                iconType="chevronSingleLeft"
                size="s"
                flush="left"
                onClick={() => openView({ kind: 'overview' })}
              >
                {t.BACK}
              </EuiButtonEmpty>
              <EuiSpacer size="s" />
              <EuiTitle size="s">
                <h3 tabIndex={-1} ref={findingHeading}>
                  {t.POLICY_FINDING}
                </h3>
              </EuiTitle>
              <EuiSpacer size="s" />
              <ConversationFinding finding={view.finding} />
              <EuiSpacer size="m" />
              <FindingEvidence finding={view.finding} />
            </>
          )}
        </div>
      </EuiFlyoutBody>
    </>
  );
};

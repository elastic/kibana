/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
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
import { useHasGraphVisualizationLicense } from '../../../../common/hooks/use_has_graph_visualization_license';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { useAiAgentSessionDetail } from '../hooks/use_ai_agent_sessions';
import { usePolicyFindings } from '../hooks/use_policies';
import { useChatGptRun } from '../hooks/use_chatgpt_run';
import { useRulePromptPhrases, type RulePhrases } from '../hooks/use_rule_phrases';
import { PROMPT_FIELDS } from '../activity/rule_phrases';
import type { AgentIdentity } from '../types';
import type { ActivityStep, AgentSessions, RunAlertRecord } from '../activity/types';
import type { SessionRecord } from '../sessions/session_records';
import { rankSessionAlerts } from '../activity/notable_session';
import { FindingEvidence } from '../policies/finding_flyout';
import { alertsByProcess } from './session_alerts';
import { buildActionItems } from './action_model';
import { ConversationAlert } from './conversation_alert';
import { ConversationFinding } from './conversation_finding';
import { ConversationStepRow } from './conversation_step_row';
import { ProcessLinesView } from './conversation_processes';
import { buildConversation, summarise } from './conversation_steps';
import { SessionMap } from './session_map';
import * as t from './conversation_translations';

export const ACTIONS_EXPLORER_TEST_ID = 'aiActionsExplorer';

const SEVERITY = ['critical', 'high', 'medium', 'low'];
const severityRank = (severity?: string) => {
  const rank = SEVERITY.indexOf(severity?.toLowerCase() ?? '');
  return rank === -1 ? SEVERITY.length : rank;
};

const alertKey = ({ id, index }: RunAlertRecord) => `${index ?? ''}:${id}`;
const MOCK_PROMPT_FIELDS = ['claude_code.events.prompt_text', ...PROMPT_FIELDS];
const NO_ROWS: ReadonlySet<string> = new Set();
const NO_RULES: readonly RulePhrases[] = [];

const seekScrollContainer = (trigger: HTMLElement): HTMLElement | undefined => {
  let parent = trigger.parentElement;
  while (parent) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
    parent = parent.parentElement;
  }
};

type Tab = 'conversation' | 'map';
type View = { kind: Tab } | { kind: 'finding'; finding: PolicyFinding };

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
  intro,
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
  /** What goes above the list: a note that the read was partial. */
  intro?: React.ReactNode;
  renderHeader: (tabs: React.ReactNode) => React.ReactNode;
}) => {
  const { euiTheme } = useEuiTheme();
  const [session] = sessions.sessions;
  const detail = useAiAgentSessionDetail({ agent, sessions, session });
  const findings = usePolicyFindings();
  // A ChatGPT Enterprise run has no process and no vendor steps here: its connector calls are its steps.
  const chatGpt = useChatGptRun(record.vendorSessionId, record.agentName === 'chatgpt_enterprise');
  const canOpenMap = useHasGraphVisualizationLicense();
  const tabsId = useGeneratedHtmlId({ prefix: 'aiConversationTabs' });
  const processesId = useGeneratedHtmlId({ prefix: 'aiConversationProcesses' });
  const [disclosures, setDisclosures] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [pickedKey, setPickedKey] = useState<string>();
  const [showProcesses, setShowProcesses] = useState(false);
  // The evidence rows that are open belong to one step. Opening a row of another step closes them.
  const [evidenceOpen, setEvidenceOpen] = useState<{
    stepKey?: string;
    keys: ReadonlySet<string>;
  }>({ keys: new Set() });
  const [view, setView] = useState<View>({ kind: 'conversation' });
  const body = useRef<HTMLDivElement>(null);
  const findingHeading = useRef<HTMLHeadingElement>(null);
  const mapPanel = useRef<HTMLDivElement>(null);
  const stepButtons = useRef(new Map<string, string>());
  const returnTo = useRef<{ trigger?: HTMLElement; scrollTop: number }>();
  const pickedOnMap = useRef(false);
  const processesButtonId = `${processesId}-toggle`;
  const holdPlace = useRef<{ id: string; top: number }>();
  // Room added below the list so the held step can stay where it is when too little follows it to scroll by.
  const [room, setRoom] = useState(0);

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
          eventName: initialAlert.eventName ?? recorded?.eventName,
          promptId: initialAlert.promptId ?? recorded?.promptId,
          toolCallId: initialAlert.toolCallId ?? recorded?.toolCallId,
          sourceIds: initialAlert.sourceIds ?? recorded?.sourceIds,
          eventTime: initialAlert.eventTime ?? recorded?.eventTime,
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
        [...visible, ...(originAlert ? [originAlert] : [])].map((alert) => [alertKey(alert), alert])
      ).values(),
    ].sort((left, right) => severityRank(left.severity) - severityRank(right.severity));
  }, [session.alertIds, detail.data?.run?.alertIds, sessions.alerts, originAlert]);
  const alertSteps = useMemo(() => alertsByProcess(rankedAlerts), [rankedAlerts]);
  const matchingFindings = useMemo(() => {
    const currentFindings = findings.data?.findings ?? [];
    return originFinding
      ? [
          ...currentFindings.filter(
            ({ policyId, actionKey }) =>
              policyId !== originFinding.policyId || actionKey !== originFinding.actionKey
          ),
          originFinding,
        ]
      : currentFindings;
  }, [findings.data, originFinding]);
  // The actions the session map draws: tool calls, and the commands Defend saw.
  const items = useMemo(
    () => [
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
    ],
    [steps, record.hostId, record.vendorSessionId, alertSteps, matchingFindings, chatGpt.data]
  );
  const conversation = useMemo(
    () =>
      buildConversation({
        steps,
        items,
        alerts: rankedAlerts,
        findings: matchingFindings,
        hostId: record.hostId,
        conversationId: record.vendorSessionId,
        agentName: record.agentName,
        session,
        firstPrompt: record.firstPrompt,
      }),
    [steps, items, rankedAlerts, matchingFindings, record, session]
  );
  const summary = useMemo(() => summarise(conversation.steps), [conversation.steps]);

  // The step a lead, an alert or a finding asked for. A conversation opened from anywhere else has every step closed.
  const requestedStep = useMemo(() => {
    if (findingKey) return conversation.steps.find(({ key }) => key === findingKey);
    if (originAlert) {
      return conversation.steps.find(({ alerts }) =>
        alerts.some((alert) => alertKey(alert) === alertKey(originAlert))
      );
    }
    return undefined;
  }, [conversation.steps, findingKey, originAlert]);
  const selectedKey = pickedKey ?? requestedStep?.key;
  // A finding the opening asked for that no step holds still shows, at the end, where it can be opened.
  const unplacedFinding =
    originFinding && !conversation.steps.some(({ findings: held }) => held.includes(originFinding))
      ? originFinding
      : undefined;
  const partialDetail =
    detail.data?.otelFailed === true || detail.data?.truncated === true || findings.isError;

  const promptAlertRules = useMemo(
    () => [
      ...new Set(
        conversation.steps
          .filter(({ kind }) => kind === 'prompt')
          .flatMap(({ alerts }) => alerts.map(({ ruleUuid }) => ruleUuid))
          .filter((id): id is string => !!id)
      ),
    ],
    [conversation.steps]
  );
  const { data: promptRules = NO_RULES } = useRulePromptPhrases(
    promptAlertRules,
    MOCK_PROMPT_FIELDS
  );

  const registerStep = useCallback((key: string, id: string) => {
    stepButtons.current.set(key, id);
    return () => {
      stepButtons.current.delete(key);
    };
  }, []);
  const selectStep = (key: string) => {
    setPickedKey(key);
    setDisclosures((current) => new Map(current).set(key, true));
    setEvidenceOpen((current) => (current.stepKey === key ? current : { keys: new Set() }));
  };
  const openView = (nextView: View, trigger?: HTMLElement) => {
    if (view.kind === nextView.kind) return;
    if (view.kind === 'conversation' && body.current) {
      const scroll = seekScrollContainer(body.current);
      returnTo.current = { trigger, scrollTop: scroll?.scrollTop ?? 0 };
    }
    setView(nextView);
  };
  const locateOnMap = (trigger: HTMLElement, _view: 'map', key: string) => {
    selectStep(key);
    openView({ kind: 'map' }, trigger);
  };
  // Showing the processes adds lines above an open step. The step stays where it is on screen, and where no step is open the
  // button does.
  const toggleProcesses = () => {
    const openStep = conversation.steps.find(
      ({ key }) => disclosures.get(key) ?? key === requestedStep?.key
    );
    const id = (openStep && stepButtons.current.get(openStep.key)) ?? processesButtonId;
    const element = document.getElementById(id);
    if (element) holdPlace.current = { id, top: element.getBoundingClientRect().top };
    setRoom(0);
    setShowProcesses((shown) => !shown);
  };
  const openFinding = (trigger: HTMLElement, finding: PolicyFinding) =>
    openView({ kind: 'finding', finding }, trigger);
  const selectOnMap = (key: string) => {
    pickedOnMap.current = key !== selectedKey;
    selectStep(key);
  };

  useLayoutEffect(() => {
    const held = holdPlace.current;
    const element = held && document.getElementById(held.id);
    const scroll = body.current ? seekScrollContainer(body.current) : undefined;
    if (!held || !element || !scroll) return;
    scroll.scrollTop += element.getBoundingClientRect().top - held.top;
    const missing = element.getBoundingClientRect().top - held.top;
    if (missing > 1) setRoom((current) => current + Math.ceil(missing));
    else holdPlace.current = undefined;
  }, [showProcesses, room]);

  useLayoutEffect(() => {
    const scroll = body.current ? seekScrollContainer(body.current) : undefined;
    if (view.kind === 'conversation') {
      const picked =
        pickedOnMap.current && selectedKey ? stepButtons.current.get(selectedKey) : undefined;
      pickedOnMap.current = false;
      if (picked) {
        // A step picked on the map is where the list goes back to.
        const button = document.getElementById(picked);
        button?.scrollIntoView?.({ block: 'nearest' });
        button?.focus({ preventScroll: true });
        returnTo.current = undefined;
        return;
      }
      if (scroll) scroll.scrollTop = returnTo.current?.scrollTop ?? 0;
      returnTo.current?.trigger?.focus({ preventScroll: true });
      returnTo.current = undefined;
    } else {
      if (scroll) scroll.scrollTop = 0;
      if (view.kind === 'finding') findingHeading.current?.focus({ preventScroll: true });
    }
    // The view is the only thing that moves the list back into sight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const activeTab: Tab = view.kind === 'finding' ? 'conversation' : view.kind;
  const tabs: Array<{ id: Tab; label: string; testId: string }> = [
    { id: 'conversation', label: t.CONVERSATION, testId: 'aiSessionConversation' },
    ...(canOpenMap ? [{ id: 'map' as const, label: t.MAP, testId: 'aiSessionMapTab' }] : []),
  ];

  const what =
    summary.alerts > 0 && summary.findings > 0
      ? t.STEP_AND(t.STEP_ALERTS(summary.alerts), t.STEP_FINDINGS(summary.findings))
      : summary.alerts > 0
        ? t.STEP_ALERTS(summary.alerts)
        : summary.findings > 0
          ? t.STEP_FINDINGS(summary.findings)
          : undefined;
  // With one step, "on 1 of them" says nothing.
  const detections = what && summary.steps > 1 ? t.STEP_DETECTED(what, summary.onSteps) : what;

  const rows: React.ReactNode[] = [];
  const lines = showProcesses ? [...conversation.processes] : [];
  const flushLines = (before?: string) => {
    while (lines.length > 0 && (before === undefined || lines[0].time <= before)) {
      const next = lines.shift();
      if (next) {
        rows.push(
          <div
            key={next.key}
            css={{
              borderBlockStart: euiTheme.border.thin,
              padding: `${euiTheme.size.xs} ${euiTheme.size.xs} ${euiTheme.size.xs} 5.5rem`,
            }}
          >
            <ProcessLinesView lines={next} />
          </div>
        );
      }
    }
  };
  conversation.steps.forEach((step, index) => {
    if (index > 0) flushLines(step.time);
    rows.push(
      <ConversationStepRow
        key={step.key}
        step={step}
        agentName={record.agentName}
        isOpen={disclosures.get(step.key) ?? step.key === requestedStep?.key}
        selected={step.key === selectedKey}
        scrollIntoView={step.key === requestedStep?.key}
        canOpenMap={canOpenMap}
        promptRules={
          step.kind === 'prompt'
            ? promptRules.filter(({ ruleName }) => step.alerts.some((a) => a.ruleName === ruleName))
            : NO_RULES
        }
        openEvidence={evidenceOpen.stepKey === step.key ? evidenceOpen.keys : NO_ROWS}
        onToggle={(isOpen) => setDisclosures((current) => new Map(current).set(step.key, isOpen))}
        onToggleEvidence={(rowKey, isOpen) =>
          setEvidenceOpen((current) => {
            const keys = new Set(current.stepKey === step.key ? current.keys : []);
            if (isOpen) keys.add(rowKey);
            else keys.delete(rowKey);
            return { stepKey: step.key, keys };
          })
        }
        onLocate={locateOnMap}
        onOpenFinding={openFinding}
        onRegister={registerStep}
      />
    );
  });
  flushLines();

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
          <div
            hidden={view.kind !== 'conversation'}
            data-test-subj={ACTIONS_EXPLORER_TEST_ID}
            css={{ containerType: 'inline-size' }}
          >
            {intro}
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
            {detail.isLoading ? (
              <EuiSkeletonText lines={4} />
            ) : detail.isError ? (
              <KbnDangerCallout announceOnMount size="s" title={t.ACTIONS_UNAVAILABLE} />
            ) : conversation.steps.length > 0 || conversation.notOnStep.length > 0 ? (
              <>
                <div
                  css={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: euiTheme.size.m,
                    flexWrap: 'wrap',
                    marginBlockEnd: euiTheme.size.s,
                  }}
                >
                  <EuiText size="s" color="subdued" data-test-subj="aiConversationSummary">
                    <strong css={{ color: euiTheme.colors.textParagraph }}>
                      {t.STEP_COUNT(summary.steps)}
                    </strong>
                    {detections && (
                      <>
                        {' '}
                        {'· '}
                        {detections}
                      </>
                    )}
                  </EuiText>
                  {conversation.processCount > 0 && (
                    <EuiButtonEmpty
                      size="s"
                      color="text"
                      css={{
                        border: euiTheme.border.thin,
                        borderRadius: euiTheme.border.radius.medium,
                        background: showProcesses
                          ? euiTheme.colors.backgroundBaseSubdued
                          : euiTheme.colors.backgroundBasePlain,
                      }}
                      aria-pressed={showProcesses}
                      aria-controls={processesId}
                      id={processesButtonId}
                      onClick={toggleProcesses}
                      data-test-subj="aiConversationShowProcesses"
                    >
                      {showProcesses
                        ? t.HIDE_PROCESSES
                        : t.SHOW_PROCESSES(conversation.processCount)}
                    </EuiButtonEmpty>
                  )}
                </div>
                <div
                  id={processesId}
                  css={{ borderBlockEnd: euiTheme.border.thin }}
                  data-test-subj="aiConversationSteps"
                >
                  {rows}
                </div>
                {room > 0 && <div style={{ height: room }} aria-hidden={true} />}
                {(conversation.notOnStep.length > 0 || unplacedFinding) && (
                  <section data-test-subj="aiConversationNotOnStep">
                    <EuiSpacer size="m" />
                    <EuiTitle size="xs">
                      <h3>{t.NOT_ON_A_STEP}</h3>
                    </EuiTitle>
                    <EuiText size="xs" color="subdued">
                      {t.NOT_ON_A_STEP_WHY}
                    </EuiText>
                    <EuiSpacer size="s" />
                    {unplacedFinding && (
                      <>
                        <ConversationFinding
                          finding={unplacedFinding}
                          onOpenFinding={openFinding}
                        />
                        <EuiSpacer size="s" />
                      </>
                    )}
                    {conversation.notOnStep.map((alert) => (
                      <React.Fragment key={alertKey(alert)}>
                        <ConversationAlert alert={alert} />
                        <EuiSpacer size="s" />
                      </React.Fragment>
                    ))}
                  </section>
                )}
              </>
            ) : (
              <EuiText size="s" color="subdued">
                {partial || partialDetail ? t.ACTIONS_UNAVAILABLE : t.NO_ACTIONS}
              </EuiText>
            )}
          </div>
          {view.kind === 'map' && (
            <div ref={mapPanel} tabIndex={-1} aria-label={t.MAP}>
              <SessionMap
                session={record}
                actions={items}
                selectedActionKey={selectedKey}
                onSelectAction={selectOnMap}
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
                onClick={() => openView({ kind: 'conversation' })}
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

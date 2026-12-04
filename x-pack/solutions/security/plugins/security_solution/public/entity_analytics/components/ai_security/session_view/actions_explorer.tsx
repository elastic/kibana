/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { useAiAgentSessionDetail } from '../hooks/use_ai_agent_sessions';
import { usePolicyFindings } from '../hooks/use_policies';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { AgentIdentity } from '../types';
import type { AgentSessions } from '../activity/types';
import type { SessionRecord } from '../sessions/session_records';
import { rankSessionAlerts } from '../activity/notable_session';
import { getAgentDisplayName } from '../utils';
import { alertsByProcess } from './session_alerts';
import { buildActionItems, countOnAction } from './action_model';
import { ActionPanel } from './action_panel';
import { FindingEvidence } from '../policies/finding_flyout';
import * as t from './action_translations';

export const ACTIONS_EXPLORER_TEST_ID = 'aiActionsExplorer';

/**
 * What is selected in the flyout, shared by the map and the actions. The map selects a tool and the explorer
 * answers with the first action that used it. Selecting an action marks its tool on the map.
 */
export interface SessionSelection {
  readonly actionKey?: string;
  readonly tool?: string;
  /** The tool was picked on the map and no action has answered yet. */
  readonly fromMap?: boolean;
}

/** A finding names an action this session's sources don't hold, so the finding is shown with its own evidence. */
const MissingAction = ({ actionKey, finding }: { actionKey: string; finding?: PolicyFinding }) => (
  <div data-test-subj="aiActionMissing">
    <EuiText size="s">
      <strong>{t.ACTION_MISSING}</strong>
    </EuiText>
    <EuiText size="xs" color="subdued">
      {t.ACTION_MISSING_WHY(actionKey)}
    </EuiText>
    <EuiSpacer size="s" />
    {finding ? <FindingEvidence finding={finding} /> : null}
  </div>
);

/**
 * A session's actions as navigation on the left and the selected action on the right, in the
 * flyout's width. Opening a session from a finding or an alert selects the action it is on. Only
 * what its sources supplied is here: a session no process source saw has no process to open.
 */
export const ActionsExplorer = ({
  agent,
  sessions,
  record,
  selection,
  onSelect,
  requestedActionKey,
  initialAlertId,
  onCountFindings,
}: {
  agent: AgentIdentity;
  sessions: AgentSessions;
  record: SessionRecord;
  selection: SessionSelection;
  onSelect: (selection: SessionSelection) => void;
  /** The action a finding named. When no action has this key, the finding is shown with its evidence. */
  requestedActionKey?: string;
  initialAlertId?: string;
  /** Told how many policy findings still match on this session's actions, for the flyout's header. */
  onCountFindings?: (count: number) => void;
}) => {
  const [session] = sessions.sessions;
  const detail = useAiAgentSessionDetail({ agent, sessions, session });
  const findings = usePolicyFindings();
  const selected = selection.actionKey;
  const items = useMemo(() => {
    if (!detail.data) return [];
    const steps = [
      ...(detail.data.run?.sections.flatMap((section) => section.steps) ?? []),
      ...detail.data.unplacedSteps,
    ];
    // The tool's own launch is the run's root, which no section holds. It becomes an action only when a finding is keyed to it.
    const { root } = detail.data.run ?? {};
    if (
      root &&
      !steps.some((step) => step.kind === 'process' && step.process.entityId === root.entityId)
    ) {
      steps.unshift({
        kind: 'process',
        timestamp: root.timestamp,
        process: root,
        isAgentProcess: true,
        isSetup: false,
      });
    }
    const alerts = rankSessionAlerts(
      [...new Set([...session.alertIds, ...(detail.data.run?.alertIds ?? [])])],
      sessions.alerts
    ).alerts;
    return buildActionItems({
      steps,
      hostId: record.hostId,
      conversationId: record.vendorSessionId,
      findings: findings.data?.findings ?? [],
      alertsByProcess: alertsByProcess(alerts),
    });
  }, [detail.data, session, sessions.alerts, record.hostId, record.vendorSessionId, findings.data]);

  // The header counts the findings the action list holds, so the two agree.
  const matching = items.reduce(
    (total, item) => total + item.policyFindings.filter(({ stillMatches }) => stillMatches).length,
    0
  );
  useEffect(() => {
    if (!detail.isLoading) onCountFindings?.(matching);
  }, [matching, detail.isLoading, onCountFindings]);

  // The map picked a tool: select the first action that used it.
  useEffect(() => {
    if (!selection.fromMap || !selection.tool) return;
    const first = items.find(({ toolName }) => toolName === selection.tool);
    if (first) onSelect({ actionKey: first.key, tool: first.toolName });
    else onSelect({ tool: selection.tool });
  }, [items, selection.fromMap, selection.tool, onSelect]);

  // Open on the action an alert named, else the one a finding named. A key no action has selects nothing: the
  // finding is shown instead, and some other action is not put in its place. With no request, the first flagged one.
  useEffect(() => {
    if (selection.fromMap || items.length === 0) return;
    const current = selected ? items.find(({ key }) => key === selected) : undefined;
    if (current) {
      if (current.toolName !== selection.tool) {
        onSelect({ actionKey: current.key, tool: current.toolName });
      }
      return;
    }
    if (selected || requestedActionKey) return;
    const named = initialAlertId
      ? items.find(({ alerts }) => alerts.some(({ id }) => id === initialAlertId))
      : undefined;
    const first = named ?? items.find((item) => countOnAction(item) > 0) ?? items[0];
    if (first) onSelect({ actionKey: first.key, tool: first.toolName });
  }, [
    items,
    selected,
    selection.tool,
    selection.fromMap,
    requestedActionKey,
    initialAlertId,
    onSelect,
  ]);

  if (detail.isLoading) return <EuiSkeletonText lines={4} />;
  const current = items.find(({ key }) => key === selected);
  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj={ACTIONS_EXPLORER_TEST_ID}>
      <EuiTitle size="xxs">
        <h4>{t.STEPS}</h4>
      </EuiTitle>
      {items.length === 0 ? (
        <EuiText size="s" color="subdued">
          {t.NO_ACTIONS(getAgentDisplayName(record.agentName))}
        </EuiText>
      ) : (
        <EuiFlexGroup gutterSize="m" alignItems="flexStart" responsive={false}>
          <EuiFlexItem grow={false} style={{ width: 280, maxHeight: 520, overflowY: 'auto' }}>
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelect({ actionKey: item.key, tool: item.toolName })}
                data-test-subj={`aiActionStep-${item.key}`}
                aria-current={item.key === selected}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: 8,
                  border: 'none',
                  borderLeft: `3px solid ${item.key === selected ? '#0B64DD' : 'transparent'}`,
                  background: item.key === selected ? 'rgba(11,100,221,0.08)' : 'transparent',
                  cursor: 'pointer',
                  font: 'inherit',
                  color: 'inherit',
                }}
              >
                <EuiText size="xs">
                  <strong>{item.title}</strong>
                </EuiText>
                <EuiText size="xs" color="subdued">
                  {new Date(item.time).toLocaleTimeString()}
                </EuiText>
                {countOnAction(item) > 0 && (
                  <EuiBadge color="warning">{countOnAction(item)}</EuiBadge>
                )}
              </button>
            ))}
          </EuiFlexItem>
          <EuiFlexItem>
            {current ? (
              <ActionPanel item={current} session={record} />
            ) : !selected && requestedActionKey && !selection.fromMap ? (
              <MissingAction
                actionKey={requestedActionKey}
                finding={findings.data?.findings.find(
                  ({ actionKey }) => actionKey === requestedActionKey
                )}
              />
            ) : (
              <EuiText size="s" color="subdued">
                {t.SELECT_ACTION}
              </EuiText>
            )}
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
    </EuiPanel>
  );
};

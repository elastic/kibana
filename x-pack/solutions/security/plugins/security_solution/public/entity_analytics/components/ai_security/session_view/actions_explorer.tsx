/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSkeletonText,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { useAiAgentSessionDetail } from '../hooks/use_ai_agent_sessions';
import { usePolicyFindings } from '../hooks/use_policies';
import type { AgentIdentity } from '../types';
import type { AgentSessions } from '../activity/types';
import type { SessionRecord } from '../sessions/session_records';
import { rankSessionAlerts } from '../activity/notable_session';
import { getAgentDisplayName } from '../utils';
import { alertsByProcess } from './session_alerts';
import { buildActionItems } from './action_model';
import { ActionPanel } from './action_panel';
import * as t from './action_translations';

export const ACTIONS_EXPLORER_TEST_ID = 'aiActionsExplorer';

/**
 * A session's actions as navigation on the left and the selected action on the right, in the
 * flyout's width. Opening a session from a finding or an alert selects the action it is on. Only
 * what its sources supplied is here: a session no process source saw has no process to open.
 */
export const ActionsExplorer = ({
  agent,
  sessions,
  record,
  initialActionKey,
  initialAlertId,
}: {
  agent: AgentIdentity;
  sessions: AgentSessions;
  record: SessionRecord;
  initialActionKey?: string;
  initialAlertId?: string;
}) => {
  const [session] = sessions.sessions;
  const detail = useAiAgentSessionDetail({ agent, sessions, session });
  const findings = usePolicyFindings();
  const [selected, setSelected] = useState<string | undefined>(initialActionKey);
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

  // Open on the action a finding or an alert named, else on the first one that has something on it.
  useEffect(() => {
    if (selected && items.some(({ key }) => key === selected)) return;
    const named = initialAlertId
      ? items.find(({ alerts }) => alerts.some(({ id }) => id === initialAlertId))
      : undefined;
    const first =
      named ??
      items.find((item) => item.policyFindings.length + item.alerts.length > 0) ??
      items[0];
    if (first) setSelected(first.key);
  }, [items, selected, initialAlertId]);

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
                onClick={() => setSelected(item.key)}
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
                {item.policyFindings.length + item.alerts.length > 0 && (
                  <EuiBadge color="warning">
                    {item.policyFindings.length + item.alerts.length}
                  </EuiBadge>
                )}
              </button>
            ))}
          </EuiFlexItem>
          <EuiFlexItem>
            {current ? (
              <ActionPanel item={current} session={record} />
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

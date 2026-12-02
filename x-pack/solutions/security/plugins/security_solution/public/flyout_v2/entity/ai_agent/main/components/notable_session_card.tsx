/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiButton,
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { PreferenceFormattedDate } from '../../../../../common/components/formatted_date';
import {
  useAiAgentSessionCommands,
  useAiAgentSessions,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';
import {
  pickNotableSession,
  type NotableReason,
} from '../../../../../entity_analytics/components/ai_security/activity/notable_session';
import type {
  AgentIdentity,
  AgentRow,
} from '../../../../../entity_analytics/components/ai_security/types';
import { formatSessionStart, getLaunchLabel, LAUNCH_MODE_LABELS } from './session_labels';
import { AI_AGENT_TEST_IDS } from '../test_ids';

const Reason = ({ reason }: { reason: NotableReason }) => {
  switch (reason.kind) {
    case 'openAlerts':
      return reason.top?.ruleName ? (
        <FormattedMessage
          id="xpack.securitySolution.flyout.entityDetails.aiAgent.notableSession.openAlertsTopRule"
          defaultMessage="Rule that fired: {rule}{severity}. {count, plural, one {# open alert} other {# open alerts}} in this session."
          values={{
            count: reason.count,
            rule: <strong>{reason.top.ruleName}</strong>,
            severity: reason.top.severity ? ` (${reason.top.severity.toLowerCase()})` : '',
          }}
        />
      ) : (
        <FormattedMessage
          id="xpack.securitySolution.flyout.entityDetails.aiAgent.notableSession.openAlerts"
          defaultMessage="{count, plural, one {# open alert} other {# open alerts}}"
          values={{ count: reason.count }}
        />
      );
    case 'firstPermissionPromptsOff':
      return (
        <FormattedMessage
          id="xpack.securitySolution.flyout.entityDetails.aiAgent.notableSession.firstPromptsOff"
          defaultMessage="Permission prompts off, for the first time in {count} sessions"
          values={{ count: reason.earlierSessions + 1 }}
        />
      );
    case 'newLaunchMode':
      return (
        <FormattedMessage
          id="xpack.securitySolution.flyout.entityDetails.aiAgent.notableSession.newLaunchMode"
          defaultMessage="Launched a new way for this agent: {mode}"
          values={{ mode: LAUNCH_MODE_LABELS[reason.launchMode].toLowerCase() }}
        />
      );
    case 'newCommands':
      return (
        <>
          <FormattedMessage
            id="xpack.securitySolution.flyout.entityDetails.aiAgent.notableSession.newCommands"
            defaultMessage="New for this agent:"
          />{' '}
          {reason.names.map((name, index) => (
            <React.Fragment key={name}>
              {index > 0 && ' '}
              <EuiCode transparentBackground>{name}</EuiCode>
            </React.Fragment>
          ))}
        </>
      );
  }
};

export interface NotableSessionCardProps {
  readonly agent: AgentRow | AgentIdentity;
  readonly onOpenSession: (sessionId: string) => void;
}

/**
 * The latest session with open alerts, at the top of the overview, led by the rule that fired. With
 * no open alert it is the latest session that breaks the agent's own pattern. Nothing shows when no
 * session qualifies.
 */
export const NotableSessionCard = ({ agent, onOpenSession }: NotableSessionCardProps) => {
  const { data } = useAiAgentSessions(agent);
  const { data: commands } = useAiAgentSessionCommands(agent, data);
  const notable = useMemo(
    () => (data ? pickNotableSession(data, commands) : undefined),
    [data, commands]
  );
  if (!data || !notable) return null;
  const { session, reasons } = notable;
  const hasAlerts = reasons.some(({ kind }) => kind === 'openAlerts');

  return (
    <>
      <EuiPanel
        hasBorder
        paddingSize="m"
        color={hasAlerts ? 'danger' : 'warning'}
        data-test-subj={AI_AGENT_TEST_IDS.notableSession}
      >
        <EuiFlexGroup gutterSize="m" alignItems="flexStart" responsive={false}>
          <EuiFlexItem>
            <EuiTitle size="xxs">
              <h3>
                {hasAlerts ? (
                  <FormattedMessage
                    id="xpack.securitySolution.flyout.entityDetails.aiAgent.notableSession.titleAlerts"
                    defaultMessage="Latest session with open alerts"
                  />
                ) : (
                  <FormattedMessage
                    id="xpack.securitySolution.flyout.entityDetails.aiAgent.notableSession.titleUnusual"
                    defaultMessage="Latest unusual session"
                  />
                )}
              </h3>
            </EuiTitle>
            <EuiText size="s">
              <EuiToolTip content={<PreferenceFormattedDate value={new Date(session.start)} />}>
                <strong tabIndex={0}>{formatSessionStart(session.start, data.now)}</strong>
              </EuiToolTip>
              {session.launchMode !== 'unknown' && <> · {getLaunchLabel(session)}</>}
            </EuiText>
            <EuiSpacer size="xs" />
            <EuiText size="s">
              <ul>
                {reasons.map((reason) => (
                  <li key={reason.kind} data-test-subj={AI_AGENT_TEST_IDS.notableSessionReason}>
                    <Reason reason={reason} />
                  </li>
                ))}
              </ul>
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              color={hasAlerts ? 'danger' : 'warning'}
              onClick={() => onOpenSession(session.id)}
              data-test-subj={AI_AGENT_TEST_IDS.notableSessionOpen}
            >
              <FormattedMessage
                id="xpack.securitySolution.flyout.entityDetails.aiAgent.notableSession.open"
                defaultMessage="Open session"
              />
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
      <EuiSpacer size="m" />
    </>
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiLink,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import {
  MockBadge,
  PolicyFindingBadge,
} from '../../../../entity_analytics/components/ai_security/components/agent_status_badges';
import { getRecordedAccount } from '../../../../entity_analytics/components/ai_security/components/ai_agents_table';
import { DetectionSeverityBadge } from '../../../../entity_analytics/components/ai_security/components/detection_badge';
import { AgentSources } from '../../../../entity_analytics/components/ai_security/components/seen_by_cell';
import { AI_SECURITY_SCOPE_ID } from '../../../../entity_analytics/components/ai_security/constants';
import { useAssetSessions } from '../../../../entity_analytics/components/ai_security/hooks/use_asset_sessions';
import { getSessionKindTitle } from '../../../../entity_analytics/components/ai_security/session_view/session_kind_labels';
import {
  severityRank,
  type ReviewAlert,
} from '../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import { COLUMN_PERSON_RISK } from '../../../../entity_analytics/components/ai_security/translations';
import type { AgentGroupRow } from '../../../../entity_analytics/components/ai_security/types';
import { getAgentDisplayName } from '../../../../entity_analytics/components/ai_security/utils';
import { RiskScoreCell } from '../../../../entity_analytics/components/home/entities_table/risk_score_cell';
import { useFlyoutApi } from '../../../use_flyout_api';
import { getSessionEvidence } from './asset_evidence';
import * as i18n from './translations';

export interface AiAssetFlyoutProps {
  row: AgentGroupRow;
  alerts: readonly ReviewAlert[];
  findings: readonly PolicyFinding[];
  onViewActivity: () => void;
}

const NO_SESSIONS: readonly SessionRecord[] = [];

export const AiAssetFlyout = ({
  row,
  alerts,
  findings,
  onViewActivity,
}: AiAssetFlyoutProps): React.JSX.Element => {
  const { openAiAgentSessionFlyout, openUserFlyout } = useFlyoutApi();
  const { data, isLoading, isError } = useAssetSessions(row);
  const { euiTheme } = useEuiTheme();
  const records = data?.records ?? NO_SESSIONS;
  const sessions = useMemo(
    () => [...records].sort((a, b) => b.start.localeCompare(a.start)),
    [records]
  );
  const evidenceBySession = useMemo(
    () => getSessionEvidence(row.key, sessions, alerts, findings),
    [row.key, sessions, alerts, findings]
  );
  const attention = sessions
    .flatMap((session) => {
      const evidence = evidenceBySession.get(session);
      return [
        ...(evidence?.alerts ?? [])
          .filter((alert) => alert.workflowStatus !== 'closed')
          .map((alert) => ({
            key: `alert:${alert.id}`,
            label: alert.ruleName ?? i18n.UNKNOWN_RULE,
            severity: alert.severity,
            type: 'alert' as const,
            session,
            alertId: alert.id,
            actionKey: undefined,
          })),
        ...(evidence?.findings ?? [])
          .filter((finding) => finding.stillMatches)
          .map((finding) => {
            const policy = getPolicy(finding.policyId);
            return {
              key: `finding:${finding.policyId}:${finding.actionKey}`,
              label: policy?.name ?? finding.policyId,
              severity: policy?.severity,
              type: 'finding' as const,
              session,
              actionKey: finding.actionKey,
              alertId: undefined,
            };
          }),
      ];
    })
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
  const openSession = (session: SessionRecord, focus?: { actionKey?: string; alertId?: string }) =>
    openAiAgentSessionFlyout({
      sessionId: session.id,
      entityName: getAgentDisplayName(session.agentName),
      scopeId: AI_SECURITY_SCOPE_ID,
      ...focus,
    });
  const { person, personRisk } = row;
  const recordedAccount = getRecordedAccount(row);
  const listStyles = {
    display: 'grid',
    gap: euiTheme.size.m,
    listStyle: 'none',
    margin: 0,
  };

  return (
    <>
      <EuiFlyoutHeader hasBorder data-test-subj="aiAssetFlyout">
        <EuiFlexGroup gutterSize="s" responsive={false} wrap alignItems="center">
          <EuiFlexItem grow={false}>
            <EuiTitle size="s">
              <h2>{getAgentDisplayName(row.toolName)}</h2>
            </EuiTitle>
          </EuiFlexItem>
          {row.mockOnly && (
            <EuiFlexItem grow={false}>
              <MockBadge />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        {recordedAccount && <EuiText size="s">{recordedAccount}</EuiText>}
        <EuiSpacer size="s" />
        <AgentSources dataSources={row.sources} />
        {person && (
          <>
            <EuiSpacer size="s" />
            <EuiFlexGroup gutterSize="s" responsive={false} wrap alignItems="center">
              <EuiFlexItem grow={false}>
                <EuiLink
                  onClick={() =>
                    openUserFlyout({
                      userName: person.name,
                      entityId: person.entityId,
                      mode: 'resolved',
                      scopeId: AI_SECURITY_SCOPE_ID,
                    })
                  }
                  data-test-subj="aiAssetPerson"
                >
                  {person.name}
                </EuiLink>
              </EuiFlexItem>
              {personRisk && (
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup
                    gutterSize="xs"
                    responsive={false}
                    alignItems="center"
                    aria-label={COLUMN_PERSON_RISK}
                  >
                    <EuiText size="xs">{COLUMN_PERSON_RISK}</EuiText>
                    <RiskScoreCell riskScore={personRisk.score} />
                  </EuiFlexGroup>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </>
        )}
        <EuiSpacer size="s" />
        <EuiLink onClick={onViewActivity} data-test-subj="aiAssetViewActivity">
          {i18n.VIEW_ACTIVITY}
        </EuiLink>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {isError && <KbnDangerCallout announceOnMount size="s" title={i18n.ERROR} />}
        {data?.partial && <KbnWarningCallout announceOnMount size="s" title={i18n.PARTIAL} />}
        {(isError || data?.partial) && <EuiSpacer size="m" />}
        {attention.length > 0 && (
          <>
            <EuiTitle size="xs">
              <h3>{i18n.ATTENTION}</h3>
            </EuiTitle>
            <EuiSpacer size="s" />
            <ul css={listStyles}>
              {attention.map(({ key, label, severity, type, session, actionKey, alertId }) => (
                <li key={key}>
                  <EuiLink
                    onClick={() => openSession(session, { actionKey, alertId })}
                    data-test-subj={type === 'finding' ? 'aiAssetFinding' : 'aiAssetAlert'}
                    css={{ overflowWrap: 'anywhere' }}
                  >
                    <strong>{label}</strong>
                  </EuiLink>
                  <EuiFlexGroup gutterSize="s" responsive={false} wrap alignItems="center">
                    <EuiText size="xs" color="subdued">
                      {type === 'finding' ? i18n.FINDING : i18n.ALERT}
                    </EuiText>
                    {severity && <DetectionSeverityBadge severity={severity} />}
                  </EuiFlexGroup>
                </li>
              ))}
            </ul>
            <EuiSpacer size="l" />
          </>
        )}
        <EuiTitle size="xs">
          <h3>{i18n.SESSIONS}</h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        {isLoading && <EuiSkeletonText lines={4} contentAriaLabel={i18n.SESSIONS} />}
        {data && sessions.length === 0 && <EuiText size="s">{i18n.EMPTY}</EuiText>}
        {sessions.length > 0 && (
          <ul css={listStyles}>
            {sessions.map((session) => {
              const evidence = evidenceBySession.get(session);
              const alertCount = evidence?.alerts.length ?? 0;
              const findingCount = evidence?.findings.length ?? 0;
              return (
                <li key={session.id}>
                  <EuiFlexGroup gutterSize="s" responsive={false} wrap alignItems="center">
                    <EuiLink onClick={() => openSession(session)} data-test-subj="aiAssetSession">
                      <strong>{getSessionKindTitle(session.kind)}</strong>
                    </EuiLink>
                    {alertCount > 0 && (
                      <EuiBadge color="hollow">{i18n.ALERT_COUNT(alertCount)}</EuiBadge>
                    )}
                    {findingCount > 0 && <PolicyFindingBadge count={findingCount} />}
                    {!row.mockOnly && session.isMock && <MockBadge />}
                  </EuiFlexGroup>
                  <EuiText size="xs" color="subdued" css={{ overflowWrap: 'anywhere' }}>
                    <FormattedRelativePreferenceDate
                      value={session.start}
                      relativeThresholdInHrs={24 * 7}
                    />
                    {' · '}
                    {session.hostName ?? session.hostId ?? i18n.NO_MACHINE}
                  </EuiText>
                </li>
              );
            })}
          </ul>
        )}
      </EuiFlyoutBody>
    </>
  );
};

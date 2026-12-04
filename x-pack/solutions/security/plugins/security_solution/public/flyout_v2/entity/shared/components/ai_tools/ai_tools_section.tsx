/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTextColor,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { FormattedRelativePreferenceDate } from '../../../../../common/components/formatted_date';
import { useFlyoutApi } from '../../../../use_flyout_api';
import {
  useApprovedLists,
  usePolicyFindings,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_policies';
import {
  FindingContribution,
  FindingRiskBadge,
} from '../../../../../entity_analytics/components/ai_security/policies/finding_risk_badge';
import { getAgentIconType } from '../../../../../entity_analytics/components/ai_security/components/agent_logo';
import { riskInputKey } from '../../../../../entity_analytics/components/ai_security/hooks/use_ai_tools';
import { getPolicy } from '../../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { useSessionAlerts } from '../../../../../entity_analytics/components/ai_security/sessions/use_session_alerts';
import { placeAlertsInSessions } from '../../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import { getKindCounts } from '../../../../../entity_analytics/components/ai_security/sessions/agent_groups';
import {
  isUnattended,
  type SessionRecord,
} from '../../../../../entity_analytics/components/ai_security/sessions/session_records';
import { SESSION_KIND_COUNT } from '../../../../../entity_analytics/components/ai_security/translations';
import { getAgentDisplayName } from '../../../../../entity_analytics/components/ai_security/utils';
import { getApproval } from '../../../../../../common/entity_analytics/ai_security/approved/approval';
import {
  NotApprovedBadge,
  PersonalAccountBadge,
  UnattendedBadge,
} from '../../../../../entity_analytics/components/ai_security/components/agent_status_badges';
import { AI_SECURITY_SCOPE_ID } from '../../../../../entity_analytics/components/ai_security/constants';

export const AI_TOOLS_SECTION_TEST_ID = 'aiToolsSection';

const TITLE = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.title', {
  defaultMessage: 'AI tools',
});
const ROLE_REQUESTER = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiTools.roleRequester',
  {
    defaultMessage: 'Recorded account · authentication unverified',
  }
);
const ROLE_LOCAL = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.roleLocal', {
  defaultMessage: 'Local account · requester unverified',
});
const COL_REQUESTER = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.colRequester', {
  defaultMessage: 'Recorded account',
});
const COL_LOCAL = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.colLocal', {
  defaultMessage: 'Ran as',
});
const ACCOUNT_NOT_REPORTED = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiTools.noAccount',
  {
    defaultMessage: 'Account not reported',
  }
);
const ALERTS_TITLE = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.alerts', {
  defaultMessage: 'Alerts raised through these sessions',
});
const IN_RISK = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.inRisk', {
  defaultMessage: 'In latest risk score',
});
const FINDINGS_TITLE = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.findings', {
  defaultMessage: 'Policy findings on these accounts',
});
const NOT_IN_RISK = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.notInRisk', {
  defaultMessage: 'Not in the score’s returned inputs',
});
const PARTIAL = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.partial', {
  defaultMessage: 'Some source records could not be read. Results and counts may be incomplete.',
});
const OPEN_LAUNCH = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.openLaunch', {
  defaultMessage: 'Open launch',
});
const OPEN_ACTION = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.openAction', {
  defaultMessage: 'Open action',
});
const OPEN_SESSION = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.open', {
  defaultMessage: 'Open session',
});

interface ToolRow {
  readonly key: string;
  readonly tool: string;
  readonly requester?: string;
  readonly localUser?: string;
  readonly counts: ReturnType<typeof getKindCounts>;
  readonly last: string;
  readonly unattended: number;
}

export interface AiToolsSectionProps {
  readonly sessions: readonly SessionRecord[];
  /** The alerts in the latest risk score of the entity, as `index|id`. Absent where there is no score to compare. */
  readonly riskInputIds?: ReadonlySet<string>;
  /** The entities whose latest risk score says whether a policy finding counted, by entity ID. */
  readonly entityIds?: readonly string[];
  /** A scoped read hit a row cap, so the sessions and their counts may be incomplete. */
  readonly partial?: boolean;
  /** A line under the title: how the sessions were found. */
  readonly note?: string;
  readonly 'data-test-subj'?: string;
}

/**
 * What AI tools did in an entity's name, from the session summaries: one row per tool and account,
 * with counts per kind, and the alerts raised through those sessions. It is hidden when nothing
 * matched. Nothing in it needs the store to open a session.
 */
export const AiToolsSection = ({
  sessions,
  riskInputIds,
  entityIds,
  partial,
  note,
  'data-test-subj': dataTestSubj = AI_TOOLS_SECTION_TEST_ID,
}: AiToolsSectionProps) => {
  const { openAiAgentSessionFlyoutAsChild } = useFlyoutApi();
  const approved = useApprovedLists();
  const alerts = useSessionAlerts();
  const policyFindings = usePolicyFindings();
  const rows = useMemo((): ToolRow[] => {
    const byKey = new Map<
      string,
      { row: Omit<ToolRow, 'counts'>; counts: Record<string, number> }
    >();
    sessions.forEach((session) => {
      const key = [
        session.agentName,
        session.requesterEmail?.toLowerCase() ?? '',
        session.userName ?? '',
      ].join('|');
      const known = byKey.get(key);
      byKey.set(key, {
        row: {
          key,
          tool: session.agentName,
          requester: session.requesterEmail,
          localUser: session.userName,
          last: [known?.row.last, session.start].filter(Boolean).sort().pop() as string,
          unattended: (known?.row.unattended ?? 0) + (isUnattended(session) ? 1 : 0),
        },
        counts: { ...known?.counts, [session.kind]: (known?.counts[session.kind] ?? 0) + 1 },
      });
    });
    return [...byKey.values()]
      .map(({ row, counts }) => ({ ...row, counts: getKindCounts(counts) }))
      .sort((a, b) => b.last.localeCompare(a.last));
  }, [sessions]);
  const sessionAlerts = useMemo(() => {
    const placed = placeAlertsInSessions(sessions, alerts.data ?? []);
    return [...placed.entries()].flatMap(([sessionId, found]) =>
      found.map((alert) => ({
        alert,
        session: sessions.find(({ id }) => id === sessionId) as SessionRecord,
      }))
    );
  }, [sessions, alerts.data]);

  // A policy finding on one of these accounts, by the email its rule event recorded.
  const emails = new Set(
    sessions.flatMap(({ requesterEmail }) => requesterEmail?.toLowerCase() ?? [])
  );
  const findings = (policyFindings.data?.findings ?? []).filter(
    ({ account, stillMatches }) => stillMatches && !!account && emails.has(account.toLowerCase())
  );

  // A read that hit a cap says so even when it kept nothing.
  if (sessions.length === 0 && !partial) return null;

  /** One panel per tool and account. A flyout is narrow, so each fact is a line and not a column. */
  const renderRow = (row: ToolRow) => {
    const approval = getApproval({ tool: row.tool, email: row.requester }, approved.lists);
    return (
      <EuiPanel hasBorder paddingSize="s" key={row.key} data-test-subj="aiToolsSectionRow">
        <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type={getAgentIconType(row.tool)} size="m" aria-hidden={true} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <strong>{getAgentDisplayName(row.tool)}</strong>
          </EuiFlexItem>
          {approval.notApproved && (
            <EuiFlexItem grow={false}>
              <NotApprovedBadge />
            </EuiFlexItem>
          )}
          {approval.personalAccount && (
            <EuiFlexItem grow={false}>
              <PersonalAccountBadge />
            </EuiFlexItem>
          )}
          {row.unattended > 0 && (
            <EuiFlexItem grow={false}>
              <UnattendedBadge />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiText size="xs" className="eui-textBreakAll" css={{ marginTop: 4 }}>
          <EuiTextColor color="subdued">{`${COL_REQUESTER}: `}</EuiTextColor>
          {row.requester ? (
            <EuiToolTip content={ROLE_REQUESTER}>
              <span tabIndex={0}>{row.requester}</span>
            </EuiToolTip>
          ) : (
            <EuiTextColor color="subdued">{ACCOUNT_NOT_REPORTED}</EuiTextColor>
          )}
        </EuiText>
        {row.localUser && (
          <EuiText size="xs" color="subdued">
            <span>{`${COL_LOCAL}: `}</span>
            <EuiToolTip content={ROLE_LOCAL}>
              <span tabIndex={0}>{row.localUser}</span>
            </EuiToolTip>
          </EuiText>
        )}
        <EuiText size="xs" color="subdued">
          {row.counts.map(({ kind, count }) => SESSION_KIND_COUNT(kind, count)).join(' \u00b7 ')}
          {' \u00b7 '}
          <FormattedRelativePreferenceDate value={row.last} />
        </EuiText>
      </EuiPanel>
    );
  };

  return (
    <div data-test-subj={dataTestSubj}>
      <EuiAccordion
        id="aiToolsSection"
        initialIsOpen
        buttonContent={
          <EuiTitle size="xs">
            <h4>{TITLE}</h4>
          </EuiTitle>
        }
      >
        <EuiSpacer size="s" />
        {partial && (
          <>
            <KbnWarningCallout
              announceOnMount
              size="s"
              title={PARTIAL}
              data-test-subj="aiToolsSectionPartial"
            />
            <EuiSpacer size="xs" />
          </>
        )}
        {note && (
          <>
            <EuiText size="xs" color="subdued" data-test-subj="aiToolsSectionNote">
              {note}
            </EuiText>
            <EuiSpacer size="xs" />
          </>
        )}
        <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
          {rows.map((row) => (
            <EuiFlexItem key={row.key} grow={false}>
              {renderRow(row)}
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
        {sessionAlerts.length > 0 && (
          <>
            <EuiSpacer size="m" />
            <EuiText size="xs">
              <strong>{ALERTS_TITLE}</strong>
            </EuiText>
            <EuiSpacer size="xs" />
            {sessionAlerts.map(({ alert, session }) => (
              <EuiFlexGroup
                key={alert.id}
                gutterSize="s"
                alignItems="center"
                responsive={false}
                wrap
                data-test-subj="aiToolsSectionAlert"
              >
                <EuiFlexItem grow={false}>
                  <EuiBadge color="hollow">{alert.severity ?? '-'}</EuiBadge>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">{alert.ruleName}</EuiText>
                </EuiFlexItem>
                {riskInputIds && (
                  <EuiFlexItem grow={false}>
                    <EuiBadge
                      color={
                        riskInputIds.has(riskInputKey(alert.index ?? '', alert.id))
                          ? 'primary'
                          : 'hollow'
                      }
                      data-test-subj="aiToolsSectionInRisk"
                    >
                      {riskInputIds.has(riskInputKey(alert.index ?? '', alert.id))
                        ? IN_RISK
                        : NOT_IN_RISK}
                    </EuiBadge>
                  </EuiFlexItem>
                )}
                <EuiFlexItem grow={false}>
                  <EuiLink
                    onClick={() =>
                      openAiAgentSessionFlyoutAsChild({
                        sessionId: session.id,
                        entityName: getAgentDisplayName(session.agentName),
                        scopeId: AI_SECURITY_SCOPE_ID,
                        alertId: alert.id,
                        initialAlert: alert,
                      })
                    }
                    data-test-subj="aiToolsSectionOpenSession"
                  >
                    {OPEN_SESSION}
                  </EuiLink>
                </EuiFlexItem>
              </EuiFlexGroup>
            ))}
          </>
        )}
        {findings.length > 0 && (
          <>
            <EuiHorizontalRule margin="s" />
            <EuiText size="xs">
              <strong>{FINDINGS_TITLE}</strong>
            </EuiText>
            <EuiSpacer size="xs" />
            {findings.map((finding) => {
              const session = sessions.find(
                ({ vendorSessionId, processEntityId }) =>
                  (!!finding.conversationId && vendorSessionId === finding.conversationId) ||
                  (!!finding.processEntityId && processEntityId === finding.processEntityId)
              );
              return (
                <div
                  key={`${finding.policyId}-${finding.actionKey}`}
                  css={{ marginBottom: 12 }}
                  data-test-subj="aiToolsSectionFinding"
                >
                  {/* The policy on its own line, then what it did to the score beside the way to its action. */}
                  <EuiText size="s">
                    <strong>{getPolicy(finding.policyId)?.name}</strong>
                  </EuiText>
                  <EuiFlexGroup
                    gutterSize="s"
                    alignItems="center"
                    justifyContent="spaceBetween"
                    responsive={false}
                    wrap
                  >
                    <EuiFlexItem grow={false}>
                      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
                        <EuiFlexItem grow={false}>
                          <FindingRiskBadge finding={finding} entityNames={entityIds} />
                        </EuiFlexItem>
                        <EuiFlexItem grow={false}>
                          <EuiText size="xs">
                            <FindingContribution finding={finding} entityNames={entityIds} />
                          </EuiText>
                        </EuiFlexItem>
                      </EuiFlexGroup>
                    </EuiFlexItem>
                    {session && (
                      <EuiFlexItem grow={false}>
                        <EuiLink
                          onClick={() =>
                            openAiAgentSessionFlyoutAsChild({
                              sessionId: session.id,
                              entityName: getAgentDisplayName(session.agentName),
                              scopeId: AI_SECURITY_SCOPE_ID,
                              actionKey: finding.actionKey,
                              initialFinding: finding,
                            })
                          }
                          data-test-subj="aiToolsSectionOpenFinding"
                        >
                          {finding.source === 'endpoint' ? OPEN_LAUNCH : OPEN_ACTION}
                        </EuiLink>
                      </EuiFlexItem>
                    )}
                  </EuiFlexGroup>
                </div>
              );
            })}
          </>
        )}
      </EuiAccordion>
      <EuiSpacer size="m" />
    </div>
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { ReactNode } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButtonEmpty,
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
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { SecurityPageName } from '@kbn/security-solution-navigation';
import { FormattedRelativePreferenceDate } from '../../../../../common/components/formatted_date';
import { SecuritySolutionLinkAnchor } from '../../../../../common/components/links';
import {
  getMachineActivityPath,
  buildPageUrl,
  DEFAULT_ACTIVITY_SORT,
} from '../../../../../entity_analytics/components/ai_security/activity/activity_scope';
import { useFlyoutApi } from '../../../../use_flyout_api';
import {
  useApprovedLists,
  usePolicyFindings,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_policies';
import {
  FindingContribution,
  FindingRiskBadge,
} from '../../../../../entity_analytics/components/ai_security/policies/finding_risk_badge';
import { DetectionSeverityBadge } from '../../../../../entity_analytics/components/ai_security/components/detection_badge';
import { getAgentIconType } from '../../../../../entity_analytics/components/ai_security/components/agent_logo';
import { riskInputKey } from '../../../../../entity_analytics/components/ai_security/hooks/use_ai_tools';
import { getPolicy } from '../../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { useSessionAlerts } from '../../../../../entity_analytics/components/ai_security/sessions/use_session_alerts';
import { placeAlertsInSessions } from '../../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import {
  buildAgentGroups,
  getKindCounts,
  getSessionGroup,
} from '../../../../../entity_analytics/components/ai_security/sessions/agent_groups';
import {
  getRequesterKey,
  useRequesterPeople,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_requester_people';
import type { ReviewAlert } from '../../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import { useKibana } from '../../../../../common/lib/kibana';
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
import { getAgentFlyoutTitle } from '../../../../../entity_analytics/components/ai_security/components/ai_agents_table';
import { returnToTrigger } from '../../../../../entity_analytics/components/ai_security/session_view/return_to_trigger';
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
const ALERT_WITHOUT_RULE = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiTools.alertWithoutRule',
  {
    defaultMessage: 'Alert with no recorded rule',
  }
);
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

const VIEW_MACHINE_ACTIVITY = (machine: string) =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiTools.viewMachineActivity', {
    defaultMessage: 'View AI activity on {machine}',
    values: { machine },
  });

const OPEN_AGENT = (agent: string) =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiTools.openAgent', {
    defaultMessage: 'Open {agent}',
    values: { agent },
  });

const OPEN_LATEST_INSTALL = (agent: string, count: number) =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiTools.openLatestInstall', {
    defaultMessage: 'Open {agent}. These sessions ran on {count} installs; this opens the latest.',
    values: { agent, count },
  });

const OPEN_REVIEW_ITEM = (action: string, name: string) =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiTools.openReviewItem', {
    defaultMessage: '{action} for {name}',
    values: { action, name },
  });

const ReviewRow = ({
  name,
  metadata,
  action,
  'data-test-subj': dataTestSubj,
}: {
  name: string;
  metadata: ReactNode;
  action?: ReactNode;
  'data-test-subj': string;
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      role="listitem"
      css={{ paddingBlock: euiTheme.size.s, borderBlockStart: euiTheme.border.thin }}
      data-test-subj={dataTestSubj}
    >
      <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
        <strong>{name}</strong>
      </EuiText>
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        wrap
        responsive={false}
        css={{ marginTop: euiTheme.size.xs }}
      >
        {metadata}
        {action && <EuiFlexItem grow={false}>{action}</EuiFlexItem>}
      </EuiFlexGroup>
    </div>
  );
};

interface ToolRow {
  readonly key: string;
  readonly tool: string;
  readonly requester?: string;
  readonly localUser?: string;
  readonly counts: ReturnType<typeof getKindCounts>;
  readonly last: string;
  readonly unattended: number;
  /** The sources that saw these sessions. */
  readonly sources: readonly string[];
  /** The sessions on this row, which say which agent it is. */
  readonly sessions: readonly SessionRecord[];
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
  /** The machine these sessions ran on, so the section can link to its AI activity. */
  readonly machine?: { readonly hostId?: string; readonly hostName?: string };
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
  machine,
  'data-test-subj': dataTestSubj = AI_TOOLS_SECTION_TEST_ID,
}: AiToolsSectionProps) => {
  const { openAiAgentSessionFlyoutAsChild, openAiAssetFlyout } = useFlyoutApi();
  const { application } = useKibana().services;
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
          sources: [...new Set([...(known?.row.sources ?? []), ...session.sources])],
          sessions: [...(known?.row.sessions ?? []), session],
          unattended: (known?.row.unattended ?? 0) + (isUnattended(session) ? 1 : 0),
        },
        counts: { ...known?.counts, [session.kind]: (known?.counts[session.kind] ?? 0) + 1 },
      });
    });
    return [...byKey.values()]
      .map(({ row, counts }) => ({ ...row, counts: getKindCounts(counts) }))
      .sort((a, b) => b.last.localeCompare(a.last));
  }, [sessions]);
  const accounts = useMemo(
    () =>
      rows.flatMap(({ tool, requester }) =>
        requester ? [{ toolName: tool, accountEmail: requester }] : []
      ),
    [rows]
  );
  const people = useRequesterPeople(accounts);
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

  /**
   * Opens the agent a row is about. A row is a tool and an account, which can span installs on several machines, so
   * the latest one opens and the link says so.
   */
  const openAgent = (row: ToolRow, trigger: HTMLElement) => {
    const [latest] = buildAgentGroups(row.sessions, new Map());
    if (!latest) return;
    const account = row.requester
      ? people.data?.byAccount.get(getRequesterKey(row.tool, row.requester))
      : undefined;
    returnToTrigger(
      openAiAssetFlyout({
        row: {
          ...latest,
          person: account?.person,
          personRisk: account?.personRisk,
          accountEntityId: account?.accountEntityId,
        },
        title: getAgentFlyoutTitle({ ...latest, person: account?.person }),
        storeInstalled: people.data?.installed === true,
        alertsUnavailable: policyFindings.isError,
        alerts: (alerts.data ?? []) as readonly ReviewAlert[],
        findings: policyFindings.data?.findings ?? [],
        onViewActivity: () =>
          application.navigateToApp('securitySolutionUI', {
            deepLinkId: SecurityPageName.aiSecurity,
            path: buildPageUrl('', {
              tab: 'sessions',
              scope: { assetKey: latest.key },
              sort: DEFAULT_ACTIVITY_SORT,
            }),
          }),
      }),
      trigger
    );
  };

  /** One panel per tool and account. A flyout is narrow, so each fact is a line and not a column. */
  const renderRow = (row: ToolRow) => {
    const approval = getApproval(
      { tool: row.tool, email: row.requester },
      approved.lists,
      row.sources
    );
    const installs = new Set(row.sessions.map((session) => getSessionGroup(session)?.key)).size;
    return (
      <EuiPanel hasBorder paddingSize="s" key={row.key} data-test-subj="aiToolsSectionRow">
        <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type={getAgentIconType(row.tool)} size="m" aria-hidden={true} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiToolTip
              content={
                installs > 1
                  ? OPEN_LATEST_INSTALL(getAgentDisplayName(row.tool), installs)
                  : undefined
              }
            >
              <EuiLink
                onClick={(event: React.MouseEvent<HTMLElement>) =>
                  openAgent(row, event.currentTarget)
                }
                aria-label={OPEN_AGENT(getAgentDisplayName(row.tool))}
                data-test-subj="aiToolsSectionOpenAgent"
              >
                <strong>{getAgentDisplayName(row.tool)}</strong>
              </EuiLink>
            </EuiToolTip>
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
        {machine && (machine.hostId || machine.hostName) && (
          <>
            <EuiText size="s">
              <SecuritySolutionLinkAnchor
                deepLinkId={SecurityPageName.aiSecurity}
                path={getMachineActivityPath(machine)}
                data-test-subj="aiToolsSectionViewActivity"
              >
                {VIEW_MACHINE_ACTIVITY(
                  // The sessions say the machine's name even where the flyout was opened by its ID.
                  sessions.find(({ hostName }) => !!hostName)?.hostName ??
                    machine.hostName ??
                    machine.hostId ??
                    ''
                )}
              </SecuritySolutionLinkAnchor>
            </EuiText>
            <EuiSpacer size="s" />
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
            <EuiTitle size="xxs">
              <h5>{ALERTS_TITLE}</h5>
            </EuiTitle>
            <EuiSpacer size="xs" />
            <div role="list">
              {sessionAlerts.map(({ alert, session }) => {
                const inRisk = riskInputIds?.has(riskInputKey(alert.index ?? '', alert.id));
                const name = alert.ruleName ?? ALERT_WITHOUT_RULE;
                return (
                  <ReviewRow
                    key={`${alert.index}|${alert.id}`}
                    name={name}
                    data-test-subj="aiToolsSectionAlert"
                    metadata={
                      <>
                        <EuiFlexItem grow={false}>
                          <DetectionSeverityBadge severity={alert.severity} />
                        </EuiFlexItem>
                        {inRisk !== undefined && (
                          <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
                            {inRisk ? (
                              <EuiBadge color="primary" data-test-subj="aiToolsSectionInRisk">
                                {IN_RISK}
                              </EuiBadge>
                            ) : (
                              <EuiText
                                size="xs"
                                color="subdued"
                                css={{ overflowWrap: 'anywhere' }}
                                data-test-subj="aiToolsSectionInRisk"
                              >
                                {NOT_IN_RISK}
                              </EuiText>
                            )}
                          </EuiFlexItem>
                        )}
                      </>
                    }
                    action={
                      <EuiButtonEmpty
                        size="xs"
                        flush="both"
                        aria-label={OPEN_REVIEW_ITEM(OPEN_SESSION, name)}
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
                      </EuiButtonEmpty>
                    }
                  />
                );
              })}
            </div>
          </>
        )}
        {findings.length > 0 && (
          <>
            <EuiHorizontalRule margin="s" />
            <EuiTitle size="xxs">
              <h5>{FINDINGS_TITLE}</h5>
            </EuiTitle>
            <EuiSpacer size="xs" />
            <div role="list">
              {findings.map((finding) => {
                const session = sessions.find(
                  ({ vendorSessionId, processEntityId }) =>
                    (!!finding.conversationId && vendorSessionId === finding.conversationId) ||
                    (!!finding.processEntityId && processEntityId === finding.processEntityId)
                );
                const name = getPolicy(finding.policyId)?.name ?? finding.policyId;
                const action = finding.source === 'endpoint' ? OPEN_LAUNCH : OPEN_ACTION;
                return (
                  <ReviewRow
                    key={`${finding.policyId}-${finding.actionKey}`}
                    name={name}
                    data-test-subj="aiToolsSectionFinding"
                    metadata={
                      <>
                        <EuiFlexItem grow={false}>
                          <FindingRiskBadge finding={finding} entityNames={entityIds} />
                        </EuiFlexItem>
                        <EuiFlexItem grow={false}>
                          <EuiText size="xs">
                            <FindingContribution finding={finding} entityNames={entityIds} />
                          </EuiText>
                        </EuiFlexItem>
                      </>
                    }
                    action={
                      session && (
                        <EuiButtonEmpty
                          size="xs"
                          flush="both"
                          aria-label={OPEN_REVIEW_ITEM(action, name)}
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
                          {action}
                        </EuiButtonEmpty>
                      )
                    }
                  />
                );
              })}
            </div>
          </>
        )}
      </EuiAccordion>
      <EuiSpacer size="m" />
    </div>
  );
};

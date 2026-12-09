/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiAccordion,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTextColor,
  EuiTitle,
  EuiToolTip,
  getFlyoutManagerStore,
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
import { getFindingEntityIds } from '../../../../../entity_analytics/components/ai_security/policies/finding_risk_badge';
import { getShortRuleName } from '../../../../../entity_analytics/components/ai_security/components/detection_badge';
import {
  NeedsAttentionList,
  type AttentionItem,
} from '../../../../../entity_analytics/components/ai_security/components/needs_attention_list';
import { getAgentIconType } from '../../../../../entity_analytics/components/ai_security/components/agent_logo';
import {
  riskInputKey,
  useFindingsRiskSummaries,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_ai_tools';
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
const ALERT_WITHOUT_RULE = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiTools.alertWithoutRule',
  {
    defaultMessage: 'Alert with no recorded rule',
  }
);
/**
 * The page the link opens is not this flyout's, so it leaves with it: every open flyout, main and child, however it
 * was opened. Read from the store at the click, as the flyouts live in roots of their own.
 */
const closeEveryFlyout = () => getFlyoutManagerStore().closeAllFlyouts();

const ALL_COUNTED = (total: number) =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiTools.allCounted', {
    defaultMessage: 'All {total} counted in the latest risk score.',
    values: { total },
  });
const SOME_COUNTED = (counted: number, total: number) =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiTools.someCounted', {
    defaultMessage: '{counted} of {total} counted in the latest risk score.',
    values: { counted, total },
  });
const NOT_COUNTED = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.notCounted', {
  defaultMessage: 'not counted',
});
const CONTRIBUTION = (score: number) =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiTools.contribution', {
    defaultMessage: '+{score} to the score',
    values: { score: score.toFixed(2) },
  });
const NOT_IN_RISK = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.notInRisk', {
  defaultMessage: 'Not in the score’s returned inputs',
});
const PARTIAL = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.partial', {
  defaultMessage: 'Some source records could not be read. Results and counts may be incomplete.',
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

  const findingSummaries = useFindingsRiskSummaries(findings, (index) => [
    ...getFindingEntityIds(findings[index]),
    ...(entityIds ?? []),
  ]);

  // A read that hit a cap says so even when it kept nothing.
  if (sessions.length === 0 && !partial) return null;

  // Whether a row counted in the score is said once, above the list. A row that didn't count says so itself.
  const notCounted = (
    <EuiToolTip content={NOT_IN_RISK}>
      <span tabIndex={0} data-test-subj="aiToolsSectionNotCounted">
        {NOT_COUNTED}
      </span>
    </EuiToolTip>
  );
  // With no risk inputs to compare, such as Entity Store off, no row says whether it counted.
  const hasScore = riskInputIds !== undefined;
  const alertCounted = (id: string, index?: string) =>
    riskInputIds?.has(riskInputKey(index ?? '', id));

  // The alerts and the findings in one list, each named as a lead names it and opening what it opens.
  const attentionItems: AttentionItem[] = [
    ...sessionAlerts.map(({ alert, session }): AttentionItem => {
      const inRisk = alertCounted(alert.id, alert.index);
      return {
        key: `alert|${alert.index}|${alert.id}`,
        kind: 'alert',
        severity: alert.severity,
        name: alert.eventRuleName ?? getShortRuleName(alert.ruleName ?? ALERT_WITHOUT_RULE),
        detail: (
          <>
            {getAgentDisplayName(session.agentName)}
            {inRisk === false && (
              <>
                {' · '}
                {notCounted}
              </>
            )}
          </>
        ),
        onOpen: () =>
          openAiAgentSessionFlyoutAsChild({
            sessionId: session.id,
            entityName: getAgentDisplayName(session.agentName),
            scopeId: AI_SECURITY_SCOPE_ID,
            alertId: alert.id,
            initialAlert: alert,
          }),
        'data-test-subj': 'aiToolsSectionAlert',
      };
    }),
    ...findings.map((finding, index): AttentionItem => {
      const summary = findingSummaries[index];
      const session = sessions.find(
        ({ vendorSessionId, processEntityId }) =>
          (!!finding.conversationId && vendorSessionId === finding.conversationId) ||
          (!!finding.processEntityId && processEntityId === finding.processEntityId)
      );
      const policy = getPolicy(finding.policyId);
      return {
        key: `finding|${finding.policyId}|${finding.actionKey}`,
        kind: 'finding',
        severity: policy?.severity,
        name: policy?.name ?? finding.policyId,
        detail: (
          <>
            {getAgentDisplayName(finding.tool ?? session?.agentName ?? 'claude_code')}
            {hasScore && summary?.state === 'not_in_score' && (
              <>
                {' · '}
                {notCounted}
              </>
            )}
            {summary?.state === 'in_score' && summary.contribution !== undefined && (
              <>
                {' · '}
                {CONTRIBUTION(summary.contribution)}
              </>
            )}
          </>
        ),
        onOpen: session
          ? () =>
              openAiAgentSessionFlyoutAsChild({
                sessionId: session.id,
                entityName: getAgentDisplayName(session.agentName),
                scopeId: AI_SECURITY_SCOPE_ID,
                actionKey: finding.actionKey,
                initialFinding: finding,
              })
          : undefined,
        'data-test-subj': 'aiToolsSectionFinding',
      };
    }),
  ];

  // How many of the listed detections counted in the score. The line gives the heading's total, so it is shown only when
  // the score has a word on every row, and a finding outside the saved inputs leaves it out altogether.
  const answers = [
    ...sessionAlerts.map(({ alert }) => alertCounted(alert.id, alert.index)),
    ...findingSummaries.map((summary) =>
      summary?.state === 'in_score' ? true : summary?.state === 'not_in_score' ? false : undefined
    ),
  ];
  const countedTotal = answers.filter(Boolean).length;
  const everyRowAnswered = answers.length === attentionItems.length && !answers.includes(undefined);
  const scoreNote =
    !everyRowAnswered || countedTotal === 0
      ? undefined
      : countedTotal === answers.length
        ? ALL_COUNTED(answers.length)
        : SOME_COUNTED(countedTotal, answers.length);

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
                onClick={closeEveryFlyout}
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
        {attentionItems.length > 0 && (
          <>
            <EuiSpacer size="l" />
            <NeedsAttentionList
              items={attentionItems}
              note={scoreNote}
              data-test-subj="aiToolsSectionAttention"
            />
          </>
        )}
      </EuiAccordion>
      <EuiSpacer size="m" />
    </div>
  );
};

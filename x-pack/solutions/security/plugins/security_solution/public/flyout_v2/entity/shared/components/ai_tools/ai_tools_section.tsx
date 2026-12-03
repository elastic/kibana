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
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedRelativePreferenceDate } from '../../../../../common/components/formatted_date';
import { useFlyoutApi } from '../../../../use_flyout_api';
import { useApprovedLists } from '../../../../../entity_analytics/components/ai_security/hooks/use_approved_lists';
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
const COL_TOOL = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.colTool', {
  defaultMessage: 'Tool',
});
const COL_REQUESTER = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.colRequester', {
  defaultMessage: 'Requested by',
});
const COL_LOCAL = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.colLocal', {
  defaultMessage: 'Ran as',
});
const COL_SESSIONS = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.colSessions', {
  defaultMessage: 'Sessions',
});
const COL_LAST = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.colLast', {
  defaultMessage: 'Last seen',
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
const NOT_IN_RISK = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.notInRisk', {
  defaultMessage: 'Not in the score’s returned inputs',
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
  /** Alert IDs in the latest risk score of the entity, where it has one. Absent where there is no score to compare. */
  readonly riskInputIds?: ReadonlySet<string>;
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
  note,
  'data-test-subj': dataTestSubj = AI_TOOLS_SECTION_TEST_ID,
}: AiToolsSectionProps) => {
  const { openAiAgentSessionFlyout } = useFlyoutApi();
  const approved = useApprovedLists();
  const alerts = useSessionAlerts();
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

  if (sessions.length === 0) return null;

  const columns: Array<EuiBasicTableColumn<ToolRow>> = [
    {
      name: COL_TOOL,
      render: (row: ToolRow) => {
        const { tool, unattended, requester } = row;
        const approval = getApproval({ tool, email: requester }, approved.lists);
        return (
          <EuiFlexGroup gutterSize="xs" alignItems="center" wrap responsive={false}>
            <EuiFlexItem grow={false}>
              <strong>{getAgentDisplayName(tool)}</strong>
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
            {unattended > 0 && (
              <EuiFlexItem grow={false}>
                <UnattendedBadge />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        );
      },
    },
    {
      name: COL_REQUESTER,
      render: (row: ToolRow) =>
        row.requester ? (
          <EuiToolTip content={ROLE_REQUESTER}>
            <span tabIndex={0}>{row.requester}</span>
          </EuiToolTip>
        ) : (
          <EuiText size="xs" color="subdued">
            {ACCOUNT_NOT_REPORTED}
          </EuiText>
        ),
    },
    {
      name: COL_LOCAL,
      render: (row: ToolRow) =>
        row.localUser ? (
          <EuiToolTip content={ROLE_LOCAL}>
            <span tabIndex={0}>{row.localUser}</span>
          </EuiToolTip>
        ) : (
          '-'
        ),
    },
    {
      name: COL_SESSIONS,
      render: (row: ToolRow) => (
        <EuiFlexGroup direction="column" gutterSize="none">
          {row.counts.map(({ kind, count }) => (
            <EuiFlexItem key={kind} grow={false}>
              <EuiText size="s">{SESSION_KIND_COUNT(kind, count)}</EuiText>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      ),
    },
    {
      name: COL_LAST,
      render: (row: ToolRow) => <FormattedRelativePreferenceDate value={row.last} />,
    },
  ];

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
        {note && (
          <>
            <EuiText size="xs" color="subdued" data-test-subj="aiToolsSectionNote">
              {note}
            </EuiText>
            <EuiSpacer size="xs" />
          </>
        )}
        <EuiBasicTable<ToolRow>
          items={rows}
          columns={columns}
          tableLayout="auto"
          tableCaption={TITLE}
          rowHeader="key"
        />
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
                      color={riskInputIds.has(alert.id) ? 'primary' : 'hollow'}
                      data-test-subj="aiToolsSectionInRisk"
                    >
                      {riskInputIds.has(alert.id) ? IN_RISK : NOT_IN_RISK}
                    </EuiBadge>
                  </EuiFlexItem>
                )}
                <EuiFlexItem grow={false}>
                  <EuiLink
                    onClick={() =>
                      openAiAgentSessionFlyout({
                        sessionId: session.id,
                        entityName: getAgentDisplayName(session.agentName),
                        scopeId: AI_SECURITY_SCOPE_ID,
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
      </EuiAccordion>
      <EuiSpacer size="m" />
    </div>
  );
};

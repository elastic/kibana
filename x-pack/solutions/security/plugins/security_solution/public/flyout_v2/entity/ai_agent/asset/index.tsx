/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useId, useMemo, useState } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiFlexGroup,
  EuiFieldSearch,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiLink,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTextColor,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { upperFirst } from 'lodash/fp';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { PreferenceFormattedDateFromPrimitive } from '../../../../common/components/formatted_date';
import {
  MockBadge,
  PolicyFindingBadge,
} from '../../../../entity_analytics/components/ai_security/components/agent_status_badges';
import {
  getGroupSubtitle,
  getRecordedAccount,
} from '../../../../entity_analytics/components/ai_security/components/ai_agents_table';
import { DetectionSeverityBadge } from '../../../../entity_analytics/components/ai_security/components/detection_badge';
import { AgentSources } from '../../../../entity_analytics/components/ai_security/components/seen_by_cell';
import {
  getSourceKey,
  SOURCE_CONFIG,
} from '../../../../entity_analytics/components/ai_security/components/source_badge_config';
import { AI_SECURITY_SCOPE_ID } from '../../../../entity_analytics/components/ai_security/constants';
import { useRiskSeverityColors } from '../../../../common/utils/risk_color_palette';
import { useAssetEntityContext } from '../../../../entity_analytics/components/ai_security/hooks/use_asset_entity_context';
import { useAssetSessions } from '../../../../entity_analytics/components/ai_security/hooks/use_asset_sessions';
import { getSessionKindTitle } from '../../../../entity_analytics/components/ai_security/session_view/session_kind_labels';
import {
  severityRank,
  type ReviewAlert,
} from '../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import type { AgentGroupRow } from '../../../../entity_analytics/components/ai_security/types';
import { getAgentDisplayName } from '../../../../entity_analytics/components/ai_security/utils';
import { useFlyoutApi } from '../../../use_flyout_api';
import { AssetDailyBars } from './asset_daily_bars';
import { getDailyCounts, getDayKey, getSharedKind } from './daily_counts';
import { getSessionEvidence } from './asset_evidence';
import { ExecutionLocations, SessionLocation } from './execution_locations';
import { EntityRiskAndCriticality } from './entity_risk_and_criticality';
import { getAuthenticationLabel, getSessionTitle } from './session_preview';
import * as i18n from './translations';

export interface AiAssetFlyoutProps {
  row: AgentGroupRow;
  alerts: readonly ReviewAlert[];
  findings: readonly PolicyFinding[];
  onViewActivity: () => void;
  alertsUnavailable?: boolean;
  storeInstalled?: boolean;
}

const NO_SESSIONS: readonly SessionRecord[] = [];
const DAYS_SHOWN = 30;

/**
 * A conversation's alerts as a badge in the colour of the worst one, so they stand out from a list of quiet rows.
 * The same colours the severity dots use.
 */
const SessionAlertBadge = ({ alerts }: { alerts: readonly ReviewAlert[] }) => {
  const colors = useRiskSeverityColors();
  const worst = [...alerts].sort((a, b) => severityRank(b.severity) - severityRank(a.severity))[0];
  const key = worst?.severity?.toLowerCase() as keyof typeof colors | undefined;
  return (
    <EuiBadge
      color={(key && colors[key]) || 'hollow'}
      iconType="warning"
      data-test-subj="aiAssetSessionAlertBadge"
    >
      {i18n.ALERT_COUNT(alerts.length)}
      {worst?.severity ? ` · ${upperFirst(worst.severity)}` : ''}
    </EuiBadge>
  );
};

const SessionTitle = ({ session }: { session: SessionRecord }) => {
  const title = getSessionTitle(session);
  return title ? (
    <>{title}</>
  ) : (
    <>
      {getSessionKindTitle(session.kind)}
      {' · '}
      <PreferenceFormattedDateFromPrimitive value={session.start} />
    </>
  );
};

const AssetHeader = ({
  row,
  sessions,
  profile,
  hosts,
  partial,
  isLoading,
  isError,
  onViewActivity,
}: Pick<AiAssetFlyoutProps, 'row' | 'onViewActivity'> &
  Pick<ReturnType<typeof useAssetEntityContext>, 'profile' | 'hosts'> & {
    sessions: readonly SessionRecord[];
    partial: boolean;
    isLoading: boolean;
    isError: boolean;
  }) => {
  const { openUserFlyoutAsChild } = useFlyoutApi();
  const { person, personRisk, accountEntityId } = row;
  const recordedAccount = row.kind === 'install' ? row.userName : getRecordedAccount(row);
  // Where the account block below already says the same thing, the title needs no second copy of it.
  const groupSubtitle = getGroupSubtitle(row);
  const subtitle = groupSubtitle === recordedAccount ? undefined : groupSubtitle;
  const accountLabel = {
    account: i18n.RECORDED_ACCOUNT,
    hosted: i18n.AGENT_ID,
    install: i18n.LOCAL_ACCOUNT,
  }[row.kind];
  const provider =
    profile?.provider ?? (person?.provider === 'okta' ? i18n.OKTA : person?.provider);
  const personDetails = [profile?.jobTitle, profile?.department, provider]
    .filter(Boolean)
    .join(' · ');

  return (
    <EuiFlyoutHeader hasBorder data-test-subj="aiAssetFlyout">
      <EuiFlexGroup
        gutterSize="s"
        responsive={false}
        wrap
        alignItems="center"
        justifyContent="spaceBetween"
      >
        <EuiFlexItem grow={false}>
          <EuiTitle size="s">
            <h2>{getAgentDisplayName(row.toolName)}</h2>
          </EuiTitle>
          {subtitle && (
            <EuiText size="s" css={{ overflowWrap: 'anywhere' }} data-test-subj="aiAssetSubtitle">
              {subtitle}
            </EuiText>
          )}
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiLink onClick={onViewActivity} data-test-subj="aiAssetViewActivity">
            {i18n.VIEW_ACTIVITY}
          </EuiLink>
        </EuiFlexItem>
      </EuiFlexGroup>
      {recordedAccount && (
        <>
          <EuiSpacer size="m" />
          <EuiText size="xs" color="subdued">
            {accountLabel}
          </EuiText>
          <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
            {accountEntityId && row.accountEmail ? (
              <EuiLink
                onClick={() =>
                  openUserFlyoutAsChild(
                    {
                      userName: recordedAccount,
                      entityId: accountEntityId,
                      scopeId: AI_SECURITY_SCOPE_ID,
                    },
                    { useMainHistory: true }
                  )
                }
                data-test-subj="aiAssetRecordedAccount"
              >
                {recordedAccount}
              </EuiLink>
            ) : (
              recordedAccount
            )}
            {row.accountEmail && sessions.length > 0 && (
              <EuiTextColor color="subdued">
                {' · '}
                {getAuthenticationLabel(sessions, row.accountEmail, partial)}
              </EuiTextColor>
            )}
          </EuiText>
        </>
      )}
      <EuiSpacer size="m" />
      <EuiFlexGroup responsive={false} wrap gutterSize="m" alignItems="flexStart">
        {person && (
          <EuiFlexItem css={{ flexBasis: '12rem', minWidth: 0 }}>
            <EuiText size="xs" color="subdued">
              {i18n.RESOLVED_PERSON}
            </EuiText>
            <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
              <EuiLink
                onClick={() =>
                  openUserFlyoutAsChild(
                    {
                      userName: person.name,
                      entityId: person.entityId,
                      mode: 'resolved',
                      scopeId: AI_SECURITY_SCOPE_ID,
                    },
                    { useMainHistory: true }
                  )
                }
                data-test-subj="aiAssetPerson"
              >
                <strong>{person.name}</strong>
              </EuiLink>
            </EuiText>
            {personDetails && (
              <EuiText size="xs" color="subdued" css={{ overflowWrap: 'anywhere' }}>
                {personDetails}
              </EuiText>
            )}
            <EntityRiskAndCriticality
              subject="person"
              score={personRisk?.score}
              level={personRisk?.level}
              criticality={person.criticality}
            />
          </EuiFlexItem>
        )}
        <EuiFlexItem css={{ flexBasis: '12rem', minWidth: 0 }}>
          <EuiText size="xs" color="subdued">
            {i18n.WHERE_IT_RAN}
          </EuiText>
          <ExecutionLocations
            sessions={sessions}
            hosts={hosts}
            partial={partial}
            isLoading={isLoading}
            isError={isError}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiFlexGroup responsive={false} wrap alignItems="center" gutterSize="s">
        <EuiFlexItem grow={false}>
          <AgentSources dataSources={row.sources} />
        </EuiFlexItem>
        {row.mockOnly && (
          <EuiFlexItem grow={false}>
            <MockBadge />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </EuiFlyoutHeader>
  );
};

export const AiAssetFlyout = ({
  row,
  alerts,
  findings,
  onViewActivity,
  alertsUnavailable,
  storeInstalled,
}: AiAssetFlyoutProps): React.JSX.Element => {
  const { openAiAgentSessionFlyoutAsChild } = useFlyoutApi();
  const attentionAccordionId = useId();
  const { data, isLoading, isError } = useAssetSessions(row);
  const { euiTheme } = useEuiTheme();
  const records = data?.records ?? NO_SESSIONS;
  const sessions = useMemo(
    () => [...records].sort((a, b) => Date.parse(b.start) - Date.parse(a.start)),
    [records]
  );
  const { profile, hosts } = useAssetEntityContext(row, sessions, storeInstalled === true);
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
            alert,
            finding: undefined,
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
              finding,
              alert: undefined,
            };
          }),
      ];
    })
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
  const openSession = (session: SessionRecord, alert?: ReviewAlert, finding?: PolicyFinding) => {
    const opened: { current?: { close: () => void } } = {};
    opened.current = openAiAgentSessionFlyoutAsChild({
      sessionId: session.id,
      entityName: getAgentDisplayName(session.agentName),
      scopeId: AI_SECURITY_SCOPE_ID,
      // The conversation's Agent block comes back here instead of opening this asset a second time.
      fromAsset: {
        key: row.key,
        goBack: () => {
          // The flyout system has no call for "back", so this presses the Back button the flyout already shows.
          const back = [
            ...document.querySelectorAll<HTMLElement>('[data-test-subj="euiFlyoutMenuBackButton"]'),
          ].pop();
          if (back) back.click();
          else opened.current?.close();
        },
      },
      ...(alert && { alertId: alert.id, initialAlert: alert }),
      ...(finding && { actionKey: finding.actionKey, initialFinding: finding }),
    });
  };
  const partial = data?.partial === true || isError;
  const [selectedDay, setSelectedDay] = useState<string | undefined>();
  const days = useMemo(
    () =>
      getDailyCounts(
        sessions,
        (session) => {
          const evidence = evidenceBySession.get(session);
          return (evidence?.alerts.length ?? 0) + (evidence?.findings.length ?? 0) > 0;
        },
        DAYS_SHOWN
      ),
    [sessions, evidenceBySession]
  );
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const onDay = selectedDay
    ? sessions.filter(({ start }) => getDayKey(start) === selectedDay)
    : sessions;
  // The text is looked for in what a row says: its title, the machine, the user and the sources.
  const shownSessions = query
    ? onDay.filter((session) =>
        [
          getSessionTitle(session) ?? getSessionKindTitle(session.kind),
          session.hostName,
          session.userName,
          ...session.sources,
          ...(evidenceBySession.get(session)?.alerts ?? []).map(({ ruleName }) => ruleName),
        ]
          .join('\n')
          .toLowerCase()
          .includes(query)
      )
    : onDay;
  const conversationsOnly =
    sessions.length > 0 && sessions.every(({ kind }) => kind === 'conversation');
  const heading = conversationsOnly ? i18n.CONVERSATIONS : i18n.SESSIONS;
  const [primaryAttention, ...otherAttention] = attention;
  const listStyles = { listStyle: 'none', margin: 0, padding: 0 };
  const renderAttention = ({
    key,
    label,
    severity,
    type,
    session,
    alert,
    finding,
  }: (typeof attention)[number]) => (
    <li key={key} css={{ paddingBlock: euiTheme.size.s }}>
      <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
        <EuiLink
          onClick={() => openSession(session, alert, finding)}
          data-test-subj={type === 'finding' ? 'aiAssetFinding' : 'aiAssetAlert'}
        >
          <strong>{label}</strong>
        </EuiLink>{' '}
        {severity && <DetectionSeverityBadge severity={severity} />}
      </EuiText>
      <EuiText size="xs" color="subdued" css={{ overflowWrap: 'anywhere' }}>
        {type === 'finding' ? i18n.FINDING : i18n.ALERT}
        {' · '}
        <SessionTitle session={session} />
      </EuiText>
    </li>
  );

  return (
    <>
      <AssetHeader
        row={row}
        sessions={sessions}
        profile={profile}
        hosts={hosts}
        partial={partial}
        isLoading={isLoading}
        isError={isError}
        onViewActivity={onViewActivity}
      />
      <EuiFlyoutBody>
        {isError && <KbnDangerCallout announceOnMount size="s" title={i18n.ERROR} />}
        {data?.partial && <KbnWarningCallout announceOnMount size="s" title={i18n.PARTIAL} />}
        {alertsUnavailable && (
          <KbnWarningCallout announceOnMount size="s" title={i18n.ALERTS_UNAVAILABLE} />
        )}
        {(isError || data?.partial || alertsUnavailable) && <EuiSpacer size="m" />}
        {primaryAttention && (
          <>
            <EuiTitle size="xs">
              <h3>{i18n.ATTENTION}</h3>
            </EuiTitle>
            <ul css={listStyles}>{renderAttention(primaryAttention)}</ul>
            {otherAttention.length > 0 && (
              <EuiAccordion
                id={attentionAccordionId}
                buttonContent={i18n.OTHER_ISSUES(otherAttention.length)}
              >
                <ul css={listStyles}>{otherAttention.map(renderAttention)}</ul>
              </EuiAccordion>
            )}
            <EuiSpacer size="l" />
          </>
        )}
        <EuiTitle size="xs">
          <h3>
            {heading}
            {!partial && sessions.length > 0 && (
              <>
                {' '}
                {selectedDay
                  ? `(${shownSessions.length} of ${sessions.length})`
                  : `(${sessions.length})`}
              </>
            )}
          </h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        {sessions.length > 0 && (
          <>
            <AssetDailyBars
              days={days}
              kind={getSharedKind(sessions)}
              selected={selectedDay}
              onSelect={setSelectedDay}
            />
            <EuiSpacer size="m" />
          </>
        )}
        {isLoading && <EuiSkeletonText lines={4} contentAriaLabel={i18n.SESSIONS} />}
        {data && !partial && sessions.length === 0 && <EuiText size="s">{i18n.EMPTY}</EuiText>}
        {selectedDay && shownSessions.length === 0 && (
          <EuiText size="s" color="subdued">
            {i18n.NO_SESSIONS_THAT_DAY}
          </EuiText>
        )}
        {sessions.length > 0 && (
          <>
            <EuiFieldSearch
              compressed
              fullWidth
              value={search}
              onChange={({ target }) => setSearch(target.value)}
              placeholder={i18n.SEARCH_PLACEHOLDER(heading)}
              aria-label={i18n.SEARCH_PLACEHOLDER(heading)}
              isClearable
              data-test-subj="aiAssetSessionSearch"
            />
            {(query || selectedDay) && (
              <EuiText size="xs" color="subdued" css={{ marginTop: euiTheme.size.xs }}>
                {i18n.SHOWING(shownSessions.length, sessions.length)}
              </EuiText>
            )}
            <EuiSpacer size="s" />
          </>
        )}
        {query && shownSessions.length === 0 && onDay.length > 0 && (
          <EuiText size="s" color="subdued" data-test-subj="aiAssetSessionNoMatch">
            {i18n.NO_MATCH}
          </EuiText>
        )}
        {shownSessions.length > 0 && (
          <ul css={listStyles}>
            {shownSessions.map((session) => {
              const evidence = evidenceBySession.get(session);
              const alertCount = evidence?.alerts.length ?? 0;
              const findingCount = evidence?.findings.length ?? 0;
              const title = getSessionTitle(session);
              const sources = session.sources.map((source) => {
                const key = getSourceKey(source);
                return key ? SOURCE_CONFIG[key].name : source;
              });
              return (
                <li key={session.id} css={{ marginBlockEnd: euiTheme.size.s }}>
                  <EuiPanel hasBorder paddingSize="s" data-test-subj="aiAssetSessionRow">
                    <EuiFlexGroup
                      gutterSize="s"
                      responsive={false}
                      alignItems="flexStart"
                      justifyContent="spaceBetween"
                    >
                      <EuiFlexItem css={{ minWidth: 0 }}>
                        <EuiLink
                          onClick={() => openSession(session)}
                          data-test-subj="aiAssetSession"
                          css={{ overflowWrap: 'anywhere' }}
                        >
                          <strong>
                            <SessionTitle session={session} />
                          </strong>
                        </EuiLink>
                        <EuiText
                          size="xs"
                          color="subdued"
                          css={{ overflowWrap: 'anywhere', marginBlockStart: euiTheme.size.xxs }}
                        >
                          {title && (
                            <>
                              <PreferenceFormattedDateFromPrimitive value={session.start} />
                              {' · '}
                            </>
                          )}
                          <SessionLocation session={session} hosts={hosts} />
                          {sources.length > 0 && (
                            <>
                              {' · '}
                              {[...new Set(sources)].join(' · ')}
                            </>
                          )}
                        </EuiText>
                      </EuiFlexItem>
                      {(alertCount > 0 ||
                        findingCount > 0 ||
                        (!row.mockOnly && session.isMock)) && (
                        <EuiFlexItem grow={false}>
                          <EuiFlexGroup
                            gutterSize="xs"
                            responsive={false}
                            wrap
                            justifyContent="flexEnd"
                          >
                            {alertCount > 0 && (
                              <EuiFlexItem grow={false}>
                                <SessionAlertBadge alerts={evidence?.alerts ?? []} />
                              </EuiFlexItem>
                            )}
                            {findingCount > 0 && (
                              <EuiFlexItem grow={false}>
                                <PolicyFindingBadge count={findingCount} />
                              </EuiFlexItem>
                            )}
                            {!row.mockOnly && session.isMock && (
                              <EuiFlexItem grow={false}>
                                <MockBadge />
                              </EuiFlexItem>
                            )}
                          </EuiFlexGroup>
                        </EuiFlexItem>
                      )}
                    </EuiFlexGroup>
                  </EuiPanel>
                </li>
              );
            })}
          </ul>
        )}
      </EuiFlyoutBody>
    </>
  );
};

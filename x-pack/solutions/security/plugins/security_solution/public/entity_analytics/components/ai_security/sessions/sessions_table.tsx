/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiInMemoryTable,
  EuiLink,
  EuiText,
  EuiToolTip,
  type Criteria,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { getAgentIconType } from '../components/agent_logo';
import { getRowSeverity, getSortValue, type ActivitySort } from '../activity/activity_scope';
import { shortenCommand } from '../inventory/where_to_investigate';
import { DetectionSeverityBadge, getShortRuleName } from '../components/detection_badge';
import { EmptyReason } from '../components/empty_reason';
import type { AgentGroupRow } from '../types';
import { getAgentDisplayName } from '../utils';
import { getSessionGroup } from './agent_groups';
import { MockBadge, PolicyFindingBadge } from '../components/agent_status_badges';
import type { SessionRecord } from './session_records';
import type { FindingSummary } from './policy_finding_counts';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import {
  COLUMN_AGENT,
  COLUMN_COMMANDS,
  COLUMN_DETECTION,
  COLUMN_MACHINE,
  COLUMN_SEVERITY,
  COLUMN_FIRST_PROMPT,
  ACCOUNT_NOT_REPORTED,
  NO_TELEMETRY_FOR_PROMPT,
  PROMPT_NOT_SENT,
  COLUMN_STARTED,
  LAUNCH_BADGE,
  LAUNCH_LINE,
  LINK_REPORTED_BY_DEFEND,
  LINK_SAME_SESSION_ID,
  NO_ALERT_IN_SESSION,
  NO_HOST_FOR_SESSION,
  OPEN_SESSION,
  SESSION_HEADLESS_BADGE,
  SESSION_PROMPTS_OFF_BADGE,
  SESSION_NO_END,
  SESSION_RUNNING,
  SESSION_UNATTENDED_BADGE,
  WHY_CLOSED,
  WHY_MORE_ALERTS,
} from '../translations';
import type { SessionListRow } from './build_session_list';
import { isJoinedBySessionId, isLaunch, isRecent, isUnattended } from './session_records';

export const SESSIONS_TABLE_TEST_ID = 'aiSecuritySessionsTable';

export interface SessionsTableProps {
  readonly rows: readonly SessionListRow[];
  /** The groupings the page lists, by key, to name whose session it is. */
  readonly groupsByKey: ReadonlyMap<string, AgentGroupRow>;
  readonly loading: boolean;
  /** Policy findings in each session, by the session's ID. */
  readonly findingsBySession?: ReadonlyMap<string, FindingSummary>;
  /** Opens the action a finding is on. */
  readonly onOpenFinding?: (finding: PolicyFinding) => void;
  readonly onOpenSession: (row: SessionListRow) => void;
  /** The column the table is sorted by, and which way. A header click asks for another. */
  readonly sort: ActivitySort;
  readonly onSort: (sort: ActivitySort) => void;
  /** The machines Entity Store has, by host ID. A machine in it opens its flyout. */
  readonly storeHostIds?: ReadonlySet<string>;
  readonly onOpenHost?: (session: SessionRecord) => void;
}

/** Whose session it is: the person where the store knows them, else the account as the source reported it. */
const sessionOwner = (
  session: SessionRecord,
  groupsByKey: ReadonlyMap<string, AgentGroupRow>
): string | undefined => {
  const group = getSessionGroup(session);
  return (group && groupsByKey.get(group.key)?.person?.name) ?? session.requesterEmail;
};

/** Every session in the window, those an alert fired in first. */
export const SessionsTable = memo(
  ({
    rows,
    groupsByKey,
    loading,
    findingsBySession,
    onOpenFinding,
    onOpenSession,
    sort,
    onSort,
    storeHostIds,
    onOpenHost,
  }: SessionsTableProps) => {
    const columns = useMemo<Array<EuiBasicTableColumn<SessionListRow>>>(
      () => [
        {
          name: '',
          width: '40px',
          render: (row: SessionListRow) => (
            <EuiToolTip content={OPEN_SESSION} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="maximize"
                aria-label={OPEN_SESSION}
                onClick={(event: React.MouseEvent) => {
                  event.stopPropagation();
                  onOpenSession(row);
                }}
                data-test-subj="aiSecuritySessionsOpen"
              />
            </EuiToolTip>
          ),
        },
        {
          field: 'severity',
          name: COLUMN_SEVERITY,
          width: '110px',
          sortable: (row: SessionListRow) => getSortValue(row, 'severity', findingsBySession),
          // A column with a field is rendered with the field's value first, then the row.
          render: (_value: unknown, row: SessionListRow) => {
            const severity = getRowSeverity(row, findingsBySession);
            return severity ? <DetectionSeverityBadge severity={severity} /> : null;
          },
        },
        {
          field: 'started',
          name: COLUMN_STARTED,
          sortable: (row: SessionListRow) => getSortValue(row, 'started'),
          width: '10%',
          render: (_value: unknown, { session }: SessionListRow) => (
            <EuiFlexGroup direction="column" gutterSize="none" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiToolTip
                  content={isJoinedBySessionId(session) ? LINK_SAME_SESSION_ID : undefined}
                  display="block"
                >
                  <span className="eui-textNoWrap" tabIndex={isJoinedBySessionId(session) ? 0 : -1}>
                    <FormattedRelativePreferenceDate
                      value={session.start}
                      relativeThresholdInHrs={24 * 7}
                    />
                  </span>
                </EuiToolTip>
              </EuiFlexItem>
              {!session.end && (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    {isRecent(session.start) ? SESSION_RUNNING : SESSION_NO_END}
                  </EuiText>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          ),
        },
        {
          name: COLUMN_AGENT,
          width: '22%',
          truncateText: true,
          render: ({ session }: SessionListRow) => (
            <EuiFlexGroup
              direction="column"
              gutterSize="xs"
              responsive={false}
              css={{ minWidth: 0 }}
            >
              <EuiFlexItem grow={false}>
                <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
                  <EuiFlexItem grow={false}>
                    <EuiIcon type={getAgentIconType(session.agentName)} aria-hidden={true} />
                  </EuiFlexItem>
                  <EuiFlexItem css={{ minWidth: 0 }}>
                    <EuiText size="s" className="eui-textTruncate">
                      <strong>{getAgentDisplayName(session.agentName)}</strong>{' '}
                      {sessionOwner(session, groupsByKey)}
                    </EuiText>
                  </EuiFlexItem>
                  {session.isMock && (
                    <EuiFlexItem grow={false}>
                      <MockBadge />
                    </EuiFlexItem>
                  )}
                </EuiFlexGroup>
              </EuiFlexItem>
              {!session.requesterEmail && !session.agentId && (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued" data-test-subj="aiSecuritySessionNoAccount">
                    {ACCOUNT_NOT_REPORTED}
                  </EuiText>
                </EuiFlexItem>
              )}
              {isLaunch(session) && (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued" data-test-subj="aiSecurityLaunchLine">
                    {LAUNCH_LINE}
                  </EuiText>
                </EuiFlexItem>
              )}
              {(isLaunch(session) ||
                !!findingsBySession?.has(session.id) ||
                session.permissionPromptsOff ||
                session.headless ||
                isUnattended(session)) && (
                <EuiFlexItem grow={false}>
                  {/* A plain wrapping row with one gap, so a badge that wraps leaves no extra space under the row. */}
                  <div
                    css={({ euiTheme }) => ({
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: euiTheme.size.xs,
                      alignItems: 'center',
                    })}
                    data-test-subj="aiSecuritySessionBadges"
                  >
                    {isLaunch(session) && (
                      <EuiBadge color="hollow" data-test-subj="aiSecurityLaunchBadge">
                        {LAUNCH_BADGE}
                      </EuiBadge>
                    )}
                    {findingsBySession?.has(session.id) && (
                      <PolicyFindingBadge
                        count={findingsBySession.get(session.id)?.count ?? 0}
                        policyName={
                          getPolicy(findingsBySession.get(session.id)?.newest.policyId ?? '')?.name
                        }
                        onOpen={() => {
                          const newest = findingsBySession.get(session.id)?.newest;
                          if (newest) onOpenFinding?.(newest);
                        }}
                        data-test-subj="aiSecuritySessionPolicyFinding"
                      />
                    )}
                    {session.permissionPromptsOff && (
                      <EuiBadge color="hollow" data-test-subj="aiSecuritySessionPromptsOff">
                        {SESSION_PROMPTS_OFF_BADGE}
                      </EuiBadge>
                    )}
                    {session.headless && (
                      <EuiBadge color="hollow">{SESSION_HEADLESS_BADGE}</EuiBadge>
                    )}
                    {isUnattended(session) && (
                      <EuiBadge color="hollow">{SESSION_UNATTENDED_BADGE}</EuiBadge>
                    )}
                  </div>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          ),
        },
        {
          name: COLUMN_DETECTION,
          width: '26%',
          truncateText: true,
          render: ({ detection }: SessionListRow) =>
            detection ? (
              <EuiFlexGroup
                direction="column"
                gutterSize="xs"
                responsive={false}
                css={{ minWidth: 0, padding: '4px 0' }}
              >
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
                    <EuiFlexItem css={{ minWidth: 0 }}>
                      {/* The detection's name leads, as it does on a lead. The evidence is under it. */}
                      <EuiText
                        size="s"
                        className="eui-textTruncate"
                        title={detection.eventRuleName ?? detection.rule}
                        data-test-subj="aiSecuritySessionsWhy"
                      >
                        <strong>
                          {detection.eventRuleName ?? getShortRuleName(detection.rule)}
                        </strong>
                      </EuiText>
                    </EuiFlexItem>
                    {detection.alertCount > 1 && (
                      <EuiFlexItem grow={false}>
                        <EuiBadge color="hollow">
                          {WHY_MORE_ALERTS(detection.alertCount - 1)}
                        </EuiBadge>
                      </EuiFlexItem>
                    )}
                    {detection.openAlerts === 0 && (
                      <EuiFlexItem grow={false}>
                        <EuiBadge color="default">{WHY_CLOSED}</EuiBadge>
                      </EuiFlexItem>
                    )}
                  </EuiFlexGroup>
                </EuiFlexItem>
                {detection.evidence && (
                  <EuiFlexItem grow={false}>
                    <code
                      className="eui-textTruncate"
                      title={detection.evidence}
                      data-test-subj="aiSecuritySessionsEvidence"
                      css={({ euiTheme }) => ({
                        fontFamily: euiTheme.font.familyCode,
                        fontSize: euiTheme.size.m,
                        color: euiTheme.colors.textSubdued,
                        display: 'block',
                      })}
                    >
                      {shortenCommand(detection.evidence)}
                    </code>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            ) : (
              <EmptyReason text={NO_ALERT_IN_SESSION} />
            ),
        },
        {
          name: COLUMN_FIRST_PROMPT,
          width: '16%',
          truncateText: true,
          render: ({ session }: SessionListRow) =>
            session.firstPrompt ? (
              <EuiText
                size="xs"
                className="eui-textTruncate"
                title={session.firstPrompt}
                data-test-subj="aiSecuritySessionFirstPrompt"
              >
                {session.firstPrompt}
              </EuiText>
            ) : (
              <EmptyReason
                text={
                  session.sources.some((source) => source !== 'endpoint')
                    ? PROMPT_NOT_SENT
                    : NO_TELEMETRY_FOR_PROMPT
                }
                data-test-subj="aiSecuritySessionNoPrompt"
              />
            ),
        },
        {
          name: COLUMN_COMMANDS,
          width: '90px',
          render: ({ session }: SessionListRow) =>
            session.commands === undefined ? (
              <span>{'-'}</span>
            ) : (
              <EuiToolTip content={(session.commandNames ?? []).join(', ')}>
                <span tabIndex={0}>{session.commands}</span>
              </EuiToolTip>
            ),
        },
        {
          name: COLUMN_MACHINE,
          width: '12%',
          truncateText: true,
          render: ({ session }: SessionListRow) =>
            session.hostName || session.hostId ? (
              session.hostId && storeHostIds?.has(session.hostId) ? (
                <EuiLink
                  onClick={(event: React.MouseEvent) => {
                    event.stopPropagation();
                    onOpenHost?.(session);
                  }}
                  className="eui-textTruncate"
                  data-test-subj="aiSecuritySessionsHostLink"
                >
                  {session.hostName ?? session.hostId}
                </EuiLink>
              ) : (
                <EuiToolTip content={LINK_REPORTED_BY_DEFEND} display="block">
                  <EuiText size="s" className="eui-textTruncate" tabIndex={0}>
                    {session.hostName ?? session.hostId}
                  </EuiText>
                </EuiToolTip>
              )
            ) : (
              <EmptyReason text={NO_HOST_FOR_SESSION(getAgentDisplayName(session.agentName))} />
            ),
        },
      ],
      [groupsByKey, findingsBySession, onOpenFinding, onOpenSession, storeHostIds, onOpenHost]
    );
    const items = useMemo(() => [...rows], [rows]);
    return (
      <EuiInMemoryTable<SessionListRow>
        items={items}
        itemId={({ session }: SessionListRow) => session.id}
        columns={columns}
        loading={loading}
        pagination={{ initialPageSize: 25, pageSizeOptions: [10, 25, 50, 100] }}
        rowProps={(row) => ({
          onClick: () => onOpenSession(row),
          'data-test-subj': `aiSecuritySessionsRow-${row.session.id}`,
        })}
        sorting={{ sort: { field: sort.field, direction: sort.direction } }}
        onTableChange={({ sort: next }: Criteria<SessionListRow>) => {
          if (!next) return;
          const field = next.field as ActivitySort['field'];
          // Both columns read best highest or newest first, so a column opened for the first time starts there.
          onSort({ field, direction: field === sort.field ? next.direction : 'desc' });
        }}
        tableLayout="fixed"
        data-test-subj={SESSIONS_TABLE_TEST_ID}
        tableCaption={COLUMN_DETECTION}
      />
    );
  }
);
SessionsTable.displayName = 'SessionsTable';

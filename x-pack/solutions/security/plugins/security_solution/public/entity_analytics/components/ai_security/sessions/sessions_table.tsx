/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiInMemoryTable,
  EuiText,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { getAgentIconType } from '../components/agent_logo';
import { DetectionSeverityBadge, getShortRuleName } from '../components/detection_badge';
import { EmptyReason } from '../components/empty_reason';
import { SessionFacts } from '../components/session_facts';
import type { AgentInventoryRow } from '../types';
import { getAccountLabel, getAgentDisplayName } from '../utils';
import {
  COLUMN_AGENT,
  COLUMN_COMMANDS,
  COLUMN_DETECTION,
  COLUMN_MACHINE,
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
  SESSION_RUNNING,
  SESSION_UNATTENDED_BADGE,
  WHY_CLOSED,
  WHY_MORE_ALERTS,
} from '../translations';
import type { SessionListRow } from './build_session_list';
import { isJoinedBySessionId, isLaunch, isUnattended } from './session_records';

export const SESSIONS_TABLE_TEST_ID = 'aiSecuritySessionsTable';

export interface SessionsTableProps {
  readonly rows: readonly SessionListRow[];
  /** The agents the page lists, by ID, to name whose session it is. */
  readonly agentsById: ReadonlyMap<string, AgentInventoryRow>;
  readonly loading: boolean;
  readonly onOpenSession: (row: SessionListRow) => void;
}

const agentLabel = (agentId: string | undefined, agent?: AgentInventoryRow): string | undefined =>
  agentId === undefined
    ? undefined
    : agent?.accounts[0]
    ? getAccountLabel(agent.accounts[0])
    : agentId.replace(/^ai_agent:/, '');

/** Every session in the window, those an alert fired in first. */
export const SessionsTable = memo(
  ({ rows, agentsById, loading, onOpenSession: openAgentSession }: SessionsTableProps) => {
    // A session with no agent has no agent flyout to open, so its row opens inline with what its summary holds.
    const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
    const onOpenSession = useCallback(
      (row: SessionListRow) => {
        if (row.session.agentId) {
          openAgentSession(row);
          return;
        }
        setExpandedIds((current) => {
          const next = new Set(current);
          if (!next.delete(row.session.id)) next.add(row.session.id);
          return next;
        });
      },
      [openAgentSession]
    );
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
          name: COLUMN_STARTED,
          sortable: ({ session }: SessionListRow) => session.start,
          width: '10%',
          render: ({ session }: SessionListRow) => (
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
                    {SESSION_RUNNING}
                  </EuiText>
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
                    <EuiFlexItem grow={false}>
                      <DetectionSeverityBadge severity={detection.severity} />
                    </EuiFlexItem>
                    <EuiFlexItem css={{ minWidth: 0 }}>
                      <EuiText
                        size="s"
                        className="eui-textTruncate"
                        title={detection.rule}
                        data-test-subj="aiSecuritySessionsWhy"
                      >
                        <strong>{getShortRuleName(detection.rule)}</strong>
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
                    <EuiText
                      size="xs"
                      color="subdued"
                      className="eui-textTruncate"
                      title={detection.evidence}
                      css={({ euiTheme }) => ({ fontFamily: euiTheme.font.familyCode })}
                      data-test-subj="aiSecuritySessionsEvidence"
                    >
                      {detection.evidence}
                    </EuiText>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            ) : (
              <EmptyReason text={NO_ALERT_IN_SESSION} />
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
                      {agentLabel(
                        session.agentId,
                        session.agentId ? agentsById.get(session.agentId) : undefined
                      )}
                    </EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
              {!session.agentId && (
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
                session.permissionPromptsOff ||
                session.headless ||
                isUnattended(session)) && (
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup gutterSize="xs" responsive={false} wrap>
                    {isLaunch(session) && (
                      <EuiBadge color="hollow" data-test-subj="aiSecurityLaunchBadge">
                        {LAUNCH_BADGE}
                      </EuiBadge>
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
                  </EuiFlexGroup>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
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
          width: '7%',
          render: ({ session }: SessionListRow) => (
            <EuiToolTip content={session.commandNames.join(', ')}>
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
              <EuiToolTip content={LINK_REPORTED_BY_DEFEND} display="block">
                <EuiText size="s" className="eui-textTruncate" tabIndex={0}>
                  {session.hostName ?? session.hostId}
                </EuiText>
              </EuiToolTip>
            ) : (
              <EmptyReason text={NO_HOST_FOR_SESSION} />
            ),
        },
      ],
      [agentsById, onOpenSession]
    );
    const items = useMemo(() => [...rows], [rows]);
    const expandedRows = useMemo(
      () =>
        Object.fromEntries(
          items
            .filter(({ session }) => !session.agentId && expandedIds.has(session.id))
            .map(({ session }) => [
              session.id,
              <div key={session.id} data-test-subj="aiSecuritySessionExpanded">
                <SessionFacts facts={session} />
              </div>,
            ])
        ),
      [items, expandedIds]
    );
    return (
      <EuiInMemoryTable<SessionListRow>
        items={items}
        itemId={({ session }: SessionListRow) => session.id}
        itemIdToExpandedRowMap={expandedRows}
        columns={columns}
        loading={loading}
        pagination={{ initialPageSize: 25, pageSizeOptions: [10, 25, 50, 100] }}
        rowProps={(row) => ({
          onClick: () => onOpenSession(row),
          'data-test-subj': `aiSecuritySessionsRow-${row.session.id}`,
        })}
        tableLayout="fixed"
        data-test-subj={SESSIONS_TABLE_TEST_ID}
        tableCaption={COLUMN_DETECTION}
      />
    );
  }
);
SessionsTable.displayName = 'SessionsTable';

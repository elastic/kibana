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
  EuiText,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { getAgentIconType } from '../components/agent_logo';
import { DetectionSeverityBadge, getShortRuleName } from '../components/detection_badge';
import { EmptyReason } from '../components/empty_reason';
import type { AgentInventoryRow } from '../types';
import { getAccountLabel, getAgentDisplayName } from '../utils';
import {
  COLUMN_AGENT,
  COLUMN_COMMANDS,
  COLUMN_DETECTION,
  COLUMN_MACHINE,
  COLUMN_PROMPTS,
  COLUMN_STARTED,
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
import { isUnattended } from './session_records';

export const SESSIONS_TABLE_TEST_ID = 'aiSecuritySessionsTable';

export interface SessionsTableProps {
  readonly rows: readonly SessionListRow[];
  /** The agents the page lists, by ID, to name whose session it is. */
  readonly agentsById: ReadonlyMap<string, AgentInventoryRow>;
  readonly loading: boolean;
  readonly onOpenSession: (row: SessionListRow) => void;
}

const agentLabel = (agentId: string, agent?: AgentInventoryRow): string =>
  agent?.accounts[0] ? getAccountLabel(agent.accounts[0]) : agentId.replace(/^ai_agent:/, '');

/** Every session in the window, those an alert fired in first. */
export const SessionsTable = memo(
  ({ rows, agentsById, loading, onOpenSession }: SessionsTableProps) => {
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
          width: '112px',
          render: ({ session }: SessionListRow) => (
            <EuiFlexGroup direction="column" gutterSize="none" responsive={false}>
              <EuiFlexItem grow={false}>
                <span className="eui-textNoWrap">
                  <FormattedRelativePreferenceDate
                    value={session.start}
                    relativeThresholdInHrs={24 * 7}
                  />
                </span>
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
          width: '34%',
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
          width: '230px',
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
                      {agentLabel(session.agentId, agentsById.get(session.agentId))}
                    </EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
              {(session.permissionPromptsOff || session.headless || isUnattended(session)) && (
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup gutterSize="xs" responsive={false} wrap>
                    {session.permissionPromptsOff && (
                      <EuiBadge color="warning" data-test-subj="aiSecuritySessionPromptsOff">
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
          name: COLUMN_PROMPTS,
          width: '80px',
          render: ({ session }: SessionListRow) => session.prompts,
        },
        {
          name: COLUMN_COMMANDS,
          width: '96px',
          render: ({ session }: SessionListRow) => (
            <EuiToolTip content={session.commandNames.join(', ')}>
              <span tabIndex={0}>{session.commands}</span>
            </EuiToolTip>
          ),
        },
        {
          name: COLUMN_MACHINE,
          width: '16%',
          truncateText: true,
          render: ({ session }: SessionListRow) =>
            session.hostName || session.hostId ? (
              <EuiText
                size="s"
                className="eui-textTruncate"
                title={session.hostName ?? session.hostId}
              >
                {session.hostName ?? session.hostId}
              </EuiText>
            ) : (
              <EmptyReason text={NO_HOST_FOR_SESSION} />
            ),
        },
      ],
      [agentsById, onOpenSession]
    );
    const items = useMemo(() => [...rows], [rows]);
    return (
      <EuiInMemoryTable<SessionListRow>
        items={items}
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

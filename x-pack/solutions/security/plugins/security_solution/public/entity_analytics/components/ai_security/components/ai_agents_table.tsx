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
  EuiHealth,
  EuiIcon,
  EuiInMemoryTable,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { RiskScoreCell } from '../../home/entities_table/risk_score_cell';
import { getCriticalityLevelColor } from '../../asset_criticality/asset_criticality_badge';
import { CRITICALITY_LEVEL_TITLE } from '../../asset_criticality/translations';
import { TruncatedBadgeList } from '../../../../flyout_v2/entity/shared/components/entity_source_value';
import type { CriticalityLevelWithUnassigned } from '../../../../../common/entity_analytics/asset_criticality/types';
import { useWatchlistLookup } from '../hooks/use_watchlist_lookup';
import type { AgentInventoryRow, AgentSessionStats, SignedInAccount } from '../types';
import { getAccountEmails, getAccountLabel, getAgentDisplayName, getMachines } from '../utils';
import {
  getAgentRiskSortValue,
  getRowApproval,
  getSessionsSortValue,
  hasSuspiciousActivity,
  isUnsanctioned,
  runsUnattended,
} from './agent_filters';
import { getAgentIconType } from './agent_logo';
import {
  COLUMN_AGENT,
  COLUMN_AGENT_RISK,
  COLUMN_AGENT_RISK_TOOLTIP,
  COLUMN_ALERTS,
  COLUMN_MACHINES,
  COLUMN_SEEN_BY,
  COLUMN_LAST_SEEN,
  COLUMN_SESSIONS,
  COLUMN_SESSIONS_TOOLTIP,
  ALERTS_UNREADABLE_REASON,
  NO_ACCOUNT_REASON,
  NO_LAST_SEEN_REASON,
  SESSIONS_ERROR_REASON,
  SESSIONS_LOADING_REASON,
  SESSIONS_MISSING_REASON,
  SESSIONS_OFF_REASON,
  SESSIONS_TOOLTIP,
  NO_RISK_REASON,
  NO_SESSIONS_REASON,
  NO_WATCHLISTS_REASON,
  COLUMN_WATCHLISTS,
  HOST_CRITICALITY_TOOLTIP,
  LINK_REPORTED_BY_DEFEND,
  OPEN_FLYOUT,
  WATCHLISTS_OVERFLOW_TITLE,
} from '../translations';
import type { SessionsState } from '../sessions/sessions_state';
import { TopDetectionBadge } from './detection_badge';
import { EmptyReason, getNoMachinesReason } from './empty_reason';
import type { TopDetection } from '../sessions/build_detections';
import { SeenByCell } from './seen_by_cell';
import {
  NotApprovedBadge,
  PersonalAccountBadge,
  SuspiciousActivityBadge,
  UnattendedBadge,
  UnsanctionedBadge,
} from './agent_status_badges';
import type { ApprovedLists } from '../../../../../common/entity_analytics/ai_security/approved/approval';

export const AI_AGENTS_TABLE_TEST_ID = 'aiAgentsTable';

const LAST_SEEN_RELATIVE_HOURS = 24 * 7;

/** The newest event seen on the row, or the newest session of the agent. */
const getLastSeen = (row: AgentInventoryRow): string | undefined =>
  [row.lastSeen, row.sessionStats?.lastSessionAt]
    .filter((value): value is string => !!value)
    .sort()
    .pop();

const accountTooltip = (account: SignedInAccount): string => {
  const emails = getAccountEmails(account).join(', ');
  const text = account.person && emails ? `${account.person.name} (${emails})` : emails;
  return account.hasAccountRow ? text : `${text}. ${LINK_REPORTED_BY_DEFEND}`;
};

/** Who the agent belongs to: the first account, and a count of the rest. Part of the Agent cell. */
const PersonText = ({ accounts }: { accounts: readonly SignedInAccount[] }) => {
  const [first, ...rest] = accounts;
  if (first == null) return <EmptyReason text={NO_ACCOUNT_REASON} />;
  return (
    <>
      <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
        <EuiToolTip content={accountTooltip(first)} display="block">
          <EuiText
            size="s"
            className="eui-textTruncate"
            tabIndex={0}
            data-test-subj="aiAgentsTableSignedInAs"
          >
            {getAccountLabel(first)}
          </EuiText>
        </EuiToolTip>
      </EuiFlexItem>
      {rest.length > 0 && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={rest.map(accountTooltip).join(', ')}>
            <EuiBadge color="hollow" tabIndex={0}>{`+${rest.length}`}</EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      )}
    </>
  );
};

/** The host's criticality as an `AssetCriticalityBadge` dot, with the level in a tooltip. */
const CriticalityDot = ({ level }: { level: CriticalityLevelWithUnassigned }) => {
  const { euiTheme } = useEuiTheme();
  const title = HOST_CRITICALITY_TOOLTIP(CRITICALITY_LEVEL_TITLE[level]);
  return (
    <EuiToolTip content={title}>
      <EuiHealth
        color={getCriticalityLevelColor(euiTheme, level)}
        tabIndex={0}
        aria-label={title}
        data-test-subj="aiAgentsTableHostCriticality"
      />
    </EuiToolTip>
  );
};

/**
 * Sessions in the last 30 days, from the agent's session summaries. Where there are none the cell
 * says why: the maintainer is off for the space, or the agent had no session in the window.
 */
const SESSIONS_REASONS: Record<SessionsState, string> = {
  off: SESSIONS_OFF_REASON,
  loading: SESSIONS_LOADING_REASON,
  missing: SESSIONS_MISSING_REASON,
  error: SESSIONS_ERROR_REASON,
  ready: NO_SESSIONS_REASON,
};

const SessionsCell = ({
  row,
  sessionsState,
}: {
  row: AgentInventoryRow;
  sessionsState: SessionsState;
}) => {
  const summary = row.sessionStats;
  if (!summary) {
    return (
      <span data-test-subj="aiAgentsTableSessions">
        <EmptyReason text={SESSIONS_REASONS[sessionsState]} />
      </span>
    );
  }
  return (
    <EuiToolTip content={SESSIONS_TOOLTIP(summary.unattendedSessions)}>
      <span tabIndex={0} data-test-subj="aiAgentsTableSessions">
        {summary.sessions}
      </span>
    </EuiToolTip>
  );
};

export interface AiAgentsTableProps {
  readonly rows: readonly AgentInventoryRow[];
  /** The most severe open detection of each row, by row ID. */
  readonly topDetections?: ReadonlyMap<string, TopDetection>;
  readonly loading: boolean;
  readonly alertsUnavailable: boolean;
  /** The session summaries couldn't be read, because the maintainer is off for the space. */
  readonly sessionsState?: SessionsState;
  readonly unsanctionedWatchlistId: string;
  /**
   * Entity Store is installed in the space. Without it the watchlists and risk columns have nothing
   * to show, so they are left out rather than shown empty.
   */
  readonly storeInstalled?: boolean;
  /** The store holds agent rows. Without them there is no agent risk or watchlist to show. */
  readonly storeHasAgents?: boolean;
  /** The approved lists, once set up. They give the Not approved and Personal account badges, and replace the watchlist's. */
  readonly approvedLists?: ApprovedLists;
  readonly onOpenAgent: (row: AgentInventoryRow) => void;
  readonly initialPageSize?: number;
  readonly 'data-test-subj'?: string;
}

/** One row per install. "Runs as" is the OS user, not an owner: most runners are shared accounts. */
export const AiAgentsTable = memo(
  ({
    rows,
    topDetections,
    sessionsState = 'ready',
    loading,
    alertsUnavailable,
    unsanctionedWatchlistId,
    storeInstalled = true,
    storeHasAgents = true,
    approvedLists,
    onOpenAgent,
    initialPageSize = 25,
    'data-test-subj': dataTestSubj = AI_AGENTS_TABLE_TEST_ID,
  }: AiAgentsTableProps) => {
    const watchlistLookup = useWatchlistLookup();
    const columns = useMemo<Array<EuiBasicTableColumn<AgentInventoryRow>>>(() => {
      const allColumns: Array<EuiBasicTableColumn<AgentInventoryRow>> = [
        {
          name: '',
          width: '40px',
          render: (row: AgentInventoryRow) => (
            <EuiToolTip content={OPEN_FLYOUT} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="maximize"
                aria-label={OPEN_FLYOUT}
                onClick={(event: React.MouseEvent) => {
                  event.stopPropagation();
                  onOpenAgent(row);
                }}
                data-test-subj="aiAgentsTableOpenFlyout"
              />
            </EuiToolTip>
          ),
        },
        {
          field: 'agentName',
          name: COLUMN_AGENT,
          width: '22%',
          truncateText: true,
          sortable: true,
          render: (agentName: string, row: AgentInventoryRow) => {
            const badges = [
              topDetections?.get(row.entityId) && (
                <TopDetectionBadge
                  key="detection"
                  {...(topDetections.get(row.entityId) as TopDetection)}
                />
              ),
              !topDetections?.get(row.entityId) && hasSuspiciousActivity(row) && (
                <SuspiciousActivityBadge
                  key="suspicious"
                  count={row.recentSevereAlertCount}
                  data-test-subj="aiAgentsTableSuspiciousActivityBadge"
                />
              ),
              approvedLists && getRowApproval(row, approvedLists).notApproved && (
                <NotApprovedBadge
                  key="notApproved"
                  data-test-subj="aiAgentsTableNotApprovedBadge"
                />
              ),
              approvedLists && getRowApproval(row, approvedLists).personalAccount && (
                <PersonalAccountBadge
                  key="personalAccount"
                  data-test-subj="aiAgentsTablePersonalAccountBadge"
                />
              ),
              !approvedLists && isUnsanctioned(row, unsanctionedWatchlistId) && (
                <UnsanctionedBadge
                  key="unsanctioned"
                  data-test-subj="aiAgentsTableUnsanctionedBadge"
                />
              ),
              runsUnattended(row) && (
                <UnattendedBadge key="unattended" data-test-subj="aiAgentsTableUnattendedBadge" />
              ),
            ].filter(Boolean);
            return (
              <EuiFlexGroup
                direction="column"
                gutterSize="xs"
                responsive={false}
                css={{ minWidth: 0, padding: '4px 0' }}
              >
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
                    <EuiFlexItem grow={false}>
                      <EuiIcon type={getAgentIconType(agentName)} aria-hidden={true} />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false} className="eui-textNoWrap">
                      <strong>{getAgentDisplayName(agentName)}</strong>
                    </EuiFlexItem>
                    <PersonText accounts={row.accounts} />
                  </EuiFlexGroup>
                </EuiFlexItem>
                {storeInstalled && row.accounts[0] && !row.accounts[0].hasAccountRow && (
                  <EuiFlexItem grow={false}>
                    <EuiText
                      size="xs"
                      color="subdued"
                      data-test-subj="aiAgentsTableReportedByDefend"
                    >
                      {LINK_REPORTED_BY_DEFEND}
                    </EuiText>
                  </EuiFlexItem>
                )}
                {badges.length > 0 && (
                  <EuiFlexItem grow={false}>
                    <EuiFlexGroup gutterSize="xs" responsive={false} wrap>
                      {badges.map((badge, index) => (
                        <EuiFlexItem key={index} grow={false}>
                          {badge}
                        </EuiFlexItem>
                      ))}
                    </EuiFlexGroup>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            );
          },
        },
        {
          name: COLUMN_SEEN_BY,
          width: '20%',
          truncateText: true,
          render: (row: AgentInventoryRow) => <SeenByCell row={row} />,
        },
        {
          name: COLUMN_MACHINES,
          width: '8%',
          truncateText: true,
          sortable: (row: AgentInventoryRow) => getMachines(row).length,
          render: (row: AgentInventoryRow) => {
            const machines = getMachines(row);
            if (machines.length === 0) {
              return (
                <EmptyReason
                  text={getNoMachinesReason(row)}
                  data-test-subj="aiAgentsTableNoMachines"
                />
              );
            }
            const criticality =
              machines.length === 1 ? row.storeContext?.hostCriticality : undefined;
            return (
              <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={machines.map((m) => m.hostName ?? m.hostId).join(', ')}>
                    <EuiText size="s" tabIndex={0} data-test-subj="aiAgentsTableMachines">
                      {machines.length}
                    </EuiText>
                  </EuiToolTip>
                </EuiFlexItem>
                {criticality && criticality !== 'unassigned' && (
                  <EuiFlexItem grow={false}>
                    <CriticalityDot level={criticality} />
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            );
          },
        },
        {
          field: 'lastSeen',
          name: COLUMN_LAST_SEEN,
          width: '9%',
          truncateText: true,
          sortable: true,
          render: (_value: string | undefined, row: AgentInventoryRow) => {
            const value = getLastSeen(row);
            return value ? (
              <span className="eui-textNoWrap">
                <FormattedRelativePreferenceDate
                  value={value}
                  relativeThresholdInHrs={LAST_SEEN_RELATIVE_HOURS}
                />
              </span>
            ) : (
              <EmptyReason text={NO_LAST_SEEN_REASON} />
            );
          },
        },
        {
          field: 'sessionStats',
          name: COLUMN_SESSIONS,
          width: '8%',
          truncateText: true,
          nameTooltip: { content: COLUMN_SESSIONS_TOOLTIP },
          sortable: getSessionsSortValue,
          render: (_summary: AgentSessionStats | undefined, row: AgentInventoryRow) => (
            <SessionsCell row={row} sessionsState={sessionsState} />
          ),
        },
        {
          field: 'alertCount',
          name: COLUMN_ALERTS,
          width: '7%',
          truncateText: true,
          sortable: true,
          render: (count: number) =>
            alertsUnavailable ? (
              <EmptyReason text={ALERTS_UNREADABLE_REASON} />
            ) : (
              <span data-test-subj="aiAgentsTableAlertCount">{count}</span>
            ),
        },
        {
          field: 'watchlistIds',
          name: COLUMN_WATCHLISTS,
          width: '9%',
          truncateText: true,
          render: (watchlistIds: readonly string[]) =>
            watchlistIds.length === 0 ? (
              <EmptyReason text={NO_WATCHLISTS_REASON} />
            ) : (
              <TruncatedBadgeList
                values={watchlistLookup(watchlistIds).map(({ name }) => name)}
                overflowTooltipTitle={WATCHLISTS_OVERFLOW_TITLE}
                showValueTooltip
                textSize="xs"
                data-test-subj="aiAgentsTableWatchlists"
              />
            ),
        },
        {
          field: 'riskScore',
          name: COLUMN_AGENT_RISK,
          width: '10%',
          nameTooltip: { content: COLUMN_AGENT_RISK_TOOLTIP },
          sortable: getAgentRiskSortValue,
          render: (score: number | undefined) =>
            score == null ? (
              <EmptyReason text={NO_RISK_REASON} />
            ) : (
              <RiskScoreCell riskScore={score} />
            ),
        },
      ];
      // The watchlists and the agent's risk are Entity Store's. Without the store they would be empty columns.
      return storeHasAgents
        ? allColumns
        : allColumns.filter(
            (column) =>
              !(
                'field' in column &&
                (column.field === 'watchlistIds' || column.field === 'riskScore')
              )
          );
    }, [
      alertsUnavailable,
      approvedLists,
      onOpenAgent,
      sessionsState,
      storeHasAgents,
      storeInstalled,
      topDetections,
      unsanctionedWatchlistId,
      watchlistLookup,
    ]);

    const items = useMemo(() => [...rows], [rows]);

    return (
      <EuiInMemoryTable<AgentInventoryRow>
        items={items}
        columns={columns}
        loading={loading}
        sorting={{ sort: { field: storeHasAgents ? 'riskScore' : 'lastSeen', direction: 'desc' } }}
        pagination={{ initialPageSize, pageSizeOptions: [10, 25, 50, 100] }}
        rowProps={(row) => ({
          onClick: () => onOpenAgent(row),
          'data-test-subj': `aiAgentsTableRow-${row.entityId}`,
        })}
        tableLayout="fixed"
        data-test-subj={dataTestSubj}
        tableCaption={COLUMN_AGENT}
      />
    );
  }
);
AiAgentsTable.displayName = 'AiAgentsTable';

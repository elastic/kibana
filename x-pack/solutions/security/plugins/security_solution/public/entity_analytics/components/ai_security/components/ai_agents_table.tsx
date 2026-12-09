/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiInMemoryTable,
  EuiLink,
  EuiText,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import { AI_SECURITY_SCOPE_ID } from '../constants';
import { RiskScoreCell } from '../../home/entities_table/risk_score_cell';
import type { ApprovedLists } from '../../../../../common/entity_analytics/ai_security/approved/approval';
import type { AgentGroupRow } from '../types';
import type { FindingSummary } from '../sessions/policy_finding_counts';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { getAgentDisplayName } from '../utils';
import { getKindCounts } from '../sessions/agent_groups';
import type { TopDetection } from '../sessions/build_detections';
import { getRowApproval, hasSuspiciousActivity, runsUnattended } from './agent_filters';
import { getAgentIconType } from './agent_logo';
import { getShortRuleName } from './detection_badge';
import type { TopAlert } from '../inventory/inventory_rows';
import { useRiskSeverityColors } from '../../../../common/utils/risk_color_palette';
import { EmptyReason } from './empty_reason';
import { SeenByCell } from './seen_by_cell';
import {
  MockBadge,
  NotApprovedBadge,
  PersonalAccountBadge,
  SuspiciousActivityBadge,
  UnattendedBadge,
} from './agent_status_badges';
import {
  ALERTS_UNREADABLE_REASON,
  COLUMN_ASSET,
  COLUMN_ALERTS,
  COLUMN_ALERT_OR_POLICY,
  COLUMN_POLICY_FINDINGS,
  CELL_ALERT,
  CELL_POLICY,
  COLUMN_LAST_SEEN,
  COLUMN_PERSON,
  COLUMN_PERSON_RISK,
  COLUMN_PERSON_RISK_TOOLTIP,
  COLUMN_SEEN_BY,
  COLUMN_SESSIONS,
  COLUMN_SESSIONS_TOOLTIP,
  NO_LAST_SEEN_REASON,
  NO_PERSON_REASON,
  NO_PERSON_WHY,
  OPEN_ASSET,
  SESSION_KIND_COUNT,
} from '../translations';

export const AI_AGENTS_TABLE_TEST_ID = 'aiAgentsTable';

const LAST_SEEN_RELATIVE_HOURS = 24 * 7;

/** The account as the source recorded it, which the second line of the first column shows. */
export const getRecordedAccount = (row: AgentGroupRow): string =>
  row.kind === 'account' ? (row.accountEmail ?? '') : getGroupLabel(row);

/** What names the grouping next to its tool: the account, the OS user and machine, or the vendor's agent ID. */
export const getGroupLabel = (row: AgentGroupRow): string =>
  row.kind === 'hosted'
    ? (row.agentId ?? '')
    : row.kind === 'account'
      ? (row.person?.name ?? row.accountEmail ?? '')
      : `${row.userName ?? ''}@${row.hostName ?? row.hostId ?? ''}`;

const SUBTITLE_ON = ` ${i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.agentsTable.subtitleOn',
  { defaultMessage: 'on' }
)} `;

/**
 * What tells this agent from the same tool elsewhere, as words: the user on a machine for an install, the person or
 * account for an account, the vendor's agent ID for a hosted agent.
 */
export const getGroupSubtitle = (row: AgentGroupRow): string => {
  if (row.kind !== 'install') return getGroupLabel(row);
  const machine = row.hostName ?? row.hostId;
  return [row.userName, machine].filter(Boolean).join(SUBTITLE_ON);
};

/** The title every flyout for an agent has, in its menu and its header: the tool and what tells it apart. */
export const getAgentFlyoutTitle = (row: AgentGroupRow): string =>
  [getAgentDisplayName(row.toolName), getGroupSubtitle(row)].filter(Boolean).join(' · ');

/** One line of the "Alert or policy" cell: which it is in a fixed column, the severity dot and the name, whole in the tooltip. */
const DetectionLine = ({
  label,
  name,
  severity,
  onOpen,
  'data-test-subj': dataTestSubj,
}: {
  label: string;
  name: string;
  severity?: string;
  onOpen?: () => void;
  'data-test-subj': string;
}) => {
  const colors = useRiskSeverityColors();
  const key = severity?.toLowerCase() as keyof typeof colors | undefined;
  const text = (
    <span css={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' }}>
      <span
        aria-hidden
        css={{
          flexShrink: 0,
          inlineSize: 8,
          blockSize: 8,
          borderRadius: '50%',
          background: (key && colors[key]) || 'gray',
        }}
      />
      <span className="eui-textTruncate" css={{ fontSize: 12, lineHeight: '20px' }}>
        {name}
      </span>
    </span>
  );
  return (
    <div
      css={{ display: 'grid', gridTemplateColumns: '3.25rem minmax(0, 1fr)', alignItems: 'center' }}
      data-test-subj={dataTestSubj}
    >
      <EuiText size="xs" color="subdued">
        {label}
      </EuiText>
      <EuiToolTip content={name} anchorProps={{ css: { minWidth: 0 } }}>
        {onOpen ? (
          <EuiLink
            color="text"
            onClick={(event: React.MouseEvent) => {
              event.stopPropagation();
              onOpen();
            }}
            css={{
              minWidth: 0,
              maxWidth: '100%',
              textAlign: 'left',
              fontWeight: 'normal',
              textDecoration: 'none',
              '&:hover': { textDecoration: 'underline' },
            }}
          >
            {text}
          </EuiLink>
        ) : (
          <span tabIndex={0} css={{ minWidth: 0 }}>
            {text}
          </span>
        )}
      </EuiToolTip>
    </div>
  );
};

export interface AiAgentsTableProps {
  readonly rows: readonly AgentGroupRow[];
  /** The most severe open detection of each row, by row key. */
  readonly topDetections?: ReadonlyMap<string, TopDetection>;
  /** The open alert of each row a cell names, as a lead names it, by row key. */
  readonly topAlerts?: ReadonlyMap<string, TopAlert>;
  readonly loading: boolean;
  readonly alertsUnavailable: boolean;
  /** Entity Store is installed. Without it the person columns have nothing to show, so they are left out. */
  readonly storeInstalled?: boolean;
  /** The approved lists, once set up. They give the Not approved and Personal account badges. */
  readonly approvedLists?: ApprovedLists;
  /** Policy findings in the sessions of each row, by row key. */
  readonly findingsByRow?: ReadonlyMap<string, FindingSummary>;
  /** Opens the action a finding is on. */
  readonly onOpenFinding?: (finding: PolicyFinding) => void;
  readonly onOpenGroup: (row: AgentGroupRow) => void;
  readonly initialPageSize?: number;
  readonly 'data-test-subj'?: string;
}

/** One row per grouping. A count of sessions is never a sum of different kinds. */
export const AiAgentsTable = memo(
  ({
    rows,
    topDetections,
    topAlerts,
    loading,
    alertsUnavailable,
    storeInstalled = false,
    approvedLists,
    findingsByRow,
    onOpenFinding,
    onOpenGroup,
    initialPageSize = 25,
    'data-test-subj': dataTestSubj = AI_AGENTS_TABLE_TEST_ID,
  }: AiAgentsTableProps) => {
    const { openUserFlyout } = useFlyoutApi();
    const columns = useMemo<Array<EuiBasicTableColumn<AgentGroupRow>>>(() => {
      const base: Array<EuiBasicTableColumn<AgentGroupRow>> = [
        {
          name: '',
          width: '40px',
          render: (row: AgentGroupRow) => (
            <EuiToolTip content={OPEN_ASSET} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="maximize"
                aria-label={OPEN_ASSET}
                onClick={(event: React.MouseEvent) => {
                  event.stopPropagation();
                  onOpenGroup(row);
                }}
                data-test-subj="aiAgentsTableOpenSessions"
              />
            </EuiToolTip>
          ),
        },
        {
          field: 'toolName',
          name: COLUMN_ASSET,
          width: '22%',
          sortable: true,
          render: (toolName: string, row: AgentGroupRow) => {
            const approval = getRowApproval(row, approvedLists);
            const badges = [
              approvedLists && approval.notApproved && (
                <NotApprovedBadge
                  key="notApproved"
                  data-test-subj="aiAgentsTableNotApprovedBadge"
                />
              ),
              approvedLists && approval.personalAccount && (
                <PersonalAccountBadge
                  key="personalAccount"
                  data-test-subj="aiAgentsTablePersonalAccountBadge"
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
                      <EuiIcon type={getAgentIconType(toolName)} aria-hidden={true} />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false} className="eui-textNoWrap">
                      <strong>{getAgentDisplayName(toolName)}</strong>
                    </EuiFlexItem>
                    {row.mockOnly && (
                      <EuiFlexItem grow={false}>
                        <MockBadge />
                      </EuiFlexItem>
                    )}
                  </EuiFlexGroup>
                  {/* The account as the source recorded it, under the tool: the person is in their own column. */}
                  <EuiText
                    size="xs"
                    color="subdued"
                    css={{ paddingLeft: 24 }}
                    className="eui-textBreakAll"
                    data-test-subj="aiAgentsTableLabel"
                  >
                    {getRecordedAccount(row)}
                  </EuiText>
                </EuiFlexItem>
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
          name: COLUMN_ALERT_OR_POLICY,
          width: '26%',
          render: (row: AgentGroupRow) => {
            const top = topDetections?.get(row.key);
            const findings = findingsByRow?.get(row.key);
            if (!top && !findings && !hasSuspiciousActivity(row)) {
              return <span>{'-'}</span>;
            }
            return (
              <EuiFlexGroup
                direction="column"
                gutterSize="xs"
                responsive={false}
                css={{ minWidth: 0 }}
              >
                {top && (
                  <EuiFlexItem grow={false} css={{ minWidth: 0, maxWidth: '100%' }}>
                    <DetectionLine
                      label={CELL_ALERT}
                      name={topAlerts?.get(row.key)?.name ?? getShortRuleName(top.rule)}
                      severity={topAlerts?.get(row.key)?.severity ?? top.severity}
                      data-test-subj="aiAgentsTableTopDetection"
                    />
                  </EuiFlexItem>
                )}
                {!top && hasSuspiciousActivity(row) && (
                  <EuiFlexItem grow={false} css={{ minWidth: 0, maxWidth: '100%' }}>
                    <SuspiciousActivityBadge
                      count={row.recentSevereAlerts}
                      data-test-subj="aiAgentsTableSuspiciousActivityBadge"
                    />
                  </EuiFlexItem>
                )}
                {findings && (
                  <EuiFlexItem grow={false} css={{ minWidth: 0, maxWidth: '100%' }}>
                    <DetectionLine
                      label={CELL_POLICY}
                      name={getPolicy(findings.top.policyId)?.name ?? findings.top.policyId}
                      severity={getPolicy(findings.top.policyId)?.severity}
                      onOpen={() => onOpenFinding?.(findings.top)}
                      data-test-subj="aiAgentsTablePolicyFinding"
                    />
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            );
          },
        },
        {
          field: 'openAlerts',
          name: COLUMN_ALERTS,
          width: '112px',
          align: 'right',
          sortable: true,
          render: (count: number) =>
            alertsUnavailable ? (
              <EmptyReason text={ALERTS_UNREADABLE_REASON} />
            ) : (
              <span data-test-subj="aiAgentsTableAlertCount">{count}</span>
            ),
        },
        {
          name: COLUMN_POLICY_FINDINGS,
          width: '120px',
          align: 'right',
          sortable: (row: AgentGroupRow) => findingsByRow?.get(row.key)?.count ?? 0,
          render: (row: AgentGroupRow) => {
            const count = findingsByRow?.get(row.key)?.count ?? 0;
            return (
              <EuiText
                size="s"
                color={count === 0 ? 'subdued' : undefined}
                data-test-subj="aiAgentsTablePolicyFindingCount"
              >
                {count}
              </EuiText>
            );
          },
        },
        {
          name: COLUMN_SEEN_BY,
          width: '13%',
          truncateText: true,
          render: (row: AgentGroupRow) => <SeenByCell row={row} />,
        },
        {
          name: COLUMN_SESSIONS,
          width: '12%',
          nameTooltip: { content: COLUMN_SESSIONS_TOOLTIP },
          render: (row: AgentGroupRow) => (
            <EuiFlexGroup
              direction="column"
              gutterSize="none"
              data-test-subj="aiAgentsTableSessions"
            >
              {getKindCounts(row.counts).map(({ kind, count }) => (
                <EuiFlexItem key={kind} grow={false}>
                  <EuiText size="s">{SESSION_KIND_COUNT(kind, count)}</EuiText>
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          ),
        },
        {
          field: 'lastSeen',
          name: COLUMN_LAST_SEEN,
          width: '104px',
          sortable: true,
          render: (value: string | undefined) =>
            value ? (
              <span className="eui-textNoWrap">
                <FormattedRelativePreferenceDate
                  value={value}
                  relativeThresholdInHrs={LAST_SEEN_RELATIVE_HOURS}
                />
              </span>
            ) : (
              <EmptyReason text={NO_LAST_SEEN_REASON} />
            ),
        },
      ];
      // The person and their risk are Entity Store's. Without the store they would be empty columns.
      const store: Array<EuiBasicTableColumn<AgentGroupRow>> = storeInstalled
        ? [
            {
              name: COLUMN_PERSON,
              width: '13%',
              render: (row: AgentGroupRow) =>
                row.kind !== 'account' ? (
                  <span>{'-'}</span>
                ) : row.person ? (
                  <EuiLink
                    onClick={(event: React.MouseEvent) => {
                      event.stopPropagation();
                      openUserFlyout({
                        userName: row.person?.name ?? '',
                        entityId: row.person?.entityId,
                        // The group view holds the person's risk, which comes from every account linked to them.
                        mode: 'resolved',
                        scopeId: AI_SECURITY_SCOPE_ID,
                      });
                    }}
                    data-test-subj="aiAgentsTablePerson"
                  >
                    {row.person.name}
                  </EuiLink>
                ) : (
                  <EuiToolTip content={NO_PERSON_WHY} display="block">
                    <span tabIndex={0} data-test-subj="aiAgentsTableNoPerson">
                      {NO_PERSON_REASON}
                    </span>
                  </EuiToolTip>
                ),
            },
            {
              field: 'personRisk',
              name: COLUMN_PERSON_RISK,
              width: '140px',
              align: 'right',
              nameTooltip: { content: COLUMN_PERSON_RISK_TOOLTIP },
              sortable: ({ personRisk }: AgentGroupRow) => personRisk?.score ?? -1,
              render: (_risk: unknown, row: AgentGroupRow) =>
                row.personRisk ? (
                  <RiskScoreCell riskScore={row.personRisk.score} />
                ) : (
                  <span>{'-'}</span>
                ),
            },
          ]
        : [];
      return [...base, ...store];
    }, [
      alertsUnavailable,
      approvedLists,
      findingsByRow,
      onOpenFinding,
      onOpenGroup,
      openUserFlyout,
      storeInstalled,
      topAlerts,
      topDetections,
    ]);

    // The rows are in last-seen order, newest first, with the rows labelled Mock data after every real one. The table
    // opens sorted by open alerts, most first, and the sort is stable, so rows with the same count keep this order: more
    // policy findings first, then last seen. Where
    // alerts can't be read it opens in this order with no sort shown. A column the person picks is a plain sort on it.
    const items = useMemo(
      () =>
        [...rows].sort(
          (a, b) =>
            Number(!!a.mockOnly) - Number(!!b.mockOnly) ||
            (findingsByRow?.get(b.key)?.count ?? 0) - (findingsByRow?.get(a.key)?.count ?? 0) ||
            (Date.parse(b.lastSeen ?? '') || 0) - (Date.parse(a.lastSeen ?? '') || 0)
        ),
      [rows, findingsByRow]
    );

    return (
      <EuiInMemoryTable<AgentGroupRow>
        items={items}
        columns={columns}
        loading={loading}
        sorting={alertsUnavailable ? true : { sort: { field: 'openAlerts', direction: 'desc' } }}
        pagination={{ initialPageSize, pageSizeOptions: [10, 25, 50, 100] }}
        rowProps={(row) => ({
          onClick: () => onOpenGroup(row),
          'data-test-subj': `aiAgentsTableRow-${row.key}`,
        })}
        tableLayout="fixed"
        // No cell draws over its neighbour: a cell clips what it can't wrap, and a narrow page scrolls the table
        // sideways before any column gets narrower than its header.
        css={{
          overflowX: 'auto',
          '& table': { minWidth: storeInstalled ? 1360 : 1120 },
          '& .euiTableCellContent': { minWidth: 0, overflow: 'hidden' },
        }}
        data-test-subj={dataTestSubj}
        tableCaption={COLUMN_ASSET}
      />
    );
  }
);
AiAgentsTable.displayName = 'AiAgentsTable';

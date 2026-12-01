/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiInMemoryTable,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiText,
  EuiTitle,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { getEmptyTagValue } from '../../../../common/components/empty_value';
import { RISK_SEVERITY_COLOUR } from '../../../common/utils';
import { RiskScoreCell } from '../../home/entities_table/risk_score_cell';
import { TruncatedBadgeList } from '../../../../flyout_v2/entity/shared/components/entity_source_value';
import { getAgentIconType } from '../components/agent_logo';
import { useWatchlistLookup } from '../hooks/use_watchlist_lookup';
import { getAgentDisplayName } from '../utils';
import {
  COLUMN_AI_TOOLS,
  COLUMN_LAST_ACTIVE,
  COLUMN_PERSON,
  COLUMN_PERSON_AGENTS,
  COLUMN_PERSON_AGENTS_TOOLTIP,
  COLUMN_PERSON_RISK,
  COLUMN_PERSON_RISK_TOOLTIP,
  COLUMN_PERSON_SESSIONS_TOOLTIP,
  COLUMN_SESSIONS,
  COLUMN_WATCHLISTS,
  PERSON_AGENT_SESSIONS,
  PERSON_COLLAPSE_SESSIONS,
  PERSON_EXPAND_SESSIONS,
  PERSON_NO_USER_RECORD,
  PERSON_NO_USER_RECORD_TOOLTIP,
  PERSON_OPEN_USER,
  PERSON_SESSION_PROMPT,
  PERSON_SESSION_PROMPTS,
  PERSON_SESSION_STARTED,
  PERSON_SESSION_TOOL_CALLS,
  PERSON_SESSION_TOOLS,
  PERSON_SESSIONS_EMPTY,
  PERSON_SESSIONS_ERROR,
  PERSON_SESSIONS_TITLE,
  PERSON_TOOL_FROM_AGENT,
  PERSON_TOOL_FROM_AUDIT_LOG,
  PERSON_TOOL_FROM_TELEMETRY,
  PERSON_AGENT_RISK_TOOLTIP,
  PERSON_VIEW_AGENTS,
  WATCHLISTS_OVERFLOW_TITLE,
} from '../translations';
import type { PersonRow, PersonSession, PersonTool, PersonToolSource } from './types';
import { usePersonSessions } from './use_people';

export const PEOPLE_TABLE_TEST_ID = 'aiSecurityPeopleTable';

const LAST_ACTIVE_RELATIVE_HOURS = 24 * 7;

const TOOL_SOURCE_LABELS: Readonly<Record<PersonToolSource, string>> = {
  telemetry: PERSON_TOOL_FROM_TELEMETRY,
  audit_log: PERSON_TOOL_FROM_AUDIT_LOG,
  agent: PERSON_TOOL_FROM_AGENT,
};

const ToolsCell = ({ tools }: { tools: readonly PersonTool[] }) => (
  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
    {tools.map(({ name, sources }) => (
      <EuiFlexItem grow={false} key={name}>
        <EuiToolTip content={sources.map((source) => TOOL_SOURCE_LABELS[source]).join('. ')}>
          <EuiFlexGroup
            gutterSize="xs"
            alignItems="center"
            responsive={false}
            tabIndex={0}
            data-test-subj={`aiSecurityPeopleTool-${name}`}
          >
            <EuiFlexItem grow={false}>
              <EuiIcon type={getAgentIconType(name)} aria-hidden={true} />
            </EuiFlexItem>
            <EuiFlexItem grow={false} className="eui-textNoWrap">
              {getAgentDisplayName(name)}
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiToolTip>
      </EuiFlexItem>
    ))}
  </EuiFlexGroup>
);

const SESSION_COLUMNS: Array<EuiBasicTableColumn<PersonSession>> = [
  {
    field: 'startedAt',
    name: PERSON_SESSION_STARTED,
    width: '176px',
    render: (value: string | undefined) =>
      value ? (
        <FormattedRelativePreferenceDate value={value} relativeThresholdInHrs={24} />
      ) : (
        getEmptyTagValue()
      ),
  },
  { field: 'prompts', name: PERSON_SESSION_PROMPTS, width: '88px' },
  { field: 'toolCalls', name: PERSON_SESSION_TOOL_CALLS, width: '96px' },
  {
    field: 'tools',
    name: PERSON_SESSION_TOOLS,
    width: '20%',
    render: (tools: readonly string[]) =>
      tools.length > 0 ? tools.join(', ') : getEmptyTagValue(),
  },
  {
    field: 'samplePrompt',
    name: PERSON_SESSION_PROMPT,
    truncateText: { lines: 2 },
    render: (prompt: string | undefined) => prompt ?? getEmptyTagValue(),
  },
];

/** A person's Claude Code sessions, read from telemetry when their row is expanded. */
const PersonSessions = ({ emails }: { emails: readonly string[] }) => {
  const { data, isLoading, isError } = usePersonSessions(emails);
  if (isLoading) return <EuiLoadingSpinner size="m" />;
  if (isError) return <KbnDangerCallout announceOnMount size="s" title={PERSON_SESSIONS_ERROR} />;
  return (
    <EuiPanel color="subdued" paddingSize="m" data-test-subj="aiSecurityPersonSessions">
      <EuiTitle size="xxs">
        <h5>{PERSON_SESSIONS_TITLE}</h5>
      </EuiTitle>
      <EuiBasicTable<PersonSession>
        items={data ?? []}
        columns={SESSION_COLUMNS}
        noItemsMessage={PERSON_SESSIONS_EMPTY}
        tableCaption={PERSON_SESSIONS_TITLE}
        tableLayout="fixed"
        compressed
      />
    </EuiPanel>
  );
};

export interface PeopleTableProps {
  readonly rows: readonly PersonRow[];
  readonly loading: boolean;
  readonly onOpenPerson: (row: PersonRow) => void;
  readonly onViewAgents: (row: PersonRow) => void;
}

/**
 * One row per person. Sessions and Agents show only when some person has them, so a space with no
 * telemetry or no agents doesn't get a column of empty cells.
 */
export const PeopleTable = memo(
  ({ rows, loading, onOpenPerson, onViewAgents }: PeopleTableProps) => {
    const watchlistLookup = useWatchlistLookup();
    const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(new Set());
    const toggleExpanded = useCallback(
      (key: string) =>
        setExpandedKeys((current) => {
          const next = new Set(current);
          if (!next.delete(key)) next.add(key);
          return next;
        }),
      []
    );
    const hasTelemetrySessions = rows.some((row) => row.telemetrySessions !== undefined);
    const hasAgents = rows.some((row) => row.agentCount > 0);

    const columns = useMemo<Array<EuiBasicTableColumn<PersonRow>>>(
      () => [
        ...(hasTelemetrySessions
          ? [
              {
                name: '',
                width: '40px',
                isExpander: true,
                render: (row: PersonRow) => {
                  if (row.telemetrySessions === undefined) return null;
                  const label = expandedKeys.has(row.key)
                    ? PERSON_COLLAPSE_SESSIONS
                    : PERSON_EXPAND_SESSIONS;
                  return (
                    <EuiToolTip content={label} disableScreenReaderOutput>
                      <EuiButtonIcon
                        iconType={
                          expandedKeys.has(row.key) ? 'chevronSingleDown' : 'chevronSingleRight'
                        }
                        aria-label={label}
                        aria-expanded={expandedKeys.has(row.key)}
                        onClick={() => toggleExpanded(row.key)}
                        data-test-subj="aiSecurityPeopleExpand"
                      />
                    </EuiToolTip>
                  );
                },
              } as EuiBasicTableColumn<PersonRow>,
            ]
          : []),
        {
          field: 'name',
          name: COLUMN_PERSON,
          sortable: true,
          render: (name: string, row: PersonRow) => (
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
              <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
                {row.entityId ? (
                  <EuiToolTip content={row.emails.join(', ') || PERSON_OPEN_USER}>
                    <EuiLink
                      onClick={() => onOpenPerson(row)}
                      className="eui-textTruncate"
                      data-test-subj="aiSecurityPeopleOpenUser"
                    >
                      {name}
                    </EuiLink>
                  </EuiToolTip>
                ) : (
                  <EuiText size="s" className="eui-textTruncate" title={name}>
                    {name}
                  </EuiText>
                )}
              </EuiFlexItem>
              {!row.entityId && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={PERSON_NO_USER_RECORD_TOOLTIP}>
                    <EuiBadge
                      color="hollow"
                      tabIndex={0}
                      data-test-subj="aiSecurityPeopleNoUserRecord"
                    >
                      {PERSON_NO_USER_RECORD}
                    </EuiBadge>
                  </EuiToolTip>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          ),
        },
        {
          field: 'tools',
          name: COLUMN_AI_TOOLS,
          width: '232px',
          render: (tools: readonly PersonTool[]) => <ToolsCell tools={tools} />,
        },
        ...(hasTelemetrySessions
          ? [
              {
                field: 'telemetrySessions',
                name: COLUMN_SESSIONS,
                nameTooltip: { content: COLUMN_PERSON_SESSIONS_TOOLTIP },
                sortable: ({ telemetrySessions }: PersonRow) => telemetrySessions ?? -1,
                width: '152px',
                render: (sessions: number | undefined) => (
                  <span data-test-subj="aiSecurityPeopleSessions">
                    {sessions ?? getEmptyTagValue()}
                  </span>
                ),
              } as EuiBasicTableColumn<PersonRow>,
            ]
          : []),
        {
          field: 'lastActive',
          name: COLUMN_LAST_ACTIVE,
          sortable: true,
          width: '136px',
          render: (value: string | undefined) =>
            value ? (
              <span className="eui-textNoWrap">
                <FormattedRelativePreferenceDate
                  value={value}
                  relativeThresholdInHrs={LAST_ACTIVE_RELATIVE_HOURS}
                />
              </span>
            ) : (
              getEmptyTagValue()
            ),
        },
        ...(hasAgents
          ? [
              {
                field: 'agentCount',
                name: COLUMN_PERSON_AGENTS,
                nameTooltip: { content: COLUMN_PERSON_AGENTS_TOOLTIP },
                sortable: true,
                width: '320px',
                render: (count: number, row: PersonRow) =>
                  count > 0 ? (
                    <EuiFlexGroup
                      gutterSize="xs"
                      alignItems="center"
                      responsive={false}
                      wrap={true}
                    >
                      <EuiFlexItem grow={false}>
                        <EuiToolTip
                          content={
                            row.agentSessions === undefined
                              ? PERSON_VIEW_AGENTS
                              : PERSON_AGENT_SESSIONS(row.agentSessions)
                          }
                        >
                          <EuiLink
                            onClick={() => onViewAgents(row)}
                            data-test-subj="aiSecurityPeopleAgents"
                          >
                            {count}
                          </EuiLink>
                        </EuiToolTip>
                      </EuiFlexItem>
                      {row.agents.map((agent) => (
                        <EuiFlexItem grow={false} key={agent.entityId}>
                          <EuiToolTip content={PERSON_AGENT_RISK_TOOLTIP}>
                            <EuiBadge
                              color={
                                agent.riskLevel ? RISK_SEVERITY_COLOUR[agent.riskLevel] : 'hollow'
                              }
                              tabIndex={0}
                              data-test-subj="aiSecurityPeopleAgentScore"
                            >
                              {`${getAgentDisplayName(agent.agentName)} ${
                                agent.riskScore === undefined ? '-' : agent.riskScore.toFixed(0)
                              }`}
                            </EuiBadge>
                          </EuiToolTip>
                        </EuiFlexItem>
                      ))}
                    </EuiFlexGroup>
                  ) : (
                    <span data-test-subj="aiSecurityPeopleAgents">{getEmptyTagValue()}</span>
                  ),
              } as EuiBasicTableColumn<PersonRow>,
            ]
          : []),
        {
          field: 'watchlistIds',
          name: COLUMN_WATCHLISTS,
          width: '18%',
          render: (watchlistIds: readonly string[]) => (
            <TruncatedBadgeList
              values={watchlistLookup(watchlistIds).map(({ name }) => name)}
              overflowTooltipTitle={WATCHLISTS_OVERFLOW_TITLE}
              showValueTooltip
              textSize="xs"
              data-test-subj="aiSecurityPeopleWatchlists"
            />
          ),
        },
        {
          field: 'riskScore',
          name: COLUMN_PERSON_RISK,
          nameTooltip: { content: COLUMN_PERSON_RISK_TOOLTIP },
          sortable: ({ riskScore }: PersonRow) => riskScore ?? -1,
          width: '104px',
          render: (score: number | undefined) => <RiskScoreCell riskScore={score} />,
        },
      ],
      [
        expandedKeys,
        hasAgents,
        hasTelemetrySessions,
        onOpenPerson,
        onViewAgents,
        toggleExpanded,
        watchlistLookup,
      ]
    );

    const items = useMemo(() => [...rows], [rows]);
    const expandedRows = useMemo(
      () =>
        Object.fromEntries(
          rows
            .filter((row) => expandedKeys.has(row.key))
            .map((row) => [row.key, <PersonSessions emails={row.emails} />])
        ),
      [rows, expandedKeys]
    );

    return (
      <EuiInMemoryTable<PersonRow>
        items={items}
        itemId="key"
        columns={columns}
        loading={loading}
        itemIdToExpandedRowMap={expandedRows}
        sorting={{ sort: { field: 'lastActive', direction: 'desc' } }}
        pagination={{ initialPageSize: 25, pageSizeOptions: [10, 25, 50, 100] }}
        rowProps={(row) => ({ 'data-test-subj': `aiSecurityPeopleRow-${row.key}` })}
        tableLayout="fixed"
        data-test-subj={PEOPLE_TABLE_TEST_ID}
        tableCaption={COLUMN_PERSON}
      />
    );
  }
);
PeopleTable.displayName = 'PeopleTable';

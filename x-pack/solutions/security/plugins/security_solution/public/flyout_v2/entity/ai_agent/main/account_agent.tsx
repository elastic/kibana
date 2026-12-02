/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useMemo } from 'react';
import {
  EuiBasicTable,
  EuiButtonEmpty,
  EuiDescriptionList,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { AgentSources } from '../../../../entity_analytics/components/ai_security/components/seen_by_cell';
import { useAiAgentsInventory } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agents';
import {
  useAgentSessionRecords,
  useSessionsEnabled,
} from '../../../../entity_analytics/components/ai_security/hooks/use_session_summaries';
import { getSessionsState } from '../../../../entity_analytics/components/ai_security/sessions/sessions_state';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import { getAgentDisplayName } from '../../../../entity_analytics/components/ai_security/utils';
import { useFlyoutApi } from '../../../use_flyout_api';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import type { RiskSeverity } from '../../../../../common/search_strategy';
import { RiskLevelBadge } from '../../shared/components/risk_level_badge';
import { LOAD_ERROR } from './translations';
import * as i18n from './translations';

interface MachineLine {
  readonly key: string;
  readonly name: string;
  readonly userName?: string;
  readonly sessions: number;
  readonly last: string;
}

/** The hosts the agent's sessions ran on, with how many sessions each had and the newest. */
const toMachines = (sessions: readonly SessionRecord[]): MachineLine[] => {
  const byHost = new Map<string, MachineLine>();
  sessions.forEach(({ hostId, hostName, userName, start }) => {
    if (!hostId) return;
    const known = byHost.get(hostId);
    byHost.set(hostId, {
      key: hostId,
      name: hostName ?? hostId,
      userName: known?.userName ?? userName,
      sessions: (known?.sessions ?? 0) + 1,
      last: known && known.last > start ? known.last : start,
    });
  });
  return [...byHost.values()].sort((a, b) => b.last.localeCompare(a.last));
};

/**
 * The flyout of one person's tool, like Mark's Claude: its risk, the machines its sessions ran on
 * and the sessions. A session Defend saw opens the install flyout on that launch, which has the
 * prompts beside the commands.
 */
export const AccountAgent: FC<{ entityId: string; entityName?: string; scopeId: string }> = memo(
  function AccountAgent({ entityId, scopeId }) {
    const { data, isLoading } = useAiAgentsInventory();
    const sessionsRead = useAgentSessionRecords(entityId);
    const sessionsState = getSessionsState({
      enabled: useSessionsEnabled(),
      isLoading: sessionsRead.isLoading,
      isError: sessionsRead.isError,
      missing: sessionsRead.data?.missing,
    });
    const { openAiAgentFlyoutAsChild } = useFlyoutApi();
    const row = data?.rows.find((candidate) => candidate.entityId === entityId);
    const sessions = useMemo(() => sessionsRead.data?.data ?? [], [sessionsRead.data]);
    const machines = useMemo(() => toMachines(sessions), [sessions]);

    const open = (session: SessionRecord) =>
      session.hostId && session.userName && session.processEntityId
        ? openAiAgentFlyoutAsChild({
            entityId: `ai_agent:${session.agentName}@${session.hostId}@${session.userName}@local`,
            scopeId,
            sessionId: session.processEntityId,
            origin: FLYOUT_ORIGIN.TOOL_HEADER_TITLE,
          })
        : undefined;

    if (isLoading) {
      return (
        <EuiFlyoutBody>
          <EuiSkeletonText lines={6} />
        </EuiFlyoutBody>
      );
    }
    if (!row) {
      return (
        <EuiFlyoutBody>
          <EuiText>{LOAD_ERROR}</EuiText>
        </EuiFlyoutBody>
      );
    }

    const machineColumns: Array<EuiBasicTableColumn<MachineLine>> = [
      { name: i18n.ACCOUNT_COLUMN_MACHINE, field: 'name' },
      { name: i18n.ACCOUNT_COLUMN_RUNS_AS, field: 'userName' },
      { name: i18n.ACCOUNT_COLUMN_SESSIONS, field: 'sessions' },
      {
        name: i18n.ACCOUNT_COLUMN_LAST_SESSION,
        render: (line: MachineLine) => <FormattedRelativePreferenceDate value={line.last} />,
      },
    ];
    const sessionColumns: Array<EuiBasicTableColumn<SessionRecord>> = [
      {
        name: i18n.ACCOUNT_COLUMN_STARTED,
        render: (session: SessionRecord) => (
          <FormattedRelativePreferenceDate value={session.start} />
        ),
      },
      {
        name: i18n.ACCOUNT_COLUMN_MACHINE,
        render: (session: SessionRecord) => session.hostName ?? session.hostId ?? '-',
      },
      { name: i18n.ACCOUNT_COLUMN_PROMPTS, field: 'prompts' },
      { name: i18n.ACCOUNT_COLUMN_COMMANDS, field: 'commands' },
      {
        name: '',
        render: (session: SessionRecord) =>
          session.hostId ? (
            <EuiButtonEmpty
              size="xs"
              onClick={() => open(session)}
              data-test-subj="aiAccountOpenSession"
            >
              {i18n.ACCOUNT_OPEN_SESSION}
            </EuiButtonEmpty>
          ) : null,
      },
    ];

    return (
      <>
        <EuiFlyoutHeader hasBorder>
          <EuiTitle size="m">
            <h2 data-test-subj="aiAccountTitle">{`${getAgentDisplayName(row.agentName)} · ${
              row.accountEmails[0] ?? row.entityName ?? ''
            }`}</h2>
          </EuiTitle>
        </EuiFlyoutHeader>
        <EuiFlyoutBody>
          <EuiDescriptionList
            type="column"
            compressed
            listItems={[
              {
                title: i18n.ACCOUNT_RISK,
                description: (
                  <span data-test-subj="aiAccountRisk">
                    {row.riskLevel ? (
                      <RiskLevelBadge
                        riskLevel={row.riskLevel as RiskSeverity}
                        riskScore={row.riskScore}
                      />
                    ) : (
                      '-'
                    )}
                  </span>
                ),
              },
              {
                title: i18n.ACCOUNT_SOURCES,
                description: <AgentSources dataSources={row.dataSources} />,
              },
            ]}
          />
          <EuiSpacer size="l" />
          <EuiTitle size="xs">
            <h3>{i18n.ACCOUNT_MACHINES_TITLE}</h3>
          </EuiTitle>
          {machines.length === 0 ? (
            <EuiText size="s">{i18n.ACCOUNT_NO_MACHINES}</EuiText>
          ) : (
            <EuiBasicTable<MachineLine>
              tableCaption={i18n.ACCOUNT_MACHINES_TITLE}
              items={machines}
              columns={machineColumns}
              tableLayout="auto"
            />
          )}
          <EuiSpacer size="l" />
          <EuiTitle size="xs">
            <h3>{i18n.ACCOUNT_SESSIONS_TITLE}</h3>
          </EuiTitle>
          {sessionsState !== 'ready' ? (
            <EuiText size="s" data-test-subj="aiAccountSessionsState">
              {i18n.ACCOUNT_SESSIONS_STATE[sessionsState]}
            </EuiText>
          ) : sessions.length === 0 ? (
            <EuiText size="s">{i18n.ACCOUNT_NO_SESSIONS}</EuiText>
          ) : (
            <EuiBasicTable<SessionRecord>
              tableCaption={i18n.ACCOUNT_SESSIONS_TITLE}
              items={sessions.slice(0, 50)}
              columns={sessionColumns}
              tableLayout="auto"
            />
          )}
        </EuiFlyoutBody>
      </>
    );
  }
);

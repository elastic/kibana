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
import { useAiAgentsInventory } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agents';
import { useAccountSessions } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';
import { getAgentDisplayName } from '../../../../entity_analytics/components/ai_security/utils';
import type { AgentRow } from '../../../../entity_analytics/components/ai_security/types';
import { useFlyoutApi } from '../../../use_flyout_api';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import type { RiskSeverity } from '../../../../../common/search_strategy';
import { RiskLevelBadge } from '../../shared/components/risk_level_badge';
import { LOAD_ERROR } from './translations';
import * as i18n from './translations';

interface SessionLine {
  readonly id: string;
  readonly start: string;
  readonly install: AgentRow;
  readonly launchMode: string;
  readonly alerts: number;
}

const score = (value: number | undefined) => (value === undefined ? '-' : value.toFixed(2));

/**
 * The flyout of one tool for one account, like Mark's Claude: its risk, the installs resolution
 * links under it, and their sessions together. An install opens the install flyout, which has the
 * session view with the prompts beside the commands.
 */
export const AccountAgent: FC<{ entityId: string; entityName?: string; scopeId: string }> = memo(
  function AccountAgent({ entityId, scopeId }) {
    const { data, isLoading } = useAiAgentsInventory();
    const { openAiAgentFlyoutAsChild } = useFlyoutApi();
    const row = data?.rows.find((candidate) => candidate.entityId === entityId);
    const installs = useMemo(() => row?.linkedAgents ?? [], [row]);
    const sessionReads = useAccountSessions(installs);

    const sessionLines = useMemo<SessionLine[]>(
      () =>
        installs
          .flatMap((install, index) =>
            (sessionReads[index]?.data?.sessions ?? []).map((session) => ({
              id: session.id,
              start: session.start,
              install,
              launchMode: session.launchMode,
              alerts: session.alertIds.length,
            }))
          )
          .sort((a, b) => b.start.localeCompare(a.start)),
      [installs, sessionReads]
    );

    const open = (install: AgentRow) =>
      openAiAgentFlyoutAsChild({
        entityId: install.entityId,
        entityName: install.entityName,
        scopeId,
        origin: FLYOUT_ORIGIN.TOOL_HEADER_TITLE,
      });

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

    const installColumns: Array<EuiBasicTableColumn<AgentRow>> = [
      { name: i18n.ACCOUNT_COLUMN_MACHINE, render: (r: AgentRow) => r.hostName ?? r.hostId },
      { name: i18n.ACCOUNT_COLUMN_RUNS_AS, field: 'userName' },
      {
        name: i18n.ACCOUNT_COLUMN_LAST_SEEN,
        render: (r: AgentRow) =>
          r.lastSeen ? <FormattedRelativePreferenceDate value={r.lastSeen} /> : '-',
      },
      { name: i18n.ACCOUNT_COLUMN_RISK, render: (r: AgentRow) => score(r.riskScore) },
      {
        name: '',
        render: (r: AgentRow) => (
          <EuiButtonEmpty size="xs" onClick={() => open(r)} data-test-subj="aiAccountOpenInstall">
            {i18n.ACCOUNT_OPEN_INSTALL}
          </EuiButtonEmpty>
        ),
      },
    ];
    const sessionColumns: Array<EuiBasicTableColumn<SessionLine>> = [
      {
        name: i18n.ACCOUNT_COLUMN_STARTED,
        render: (line: SessionLine) => <FormattedRelativePreferenceDate value={line.start} />,
      },
      {
        name: i18n.ACCOUNT_COLUMN_MACHINE,
        render: (line: SessionLine) => line.install.hostName ?? line.install.hostId,
      },
      { name: i18n.ACCOUNT_COLUMN_ALERTS, field: 'alerts' },
      {
        name: '',
        render: (line: SessionLine) => (
          <EuiButtonEmpty
            size="xs"
            onClick={() => open(line.install)}
            data-test-subj="aiAccountOpenSession"
          >
            {i18n.ACCOUNT_OPEN_INSTALL}
          </EuiButtonEmpty>
        ),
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
                title: i18n.ACCOUNT_GROUP_RISK,
                description: (
                  <span data-test-subj="aiAccountGroupRisk">
                    {row.groupRiskLevel ?? row.riskLevel ? (
                      <RiskLevelBadge
                        riskLevel={(row.groupRiskLevel ?? row.riskLevel) as RiskSeverity}
                        riskScore={row.groupRiskScore ?? row.riskScore}
                      />
                    ) : (
                      '-'
                    )}
                  </span>
                ),
              },
              { title: i18n.ACCOUNT_OWN_RISK, description: score(row.riskScore) },
              { title: i18n.ACCOUNT_SOURCES, description: row.dataSources.join(', ') || '-' },
            ]}
          />
          <EuiSpacer size="l" />
          <EuiTitle size="xs">
            <h3>{i18n.ACCOUNT_INSTALLS_TITLE}</h3>
          </EuiTitle>
          {installs.length === 0 ? (
            <EuiText size="s">{i18n.ACCOUNT_NO_INSTALLS}</EuiText>
          ) : (
            <EuiBasicTable<AgentRow>
              tableCaption={i18n.ACCOUNT_INSTALLS_TITLE}
              items={[...installs]}
              columns={installColumns}
              tableLayout="auto"
            />
          )}
          <EuiSpacer size="l" />
          <EuiTitle size="xs">
            <h3>{i18n.ACCOUNT_SESSIONS_TITLE}</h3>
          </EuiTitle>
          <EuiBasicTable<SessionLine>
            tableCaption={i18n.ACCOUNT_SESSIONS_TITLE}
            items={sessionLines.slice(0, 50)}
            columns={sessionColumns}
            tableLayout="auto"
          />
        </EuiFlyoutBody>
      </>
    );
  }
);

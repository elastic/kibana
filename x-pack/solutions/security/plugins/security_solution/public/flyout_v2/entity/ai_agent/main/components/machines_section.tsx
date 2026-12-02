/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import { EuiBasicTable, EuiText } from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedRelativePreferenceDate } from '../../../../../common/components/formatted_date';
import { ExpandablePanel } from '../../../../shared/components/expandable_panel';
import type { AgentSession } from '../../../../../entity_analytics/components/ai_security/activity/types';
import type { SessionsState } from '../../../../../entity_analytics/components/ai_security/sessions/sessions_state';
import { AI_AGENT_TEST_IDS } from '../test_ids';
import { ACCOUNT_SESSIONS_STATE, REPORTED_BY_DEFEND } from '../translations';

export interface MachineLine {
  readonly key: string;
  readonly name: string;
  readonly userNames: readonly string[];
  readonly sessions: number;
  readonly last: string;
}

/** The machines the agent's sessions ran on, with the OS users, how many sessions and the newest. */
export const toMachines = (sessions: readonly AgentSession[]): MachineLine[] => {
  const byHost = new Map<string, MachineLine>();
  sessions.forEach(({ summary, start }) => {
    if (!summary?.hostId) return;
    const known = byHost.get(summary.hostId);
    const userNames = new Set([
      ...(known?.userNames ?? []),
      ...(summary.userName ? [summary.userName] : []),
    ]);
    byHost.set(summary.hostId, {
      key: summary.hostId,
      name: summary.hostName ?? summary.hostId,
      userNames: [...userNames],
      sessions: (known?.sessions ?? 0) + 1,
      last: known && known.last > start ? known.last : start,
    });
  });
  return [...byHost.values()].sort((a, b) => b.last.localeCompare(a.last));
};

const TITLE = i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.machines.title', {
  defaultMessage: 'Machines',
});
const COLUMN_MACHINE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.machines.machine',
  { defaultMessage: 'Machine' }
);
const COLUMN_RUNS_AS = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.machines.runsAs',
  { defaultMessage: 'Runs as' }
);
const COLUMN_SESSIONS = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.machines.sessions',
  { defaultMessage: 'Sessions' }
);
const COLUMN_LAST_SESSION = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.machines.lastSession',
  { defaultMessage: 'Last session' }
);
const NEEDS_DEFEND = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.machines.needsDefend',
  {
    defaultMessage:
      'No machines. These sessions come from the vendor’s telemetry, which does not say which machine they ran on. Elastic Defend does.',
  }
);
const NO_SESSIONS = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.machines.noSessions',
  { defaultMessage: 'No sessions in the last 30 days, so no machines.' }
);

const columns: Array<EuiBasicTableColumn<MachineLine>> = [
  { name: COLUMN_MACHINE, field: 'name', truncateText: true, width: '34%' },
  {
    name: COLUMN_RUNS_AS,
    render: ({ userNames }: MachineLine) => userNames.join(', ') || '-',
    truncateText: true,
    width: '24%',
  },
  { name: COLUMN_SESSIONS, field: 'sessions', width: '18%' },
  {
    name: COLUMN_LAST_SESSION,
    width: '24%',
    render: ({ last }: MachineLine) =>
      last ? (
        <span css={{ whiteSpace: 'nowrap' }}>
          <FormattedRelativePreferenceDate value={last} relativeThresholdInHrs={24 * 7} />
        </span>
      ) : (
        '-'
      ),
  },
];

export interface MachinesSectionProps {
  readonly sessions?: readonly AgentSession[];
  /** An install's own machine, for when it has no session in the window. */
  readonly installMachine?: {
    readonly name: string;
    readonly userName: string;
    readonly lastSeen?: string;
  };
  /** Why there are no sessions to read, when the setting is off, loading or failed. */
  readonly state: SessionsState;
}

/**
 * The machines the agent ran on, from its session summaries. One person's tool can run on several,
 * and an install on one. A session only the vendor's telemetry saw names no machine, so the section
 * says that Elastic Defend is what gives one.
 */
export const MachinesSection = memo(({ sessions, state, installMachine }: MachinesSectionProps) => {
  const machines = useMemo(() => {
    const fromSessions = toMachines(sessions ?? []);
    return fromSessions.length === 0 && installMachine
      ? [
          {
            key: installMachine.name,
            name: installMachine.name,
            userNames: [installMachine.userName],
            sessions: 0,
            last: installMachine.lastSeen ?? '',
          },
        ]
      : fromSessions;
  }, [sessions, installMachine]);
  let body: React.ReactNode;
  if (state !== 'ready' || !sessions) {
    body = (
      <EuiText size="s" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.machinesState}>
        {ACCOUNT_SESSIONS_STATE[state]}
      </EuiText>
    );
  } else if (machines.length === 0) {
    body = (
      <EuiText size="s" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.machinesState}>
        {sessions.length === 0 ? NO_SESSIONS : NEEDS_DEFEND}
      </EuiText>
    );
  } else {
    body = (
      <>
        <EuiBasicTable<MachineLine>
          tableCaption={TITLE}
          items={machines}
          columns={columns}
          tableLayout="fixed"
          compressed
        />
        <EuiText size="xs" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.reportedByDefend}>
          {REPORTED_BY_DEFEND}
        </EuiText>
      </>
    );
  }
  return (
    <ExpandablePanel header={{ title: TITLE }} data-test-subj={AI_AGENT_TEST_IDS.machines}>
      {body}
    </ExpandablePanel>
  );
});
MachinesSection.displayName = 'MachinesSection';

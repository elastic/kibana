/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { TestProviders } from '../../../../../common/mock';
import {
  useAiAgentSessionCommands,
  useAiAgentSessions,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';
import type { SessionCommands } from '../../../../../entity_analytics/components/ai_security/activity/session_commands';
import type {
  AgentSession,
  AgentSessions,
  RunAlertRecord,
} from '../../../../../entity_analytics/components/ai_security/activity/types';
import { mockAgentIdentity } from '../mocks';
import { AI_AGENT_TEST_IDS } from '../test_ids';
import { NotableSessionCard } from './notable_session_card';

jest.mock('../../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-30T12:00:00Z');

/** Thirty nightly sessions, oldest first in `specs`; the read returns them newest first. */
const mockSessions = ({
  tonight,
  alerts = [],
  commands,
}: {
  tonight: Partial<AgentSession>;
  alerts?: RunAlertRecord[];
  commands?: Map<string, SessionCommands>;
}) => {
  const sessions = Array.from({ length: 30 }, (_, day): AgentSession => {
    const start = new Date(NOW - (30 - day) * DAY).toISOString();
    return {
      id: `s${day}`,
      root: {
        entityId: `s${day}`,
        timestamp: start,
        ancestry: [],
        unorderedArgs: [],
        isDescendant: false,
        hasExec: true,
      },
      start,
      launchMode: 'scheduled',
      isHeadless: true,
      permissionPromptsOff: false,
      alertIds: [],
      ...(day === 29 ? tonight : {}),
    } as AgentSession;
  }).reverse();
  jest.mocked(useAiAgentSessions).mockReturnValue({
    data: { sessions, alerts, now: NOW } as unknown as AgentSessions,
  } as unknown as ReturnType<typeof useAiAgentSessions>);
  jest.mocked(useAiAgentSessionCommands).mockReturnValue({
    data: commands,
  } as unknown as ReturnType<typeof useAiAgentSessionCommands>);
};

const renderCard = (onOpenSession = jest.fn()) => {
  render(
    <TestProviders>
      <NotableSessionCard agent={mockAgentIdentity} onOpenSession={onOpenSession} />
    </TestProviders>
  );
  return onOpenSession;
};

describe('NotableSessionCard', () => {
  it('says why the session was picked and opens it', () => {
    const commands = new Map<string, SessionCommands>(
      Array.from({ length: 29 }, (_, day): [string, SessionCommands] => [
        `s${day}`,
        { count: 2, names: ['git'] },
      ])
    );
    commands.set('s29', { count: 3, names: ['curl', 'git', 'aws'] });
    mockSessions({
      tonight: { alertIds: ['a1', 'a2'], permissionPromptsOff: true },
      alerts: [
        {
          id: 'a1',
          timestamp: '',
          ancestry: [],
          severity: 'high',
          riskScore: 73,
          ruleName: 'Destructive AWS CLI',
          workflowStatus: 'open',
        },
        { id: 'a2', timestamp: '', ancestry: [], severity: 'medium', workflowStatus: 'open' },
      ],
      commands,
    });
    const onOpenSession = renderCard();

    const reasons = screen.getAllByTestId(AI_AGENT_TEST_IDS.notableSessionReason);
    expect(reasons.map((reason) => reason.textContent)).toEqual([
      'Rule that fired: Destructive AWS CLI (high). 2 open alerts in this session.',
      'Permission prompts off, for the first time in 30 sessions',
      'New for this agent: curl aws',
    ]);
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.notableSession)).toHaveTextContent(
      'Latest session with open alerts'
    );
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.notableSession)).not.toHaveTextContent(
      'Session to review'
    );
    fireEvent.click(screen.getByTestId(AI_AGENT_TEST_IDS.notableSessionOpen));
    expect(onOpenSession).toHaveBeenCalledWith('s29');
  });

  it('shows nothing when no session has open alerts or breaks the pattern', () => {
    mockSessions({
      tonight: { alertIds: ['a1'] },
      alerts: [{ id: 'a1', timestamp: '', ancestry: [], workflowStatus: 'closed' }],
    });
    renderCard();
    expect(screen.queryByTestId(AI_AGENT_TEST_IDS.notableSession)).not.toBeInTheDocument();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { AiAgentSession, AI_AGENT_SESSION_TEST_IDS } from '.';
import { useAiAgentSession } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';

jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions');
jest.mock(
  '../../../../entity_analytics/components/ai_security/session_view/agent_activity',
  () => ({
    SingleSession: ({ agent }: { agent: { entityId: string; agentName: string } }) => (
      <div data-test-subj="mockSingleSession">{`${agent.agentName} ${agent.entityId}`}</div>
    ),
  })
);

jest.mock('../../../../entity_analytics/components/ai_security/session_view/session_map', () => ({
  SessionMap: () => <div data-test-subj="mockSessionMap" />,
}));

const record = {
  id: 'vendor-session-1',
  agentName: 'claude_code',
  agentId: undefined,
  hostId: undefined,
  userName: undefined,
};

describe('AiAgentSession', () => {
  it('opens a session with no agent and no account, and shows its timeline', () => {
    jest.mocked(useAiAgentSession).mockReturnValue({
      data: { sessions: [{ id: 'vendor-session-1' }] },
      record,
      state: 'ready',
      notFound: false,
    } as unknown as ReturnType<typeof useAiAgentSession>);
    render(<AiAgentSession sessionId="vendor-session-1" scopeId="scope" />);
    expect(screen.getByTestId(AI_AGENT_SESSION_TEST_IDS.root)).toHaveTextContent(
      'AI agent session · Claude Code'
    );
    expect(screen.getByTestId('mockSessionMap')).toBeInTheDocument();
    expect(screen.getByTestId('mockSingleSession')).toHaveTextContent(
      'claude_code session:vendor-session-1'
    );
  });

  it('says so when the session is not in the summaries', () => {
    jest.mocked(useAiAgentSession).mockReturnValue({
      data: undefined,
      record: undefined,
      state: 'ready',
      notFound: true,
    } as unknown as ReturnType<typeof useAiAgentSession>);
    render(<AiAgentSession sessionId="gone" scopeId="scope" />);
    expect(screen.getByTestId(AI_AGENT_SESSION_TEST_IDS.notFound)).toBeInTheDocument();
  });
});

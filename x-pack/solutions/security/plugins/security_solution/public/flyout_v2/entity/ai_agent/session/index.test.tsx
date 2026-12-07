/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AiAgentSession, AI_AGENT_SESSION_TEST_IDS } from '.';
import { useAiAgentSession } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';

jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions');
jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_policies', () => ({
  usePolicyFindings: () => ({ data: { findings: [], ruleEvents: 0 }, isError: false }),
}));
// Where this conversation sits among its agent's is covered by agent_context.test.ts.
jest.mock('./agent_context', () => ({ useAgentContext: () => undefined }));
jest.mock('./header', () => ({
  ConversationHeader: () => <h2>Conversation · Claude Code</h2>,
}));
jest.mock(
  '../../../../entity_analytics/components/ai_security/session_view/conversation_alert',
  () => ({
    ConversationAlert: ({ alert }: { alert: { id: string } }) => (
      <div data-test-subj="mockConversationAlert">{alert.id}</div>
    ),
  })
);
jest.mock(
  '../../../../entity_analytics/components/ai_security/session_view/conversation_finding',
  () => ({
    ConversationFinding: () => null,
  })
);
jest.mock('../../../../entity_analytics/components/ai_security/policies/finding_flyout', () => ({
  FindingEvidence: () => null,
}));

jest.mock(
  '../../../../entity_analytics/components/ai_security/session_view/actions_explorer',
  () => ({
    ActionsExplorer: ({
      partial,
      requestedActionKey,
      initialAlertId,
      scopeId,
      overviewIntro,
      renderHeader,
    }: {
      partial: boolean;
      requestedActionKey?: string;
      initialAlertId?: string;
      scopeId: string;
      overviewIntro?: ReactNode;
      renderHeader: (tabs: ReactNode) => ReactNode;
    }) => (
      <>
        {renderHeader(null)}
        <div data-test-subj="mockActionsExplorer">
          {JSON.stringify({ partial, requestedActionKey, initialAlertId, scopeId })}
          {overviewIntro}
        </div>
      </>
    ),
  })
);

const record = {
  id: 'vendor-session-1',
  kind: 'conversation',
  agentName: 'claude_code',
  agentId: undefined,
  hostId: 'host-1',
  userName: undefined,
  firstPrompt: 'Start with the first line.\nThis is the rest of the prompt.',
};

describe('AiAgentSession', () => {
  it('passes the source context to the actions without an agent or account', () => {
    jest.mocked(useAiAgentSession).mockReturnValue({
      data: { sessions: [{ id: 'vendor-session-1' }] },
      record,
      state: 'ready',
      notFound: false,
      partial: false,
    } as unknown as ReturnType<typeof useAiAgentSession>);
    render(
      <AiAgentSession
        sessionId="vendor-session-1"
        actionKey="call-1"
        alertId="alert-1"
        scopeId="scope"
      />
    );
    expect(screen.getByTestId(AI_AGENT_SESSION_TEST_IDS.root)).toHaveTextContent(
      'Conversation · Claude Code'
    );
    expect(screen.getByTestId('mockActionsExplorer')).toHaveTextContent(
      '{"partial":false,"requestedActionKey":"call-1","initialAlertId":"alert-1","scopeId":"scope"}'
    );
    const prompt = screen.getByTestId('aiSessionPrompt');
    expect(prompt).toHaveTextContent('Start with the first line.');
    expect(prompt).not.toHaveTextContent('This is the rest');
    fireEvent.click(screen.getByRole('button', { name: 'Show captured prompt' }));
    expect(prompt).toHaveTextContent('This is the rest of the prompt.');
    fireEvent.click(screen.getByRole('button', { name: 'Show excerpt' }));
    expect(prompt).not.toHaveTextContent('This is the rest');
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

  it('retains the originating alert when the summary is unavailable', () => {
    jest.mocked(useAiAgentSession).mockReturnValue({
      state: 'error',
      notFound: false,
    } as unknown as ReturnType<typeof useAiAgentSession>);
    render(
      <AiAgentSession
        sessionId="gone"
        scopeId="scope"
        initialAlert={{
          id: 'original',
          index: '.alerts-sec',
          timestamp: '2026-12-03T12:00:00Z',
          ancestry: [],
        }}
      />
    );
    expect(screen.getByTestId('mockConversationAlert')).toHaveTextContent('original');
  });

  it('says the session could not be confirmed when the records read do not give it', () => {
    jest.mocked(useAiAgentSession).mockReturnValue({
      data: undefined,
      record: undefined,
      state: 'ready',
      notFound: true,
      partial: false,
    } as unknown as ReturnType<typeof useAiAgentSession>);
    render(<AiAgentSession sessionId="gone" scopeId="scope" />);
    expect(screen.getByTestId(AI_AGENT_SESSION_TEST_IDS.notFound)).toHaveTextContent(
      'Session could not be confirmed from the records read.'
    );
  });

  it('says some source records could not be read, and keeps the session it has', () => {
    jest.mocked(useAiAgentSession).mockReturnValue({
      data: { sessions: [{ id: 'vendor-session-1' }] },
      record,
      state: 'ready',
      notFound: false,
      partial: true,
    } as unknown as ReturnType<typeof useAiAgentSession>);
    render(<AiAgentSession sessionId="vendor-session-1" scopeId="scope" />);
    expect(screen.getByTestId(AI_AGENT_SESSION_TEST_IDS.partial)).toHaveTextContent(
      'Some source records could not be read. Results and counts may be incomplete.'
    );
    expect(screen.getByTestId('mockActionsExplorer')).toBeInTheDocument();
  });
});

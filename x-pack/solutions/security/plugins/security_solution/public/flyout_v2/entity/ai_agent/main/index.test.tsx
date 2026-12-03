/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TestProviders } from '../../../../common/mock';
import { useFlyoutApi } from '../../../use_flyout_api';
import { createFlyoutApiMock } from '../../../use_flyout_api.mock';
import {
  useAiAgentContext,
  useRequesterAccounts,
} from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agents';
import { useAiAgentSessions } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';
import { mockAgentContext, mockAgentIdentity, mockAgentRow } from './mocks';
import { AiAgent } from '.';
import { AI_AGENT_TEST_IDS } from './test_ids';

jest.mock('../../../use_flyout_api');
jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_ai_agents');
jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions');
jest.mock('../../../../entity_analytics/api/hooks/use_get_watchlists', () => ({
  useGetWatchlists: jest.fn().mockReturnValue({
    data: [{ id: 'agents-for-departing-employees', name: 'Agents acting for departing employees' }],
  }),
}));
jest.mock('../../../document/main/components/alert_count_insight', () => ({
  AlertCountInsight: () => null,
}));
jest.mock('./components/risk_summary_section', () => ({
  RiskSummarySection: () => <div data-test-subj="mockRiskSummary" />,
}));
jest.mock('./components/alerts_section', () => ({
  AlertsSection: () => <div data-test-subj="mockAlerts" />,
}));
jest.mock('./components/agent_activity', () => ({
  AgentActivity: ({ focusSessionId }: { focusSessionId?: string }) => (
    <div data-test-subj="mockActivity">{focusSessionId}</div>
  ),
}));
jest.mock('./components/notable_session_card', () => ({
  NotableSessionCard: ({ onOpenSession }: { onOpenSession: (id: string) => void }) => (
    <button type="button" data-test-subj="mockNotableSession" onClick={() => onOpenSession('s1')} />
  ),
}));
jest.mock('./components/graph_tab', () => ({
  GraphTab: () => <div data-test-subj="mockGraph" />,
}));
jest.mock('./footer', () => ({
  Footer: () => <div data-test-subj="mockFooter" />,
}));

const renderFlyout = () =>
  render(
    <TestProviders>
      <AiAgent entityId={mockAgentIdentity.entityId} scopeId="scope" />
    </TestProviders>
  );

const isBefore = (first: HTMLElement, second: HTMLElement) =>
  first.compareDocumentPosition(second) === Node.DOCUMENT_POSITION_FOLLOWING;

describe('AiAgent', () => {
  beforeEach(() => {
    jest.mocked(useFlyoutApi).mockReturnValue(createFlyoutApiMock());
    jest.mocked(useAiAgentContext).mockReturnValue({
      data: {
        ...mockAgentContext,
        agent: {
          ...mockAgentRow,
          dataSources: ['endpoint'],
          watchlistIds: ['agents-for-departing-employees'],
        },
        identity: mockAgentIdentity,
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useAiAgentContext>);
    jest.mocked(useAiAgentSessions).mockReturnValue({
      data: undefined,
      state: 'ready',
    } as unknown as ReturnType<typeof useAiAgentSessions>);
  });

  it('shows Running now and the session count in the header from the sessions read', () => {
    jest.mocked(useAiAgentSessions).mockReturnValue({
      data: {
        sessions: [
          { id: 'session-1', status: { kind: 'running' } },
          { id: 'session-2', status: { kind: 'ended' } },
        ],
        truncated: false,
      },
      state: 'ready',
    } as unknown as ReturnType<typeof useAiAgentSessions>);
    renderFlyout();
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.headerRunning)).toBeInTheDocument();
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.headerSessionCount)).toHaveTextContent(
      '2 sessions in 30 days'
    );
  });

  it('reads sessions only once the agent row has loaded', () => {
    renderFlyout();
    expect(useAiAgentSessions).toHaveBeenLastCalledWith(
      expect.objectContaining({ entityId: mockAgentIdentity.entityId, dataSources: ['endpoint'] })
    );
  });

  it('orders the overview: session to review, summary grid, attribution, machines, risk, alerts, related agents, install details', () => {
    renderFlyout();
    const sections = [
      screen.getByTestId('mockNotableSession'),
      screen.getByTestId('entityIdCell'),
      screen.getByTestId(`${AI_AGENT_TEST_IDS.attribution}Panel`),
      screen.getByTestId(`${AI_AGENT_TEST_IDS.machines}Panel`),
      screen.getByTestId('mockRiskSummary'),
      screen.getByTestId('mockAlerts'),
      screen.getByTestId(AI_AGENT_TEST_IDS.relatedAgents),
      screen.getByTestId(AI_AGENT_TEST_IDS.installDetails),
    ];
    sections.slice(1).forEach((section, index) => {
      expect(isBefore(sections[index], section)).toBe(true);
    });
    expect(screen.getByTestId('mockFooter')).toBeInTheDocument();
  });

  it("shows the agent's own facts in the shared summary grid, with criticality read only", () => {
    renderFlyout();
    expect(screen.getByTestId('entityIdCell')).toHaveTextContent(mockAgentIdentity.entityId);
    expect(screen.getByTestId('entityWatchlistsCell')).toHaveTextContent(
      'Agents acting for departing employees'
    );
    expect(screen.getByTestId('asset-criticality-badge')).toHaveTextContent('Unassigned');
    expect(screen.queryByTestId('asset-criticality-edit-chevron')).not.toBeInTheDocument();
  });

  it('opens an agent Entity Store has no row for from its sessions alone, with no graph, risk or related agents', () => {
    const entityId = 'ai_agent:avery.quinn@example.com@claude_code';
    jest.mocked(useRequesterAccounts).mockReturnValue({
      data: { installed: false, byAgentId: new Map() },
    } as unknown as ReturnType<typeof useRequesterAccounts>);
    jest.mocked(useAiAgentContext).mockReturnValue({
      data: {
        people: [],
        otherAgentsOnHost: [],
        otherInstallsOnAccount: [],
        identity: {
          entityId,
          agentName: 'claude_code',
          hostId: '',
          userName: '',
          isAccountRow: true,
        },
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useAiAgentContext>);
    jest.mocked(useAiAgentSessions).mockReturnValue({
      data: {
        sessions: [{ id: 's1', summary: { sources: ['claude_code'] } }],
        truncated: false,
      },
      state: 'ready',
    } as unknown as ReturnType<typeof useAiAgentSessions>);
    render(
      <TestProviders>
        <AiAgent entityId={entityId} scopeId="scope" />
      </TestProviders>
    );
    const summary = screen.getByTestId(AI_AGENT_TEST_IDS.summaryWithoutRow);
    expect(summary).toHaveTextContent('avery.quinn@example.com');
    expect(summary).toHaveTextContent('Not linked to a person');
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.storeAdds)).toHaveTextContent(
      'Turn on Entity Store'
    );
    expect(screen.getByTestId('aiAgentsSeenBy')).toBeInTheDocument();
    expect(screen.queryByTestId('mockRiskSummary')).not.toBeInTheDocument();
    expect(screen.queryByTestId(AI_AGENT_TEST_IDS.relatedAgents)).not.toBeInTheDocument();
    expect(screen.queryByTestId(`${AI_AGENT_TEST_IDS.tabs}-graph`)).not.toBeInTheDocument();
    expect(screen.getByTestId(`${AI_AGENT_TEST_IDS.tabs}-activity`)).toBeInTheDocument();
  });

  it("finds the person from the requester's user row when the store holds users and no agents, and does not say the store is off", () => {
    const entityId = 'ai_agent:avery.quinn@example.com@claude_code';
    jest.mocked(useAiAgentContext).mockReturnValue({
      data: {
        people: [],
        otherAgentsOnHost: [],
        otherInstallsOnAccount: [],
        identity: {
          entityId,
          agentName: 'claude_code',
          hostId: '',
          userName: '',
          isAccountRow: true,
        },
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useAiAgentContext>);
    jest.mocked(useRequesterAccounts).mockReturnValue({
      data: {
        installed: true,
        byAgentId: new Map([
          [
            entityId,
            {
              hasRow: true,
              person: {
                entityId: 'user:avery.quinn@example.com@okta',
                name: 'Avery Quinn',
                emails: ['avery.quinn@example.com'],
                watchlistIds: [],
              },
              personRisk: 57.05,
            },
          ],
        ]),
      },
    } as unknown as ReturnType<typeof useRequesterAccounts>);
    jest.mocked(useAiAgentSessions).mockReturnValue({
      data: { sessions: [{ id: 's1', summary: { sources: ['claude_code'] } }], truncated: false },
      state: 'ready',
    } as unknown as ReturnType<typeof useAiAgentSessions>);
    render(
      <TestProviders>
        <AiAgent entityId={entityId} scopeId="scope" />
      </TestProviders>
    );
    const person = screen.getByTestId(AI_AGENT_TEST_IDS.requesterPerson);
    expect(person).toHaveTextContent('Avery Quinn');
    expect(person).toHaveTextContent("Person's risk 57");
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.summaryWithoutRow)).not.toHaveTextContent(
      'Not linked to a person'
    );
    expect(screen.queryByTestId(AI_AGENT_TEST_IDS.storeAdds)).not.toBeInTheDocument();
  });

  it("opens the full flyout for a person's tool, named for the person with their email under it", () => {
    const entityId = 'ai_agent:avery.quinn@example.com@claude_code';
    const accountIdentity = {
      entityId,
      agentName: 'claude_code',
      hostId: '',
      userName: '',
      isAccountRow: true,
    };
    jest.mocked(useAiAgentContext).mockReturnValue({
      data: {
        ...mockAgentContext,
        agent: { ...mockAgentRow, ...accountIdentity, dataSources: ['endpoint', 'claude_code'] },
        identity: accountIdentity,
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useAiAgentContext>);
    render(
      <TestProviders>
        <AiAgent entityId={entityId} scopeId="scope" />
      </TestProviders>
    );
    expect(screen.getByText("Avery Quinn's Claude Code")).toBeInTheDocument();
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.headerSubtitle)).toHaveTextContent(
      'avery.quinn@example.com'
    );
    expect(screen.getByTestId('mockNotableSession')).toBeInTheDocument();
    expect(screen.getByTestId(`${AI_AGENT_TEST_IDS.attribution}Panel`)).toBeInTheDocument();
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.tabs)).toHaveTextContent('Agent activity');
    expect(screen.getByTestId('mockFooter')).toBeInTheDocument();
    expect(screen.queryByTestId(AI_AGENT_TEST_IDS.installDetails)).not.toBeInTheDocument();
  });

  it('opens the session to review on the Activity tab', () => {
    renderFlyout();
    fireEvent.click(screen.getByTestId('mockNotableSession'));
    expect(screen.getByTestId('mockActivity')).toHaveTextContent('s1');
  });

  it('opens the Graph tab from the Attribution title', () => {
    renderFlyout();
    fireEvent.click(screen.getByTestId(`${AI_AGENT_TEST_IDS.attribution}TitleLink`));
    expect(screen.getByTestId('mockGraph')).toBeInTheDocument();
  });

  it('keeps related agents closed until the shared account line opens them', () => {
    jest.useFakeTimers();
    renderFlyout();
    const toggle = screen.getByTestId(AI_AGENT_TEST_IDS.relatedAgentsToggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByTestId(AI_AGENT_TEST_IDS.sharedAccountLink));
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    jest.useRealTimers();
  });
});

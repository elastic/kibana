/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAiAgentSessionDetail } from '../hooks/use_ai_agent_sessions';
import type { AgentSessions, RunAlertRecord } from '../activity/types';
import type { SessionRecord } from '../sessions/session_records';
import { ActionsExplorer } from './actions_explorer';

jest.mock('../../../../common/hooks/use_has_graph_visualization_license', () => ({
  useHasGraphVisualizationLicense: () => true,
}));
jest.mock('../../../../common/components/formatted_date', () => ({
  PreferenceFormattedDate: ({ value }: { value: Date }) => <>{value.toISOString()}</>,
}));
jest.mock('../hooks/use_ai_agent_sessions', () => ({
  useAiAgentSessionDetail: jest.fn(),
}));
jest.mock('../hooks/use_policies', () => ({
  usePolicyFindings: () => ({ data: { findings: [] }, isLoading: false, isError: false }),
}));
jest.mock('../hooks/use_chatgpt_run', () => ({ useChatGptRun: () => ({ data: undefined }) }));
jest.mock('../hooks/use_rule_phrases', () => ({
  useRulePromptPhrases: () => ({ data: [] }),
}));
jest.mock('../policies/finding_flyout', () => ({ FindingEvidence: () => null }));
jest.mock('./conversation_finding', () => ({ ConversationFinding: () => null }));
jest.mock('./session_map', () => ({
  SessionMap: () => <p>{'Map panel'}</p>,
}));
jest.mock('./conversation_alert', () => ({
  ConversationAlert: ({ alert }: { alert: RunAlertRecord }) => (
    <div data-test-subj="alertCard">{alert.ruleName}</div>
  ),
}));
jest.mock('./action_panel', () => ({
  ActionPanel: ({ item }: { item: { title: string } }) => <p>{`Panel of ${item.title}`}</p>,
}));
jest.mock('./step_source_panel', () => ({
  StepSourcePanel: ({ step }: { step: { title: string } }) => <p>{`Panel of ${step.title}`}</p>,
}));

const alert = (id: number, overrides: Partial<RunAlertRecord> = {}): RunAlertRecord => ({
  id: `alert-${id}`,
  timestamp: '2026-12-04T12:00:00Z',
  ancestry: [],
  index: '.alerts-example',
  severity: 'medium',
  ruleName: `Rule ${id}`,
  ...overrides,
});

// Alert 1 is raised from the prompt, alert 2 from the second call, and alert 3 from nothing a step holds.
const alerts = [
  alert(1, { eventName: 'user_prompt', promptId: 'prompt-1', severity: 'high' }),
  alert(2, { eventName: 'tool_result', toolCallId: 'call-2' }),
  alert(3, { eventName: 'mcp_server_connection', severity: 'low' }),
];
const record: SessionRecord = {
  id: 'vendor-1',
  vendorSessionId: 'vendor-1',
  kind: 'conversation',
  agentName: 'claude_code',
  sources: ['claude_code'],
  start: '2026-12-04T12:00:00Z',
};
const renderConversation = (props: Partial<React.ComponentProps<typeof ActionsExplorer>> = {}) =>
  render(
    <ActionsExplorer
      agent={{ entityId: 'agent', agentName: 'claude_code', hostId: '', userName: '' }}
      sessions={
        { sessions: [{ alertIds: alerts.map(({ id }) => id) }], alerts } as unknown as AgentSessions
      }
      record={record}
      partial={false}
      scopeId="scope"
      renderHeader={(tabs) => <header>{tabs}</header>}
      {...props}
    />
  );

const call = (id: string, at: string, command: string) => ({
  kind: 'tool_call' as const,
  timestamp: at,
  toolName: 'Bash',
  commandLine: command,
  toolCallId: id,
  success: true,
  isMock: false,
});

beforeEach(() => {
  type DetailQuery = ReturnType<typeof useAiAgentSessionDetail>;
  const read: Pick<DetailQuery, 'data' | 'isLoading' | 'isError'> = {
    data: {
      otelMatch: 'session',
      otelFailed: false,
      unplacedSteps: [
        {
          kind: 'prompt',
          timestamp: '2026-12-04T12:00:00Z',
          promptId: 'prompt-1',
          text: 'Triage the next issue',
          isMock: false,
        },
        call('call-1', '2026-12-04T12:00:05Z', 'ls reports'),
        call('call-2', '2026-12-04T12:00:09Z', 'aws s3 rm s3://bucket'),
      ],
      truncated: false,
    },
    isLoading: false,
    isError: false,
  };
  jest.mocked(useAiAgentSessionDetail).mockReturnValue(read as DetailQuery);
});

const step = (pattern: RegExp) =>
  screen
    .getAllByTestId(/^aiActionStep-/)
    .find((element) => pattern.test(element.textContent ?? '')) as HTMLElement;

describe('the one conversation view', () => {
  it('has two tabs, a list of steps oldest first, and one summary line', () => {
    renderConversation();
    expect(screen.getByRole('tab', { name: 'Conversation' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByRole('tab', { name: 'Session map' })).toBeVisible();
    expect(screen.queryByRole('tab', { name: 'Timeline' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Overview' })).not.toBeInTheDocument();
    expect(screen.getByTestId('aiConversationSummary')).toHaveTextContent(
      '3 steps · 2 alerts, on 2 of them'
    );
    const titles = screen
      .getAllByTestId(/^aiActionStep-/)
      .map((element) => within(element).getAllByRole('button')[0].textContent);
    expect(titles).toEqual([
      'Prompt',
      expect.stringContaining('ls reports'),
      expect.stringContaining('aws s3 rm s3://bucket'),
    ]);
  });

  it('leaves "on 1 of them" out of the summary of a one-step conversation', () => {
    jest.mocked(useAiAgentSessionDetail).mockReturnValue({
      data: {
        otelMatch: 'session',
        otelFailed: false,
        unplacedSteps: [call('call-2', '2026-12-04T12:00:09Z', 'aws s3 rm s3://bucket')],
        truncated: false,
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useAiAgentSessionDetail>);
    renderConversation({
      sessions: {
        sessions: [{ alertIds: [alerts[1].id] }],
        alerts: [alerts[1]],
      } as unknown as AgentSessions,
    });
    expect(screen.getByTestId('aiConversationSummary')).toHaveTextContent(/^1 step · 1 alert$/);
  });

  it('opens every conversation with every step closed, and each alert on its own line', () => {
    renderConversation();
    screen
      .getAllByRole('button', { expanded: false })
      .filter((button) => button.id.includes('aiConversationStep'))
      .forEach((button) => expect(button).toHaveAttribute('aria-expanded', 'false'));
    expect(screen.queryByText(/^Panel of/)).not.toBeInTheDocument();
    const lines = within(step(/Prompt/)).getAllByTestId('aiConversationStepDetection');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent('HighRule 1 Alert');
  });

  it('keeps a closed step free of links and opens it from the whole row', () => {
    renderConversation();
    const prompt = step(/Prompt/);
    expect(within(prompt).queryByRole('link')).not.toBeInTheDocument();
    fireEvent.click(within(prompt).getByText('Triage the next issue'));
    expect(within(prompt).getByRole('button', { name: /Prompt/ })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(within(prompt).getByText('Panel of Prompt')).toBeVisible();
    // an open step says its detection once, in its body
    expect(within(prompt).queryByTestId('aiConversationStepDetection')).not.toBeInTheDocument();
  });

  it('opens and closes a step from the keyboard', async () => {
    const user = userEvent.setup();
    renderConversation();
    const button = within(step(/ls reports/)).getByRole('button');
    button.focus();
    await user.keyboard('{Enter}');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveFocus();
    await user.keyboard(' ');
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens on the step an alert is on, with the others closed', () => {
    renderConversation({ initialAlert: alerts[1] });
    expect(within(step(/aws s3 rm/)).getByText(/^Panel of/)).toBeVisible();
    expect(within(step(/ls reports/)).queryByText(/^Panel of/)).not.toBeInTheDocument();
    expect(step(/aws s3 rm/)).toHaveAttribute('aria-current', 'true');
  });

  it('lists an alert no step can take at the end, under its own heading', () => {
    renderConversation();
    const group = screen.getByTestId('aiConversationNotOnStep');
    expect(within(group).getByRole('heading', { name: 'Not on a step' })).toBeVisible();
    expect(within(group).getByText('Rule 3')).toBeVisible();
    const list = screen.getByTestId('aiConversationSteps');
    // eslint-disable-next-line no-bitwise
    expect(list.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('goes to the map and comes back to the same place', () => {
    renderConversation();
    const map = screen.getByRole('tab', { name: 'Session map' });
    const bodyScroll = screen.getByTestId('euiFlyoutBodyOverflow');
    bodyScroll.style.overflowY = 'auto';
    bodyScroll.scrollTop = 180;
    fireEvent.click(map);
    expect(screen.getByText('Map panel')).toBeVisible();
    expect(bodyScroll.scrollTop).toBe(0);
    fireEvent.click(screen.getByRole('tab', { name: 'Conversation' }));
    expect(bodyScroll.scrollTop).toBe(180);
  });
});

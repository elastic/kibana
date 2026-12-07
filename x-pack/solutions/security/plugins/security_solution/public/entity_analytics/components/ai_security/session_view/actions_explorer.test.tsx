/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useAiAgentSessionDetail } from '../hooks/use_ai_agent_sessions';
import type { ActionItem } from './action_model';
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
jest.mock('../policies/finding_flyout', () => ({ FindingEvidence: () => null }));
jest.mock('./conversation_finding', () => ({ ConversationFinding: () => null }));
jest.mock('./session_map', () => ({
  SessionMap: () => <p>Map panel</p>,
}));
jest.mock('./conversation_timeline', () => ({
  ConversationTimeline: ({
    locateAction,
    selectedActionKey,
  }: {
    locateAction?: boolean;
    selectedActionKey?: string;
  }) => (
    <p>{locateAction ? `Timeline located ${selectedActionKey}` : 'Timeline starts at the top'}</p>
  ),
}));
jest.mock('./conversation_alert', () => ({
  ConversationAlert: ({ alert }: { alert: RunAlertRecord }) => (
    <div data-test-subj="alertCard">{alert.ruleName}</div>
  ),
}));
jest.mock('./session_alerts', () => ({
  alertsByProcess: () => new Map(),
}));
jest.mock('./action_panel', () => ({
  ActionPanel: ({
    item,
    onLocate,
  }: {
    item: ActionItem;
    onLocate: (trigger: HTMLElement, view: 'timeline', key: string) => void;
  }) => (
    <button type="button" onClick={(event) => onLocate(event.currentTarget, 'timeline', item.key)}>
      Locate in timeline
    </button>
  ),
}));

const alert = (id: number, severity: string): RunAlertRecord => ({
  id: `alert-${id}`,
  timestamp: '2026-12-04T12:00:00Z',
  ancestry: [],
  index: '.alerts-example',
  severity,
  ruleName: `Rule ${id}`,
});

const alerts = [
  alert(1, 'critical'),
  alert(2, 'high'),
  alert(3, 'medium'),
  alert(4, 'medium'),
  alert(5, 'low'),
];
const record: SessionRecord = {
  id: 'vendor-1',
  vendorSessionId: 'vendor-1',
  kind: 'conversation',
  agentName: 'claude_code',
  sources: ['claude_code'],
  start: '2026-12-04T12:00:00Z',
};
const renderConversation = () =>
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
    />
  );

beforeEach(() => {
  type DetailQuery = ReturnType<typeof useAiAgentSessionDetail>;
  const read: Pick<DetailQuery, 'data' | 'isLoading' | 'isError'> = {
    data: {
      otelMatch: 'session',
      otelFailed: false,
      unplacedSteps: [
        {
          kind: 'tool_call',
          timestamp: '2026-12-04T12:00:00Z',
          toolName: 'Bash',
          commandLine: 'ls reports',
          toolCallId: 'call-1',
          isMock: false,
        },
      ],
      truncated: false,
    },
    isLoading: false,
    isError: false,
  };
  jest.mocked(useAiAgentSessionDetail).mockReturnValue(read as DetailQuery);
});

it('keeps the tabs visible and separates a normal timeline visit from locating an action', () => {
  renderConversation();
  const overview = screen.getByRole('tab', { name: 'Overview' });
  const timeline = screen.getByRole('tab', { name: 'Timeline' });
  const map = screen.getByRole('tab', { name: 'Session map' });
  expect(overview).toHaveAttribute('aria-selected', 'true');
  const bodyScroll = screen.getByTestId('euiFlyoutBodyOverflow');
  bodyScroll.style.overflowY = 'auto';
  bodyScroll.scrollTop = 180;
  fireEvent.click(timeline);
  expect(timeline).toHaveAttribute('aria-selected', 'true');
  expect(bodyScroll.scrollTop).toBe(0);
  expect(screen.getByText('Timeline starts at the top')).toBeVisible();
  expect(map).toBeVisible();
  fireEvent.click(overview);
  expect(bodyScroll.scrollTop).toBe(180);
  fireEvent.click(screen.getByRole('button', { name: /ls reports/ }));
  const locate = screen.getByRole('button', { name: 'Locate in timeline' });
  fireEvent.click(locate);
  expect(screen.getByText('Timeline located vendor-1|call-1')).toBeVisible();
  fireEvent.click(overview);
  expect(locate).toHaveFocus();
  expect(locate).toBeVisible();
});

it('keeps one lead alert visible and places the show and hide control after the alert list', () => {
  renderConversation();
  const panel = screen.getByRole('tabpanel');
  expect(within(panel).getAllByTestId('alertCard')).toHaveLength(1);
  expect(within(panel).getByText('Rule 1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Show 4 more' }));
  const cards = within(panel).getAllByTestId('alertCard');
  expect(cards).toHaveLength(5);
  const hide = screen.getByRole('button', { name: 'Hide' });
  expect(cards[4].compareDocumentPosition(hide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(hide);
  expect(within(panel).getAllByTestId('alertCard')).toHaveLength(1);
});

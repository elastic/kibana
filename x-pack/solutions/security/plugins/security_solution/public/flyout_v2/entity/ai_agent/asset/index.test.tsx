/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { useAssetSessions } from '../../../../entity_analytics/components/ai_security/hooks/use_asset_sessions';
import type { ReviewAlert } from '../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import type { AgentGroupRow } from '../../../../entity_analytics/components/ai_security/types';
import { AiAssetFlyout } from '.';

const openAiAgentSessionFlyout = jest.fn();
const openUserFlyout = jest.fn();
jest.mock('../../../use_flyout_api', () => ({
  useFlyoutApi: () => ({ openAiAgentSessionFlyout, openUserFlyout }),
}));
jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_asset_sessions');
jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_source_packages', () => ({
  useSourcePackages: () => new Map(),
}));
jest.mock('../../../../common/components/formatted_date', () => ({
  FormattedRelativePreferenceDate: ({ value }: { value: string }) => <time>{value}</time>,
}));

const row: AgentGroupRow = {
  kind: 'account',
  key: 'account|claude_code|avery@example.org',
  toolName: 'claude_code',
  accountEmail: 'avery@example.org',
  sources: ['claude_code'],
  counts: { conversation: 1 },
  unattendedSessions: 0,
  machines: [],
  openAlerts: 0,
  recentSevereAlerts: 0,
};
const conversation: SessionRecord = {
  kind: 'conversation',
  id: 'conversation-1',
  vendorSessionId: 'conversation-1',
  agentName: 'claude_code',
  sources: ['claude_code'],
  start: '2026-12-01T10:00:00.000Z',
};
const launch: SessionRecord = {
  kind: 'endpoint_launch',
  id: 'launch-1',
  processEntityId: 'launch-1',
  hostId: 'machine-id',
  hostName: 'workstation',
  agentName: 'claude_code',
  sources: ['endpoint'],
  start: '2026-12-03T10:00:00.000Z',
};
const finding: PolicyFinding = {
  policyId: 'claude-code-outside-domain',
  ruleId: 'test-rule',
  actionKey: 'conversation-1|call-2',
  conversationId: conversation.id,
  revision: 1,
  latestRevision: 1,
  evaluations: 1,
  groupHash: 'test-group',
  stillMatches: true,
  source: 'claude_code',
};
const alert: ReviewAlert = {
  id: 'alert-1',
  ruleName: 'Suspicious process',
  severity: 'critical',
  workflowStatus: 'open',
  timestamp: '2026-12-03T11:00:00.000Z',
  ancestry: ['launch-1'],
  sourceIds: [],
};
type Read = ReturnType<typeof useAssetSessions>;

const setRead = (overrides: Partial<Read>) =>
  jest.mocked(useAssetSessions).mockReturnValue(overrides as Read);

const renderAsset = (overrides: Partial<React.ComponentProps<typeof AiAssetFlyout>> = {}) =>
  render(
    <AiAssetFlyout row={row} alerts={[]} findings={[]} onViewActivity={jest.fn()} {...overrides} />
  );

beforeEach(() => {
  jest.clearAllMocks();
  setRead({ data: { records: [], partial: false, took: 1 } });
});

it('shows the recorded account and source, and calls View in Activity', () => {
  const onViewActivity = jest.fn();
  renderAsset({ onViewActivity });
  expect(screen.getByTestId('aiAssetFlyout')).toHaveTextContent('Claude Code');
  expect(screen.getByText('avery@example.org')).toBeInTheDocument();
  expect(screen.getByTestId('aiAgentsSeenBy')).toBeInTheDocument();
  expect(screen.queryByTestId('aiAssetPerson')).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId('aiAssetViewActivity'));
  expect(onViewActivity).toHaveBeenCalledTimes(1);
});

it('links the resolved person and shows their risk alongside the recorded account', () => {
  renderAsset({
    row: {
      ...row,
      person: { entityId: 'user:avery', name: 'Avery Example', emails: ['avery@example.org'] },
      personRisk: { score: 57.05 },
    },
  });
  expect(screen.getByText('avery@example.org')).toBeInTheDocument();
  expect(screen.getByText('57.05')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('aiAssetPerson'));
  expect(openUserFlyout).toHaveBeenCalledWith(
    expect.objectContaining({ entityId: 'user:avery', mode: 'resolved' })
  );
});

it('shows a loading state while the request is pending', () => {
  setRead({ isLoading: true });
  renderAsset();
  expect(screen.getByRole('progressbar')).toBeInTheDocument();
  expect(screen.queryByText('No sessions in this window.')).not.toBeInTheDocument();
});

it('shows an empty window after a successful read with no sessions', () => {
  renderAsset();
  expect(screen.getByText('No sessions in this window.')).toBeInTheDocument();
});

it('keeps sessions in a partial read and labels a mock asset', () => {
  setRead({ data: { records: [conversation], partial: true, took: 1 } });
  renderAsset({ row: { ...row, mockOnly: true } });
  expect(
    screen.getByText('Some source records could not be read. Results and counts may be incomplete.')
  ).toBeInTheDocument();
  expect(screen.getByTestId('aiAssetSession')).toBeInTheDocument();
  expect(screen.getByTestId('aiSecurityMockBadge')).toBeInTheDocument();
});

it('shows an error when no result could be loaded', () => {
  setRead({ isError: true });
  renderAsset();
  expect(screen.getByText('The sessions could not be loaded.')).toBeInTheDocument();
  expect(screen.queryByText('No sessions in this window.')).not.toBeInTheDocument();
});

it('orders sessions by start, shows their machine and evidence, and opens a session', () => {
  setRead({ data: { records: [conversation, launch], partial: false, took: 1 } });
  renderAsset({ alerts: [alert], findings: [finding] });
  const [newest, oldest] = screen.getAllByTestId('aiAssetSession');
  expect(newest).toHaveTextContent('Endpoint activity');
  expect(oldest).toHaveTextContent('Conversation');
  expect(screen.getByText(/workstation/)).toBeInTheDocument();
  expect(screen.getByText('1 alert')).toBeInTheDocument();
  expect(screen.getByText('Policy finding · 1')).toBeInTheDocument();
  fireEvent.click(newest);
  expect(openAiAgentSessionFlyout).toHaveBeenCalledWith(
    expect.objectContaining({ sessionId: launch.id })
  );
});

it('shows current evidence in severity order and keeps the alert ID and action key when opening', () => {
  setRead({ data: { records: [conversation, launch], partial: false, took: 1 } });
  renderAsset({
    alerts: [
      alert,
      { ...alert, id: 'closed', workflowStatus: 'closed', ruleName: 'Closed rule' },
      { ...alert, id: 'outside', ancestry: ['outside'], ruleName: 'Another asset' },
    ],
    findings: [
      finding,
      { ...finding, actionKey: 'old', stillMatches: false },
      { ...finding, actionKey: 'different', conversationId: 'different' },
    ],
  });
  const openAlert = screen.getByTestId('aiAssetAlert');
  const openFinding = screen.getByTestId('aiAssetFinding');
  expect(
    openAlert.compareDocumentPosition(openFinding) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(screen.queryByText('Closed rule')).not.toBeInTheDocument();
  expect(screen.queryByText('Another asset')).not.toBeInTheDocument();
  fireEvent.click(openAlert);
  expect(openAiAgentSessionFlyout).toHaveBeenLastCalledWith(
    expect.objectContaining({ sessionId: launch.id, alertId: alert.id })
  );
  fireEvent.click(openFinding);
  expect(openAiAgentSessionFlyout).toHaveBeenLastCalledWith(
    expect.objectContaining({ sessionId: conversation.id, actionKey: finding.actionKey })
  );
});

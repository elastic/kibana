/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { useAssetEntityContext } from '../../../../entity_analytics/components/ai_security/hooks/use_asset_entity_context';
import { useAssetSessions } from '../../../../entity_analytics/components/ai_security/hooks/use_asset_sessions';
import type { ReviewAlert } from '../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import type { AgentGroupRow } from '../../../../entity_analytics/components/ai_security/types';
import { getAgentFlyoutTitle } from '../../../../entity_analytics/components/ai_security/components/ai_agents_table';
import { AiAssetFlyout } from '.';

const openAiAgentSessionFlyoutAsChild = jest.fn();
const openUserFlyoutAsChild = jest.fn();
const openHostFlyoutAsChild = jest.fn();
jest.mock('../../../use_flyout_api', () => ({
  useFlyoutApi: () => ({
    openAiAgentSessionFlyoutAsChild,
    openUserFlyoutAsChild,
    openHostFlyoutAsChild,
  }),
}));
jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_asset_sessions');
jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_asset_entity_context');
jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_source_packages', () => ({
  useSourcePackages: () => new Map(),
}));
jest.mock('../../../../common/components/formatted_date', () => ({
  PreferenceFormattedDateFromPrimitive: ({ value }: { value: string }) => <time>{value}</time>,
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
    <EuiProvider>
      <AiAssetFlyout
        row={row}
        alerts={[]}
        findings={[]}
        onViewActivity={jest.fn()}
        {...overrides}
      />
    </EuiProvider>
  );

beforeEach(() => {
  jest.clearAllMocks();
  setRead({ data: { records: [], partial: false, took: 1 } });
  jest.mocked(useAssetEntityContext).mockReturnValue({ hosts: new Map(), partial: false });
});

it('shows the recorded account and source, and calls View in Activity', () => {
  const onViewActivity = jest.fn();
  renderAsset({ onViewActivity });
  expect(screen.getByTestId('aiAssetFlyout')).toHaveTextContent('Claude Code');
  expect(screen.getByText('avery@example.org')).toBeInTheDocument();
  expect(screen.getByTestId('aiAgentsSeenBy')).toBeInTheDocument();
  expect(screen.queryByTestId('aiAssetPerson')).not.toBeInTheDocument();
  expect(screen.queryByText('Host risk score')).not.toBeInTheDocument();
  expect(screen.queryByText(/asset criticality/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId('aiAssetViewActivity'));
  expect(onViewActivity).toHaveBeenCalledTimes(1);
});

it('links the resolved person and shows their risk alongside the recorded account', () => {
  renderAsset({
    row: {
      ...row,
      person: {
        entityId: 'user:avery',
        name: 'Avery Example',
        emails: ['avery@example.org'],
        criticality: 'high_impact',
      },
      personRisk: { score: 57.05 },
      accountEntityId: 'user:claude_code:avery@example.org',
    },
  });
  expect(screen.getByText('avery@example.org')).toBeInTheDocument();
  expect(screen.getByText('User risk score')).toBeInTheDocument();
  expect(screen.getByText('57.05')).toBeInTheDocument();
  expect(screen.getByText('Moderate')).toBeInTheDocument();
  expect(screen.getByText('User asset criticality')).toBeInTheDocument();
  expect(screen.getByText(/high impact/i)).toBeInTheDocument();
  expect(screen.queryByText('Host asset criticality')).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId('aiAssetRecordedAccount'));
  expect(openUserFlyoutAsChild).toHaveBeenCalledWith(
    expect.objectContaining({ entityId: 'user:claude_code:avery@example.org' }),
    { useMainHistory: true }
  );
  fireEvent.click(screen.getByTestId('aiAssetPerson'));
  expect(openUserFlyoutAsChild).toHaveBeenCalledWith(
    expect.objectContaining({ entityId: 'user:avery', mode: 'resolved' }),
    { useMainHistory: true }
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
  setRead({
    data: { records: [conversation, launch], partial: false, took: 1 },
  });
  renderAsset({ alerts: [alert], findings: [finding] });
  const [newest, oldest] = screen.getAllByTestId('aiAssetSession');
  expect(newest).toHaveTextContent('Endpoint activity');
  expect(oldest).toHaveTextContent('Conversation');
  const [hostLink] = screen.getAllByTestId('aiAssetHost');
  expect(hostLink).toHaveTextContent('workstation');
  fireEvent.click(hostLink);
  expect(openHostFlyoutAsChild).toHaveBeenCalledWith(
    expect.objectContaining({ entityId: 'host:machine-id' }),
    { useMainHistory: true }
  );
  expect(screen.getByTestId('aiAssetSessionAlertCount')).toHaveTextContent('1 alert');
  expect(screen.getByTestId('aiAssetSessionFindingCount')).toHaveTextContent('1 policy finding');
  fireEvent.click(newest);
  expect(openAiAgentSessionFlyoutAsChild).toHaveBeenCalledWith(
    expect.objectContaining({ sessionId: launch.id })
  );
});

it('shows current evidence in severity order and keeps the alert ID and action key when opening', () => {
  setRead({
    data: { records: [conversation, launch], partial: false, took: 1 },
  });
  renderAsset({
    alerts: [
      alert,
      {
        ...alert,
        id: 'closed',
        workflowStatus: 'closed',
        ruleName: 'Closed rule',
      },
      {
        ...alert,
        id: 'outside',
        ancestry: ['outside'],
        ruleName: 'Another asset',
      },
    ],
    findings: [
      finding,
      { ...finding, actionKey: 'old', stillMatches: false },
      { ...finding, actionKey: 'different', conversationId: 'different' },
    ],
  });
  const openAlert = screen.getByTestId('aiAssetAlert');
  expect(screen.getByTestId('aiNeedsAttentionCounts')).toHaveTextContent('1 alert · 1 policy finding');
  // two rows are no more than the list shows, so nothing hides behind a button
  expect(screen.queryByTestId('aiNeedsAttentionMore')).not.toBeInTheDocument();
  const openFinding = screen.getByTestId('aiAssetFinding');
  expect(screen.queryByText('Closed rule')).not.toBeInTheDocument();
  expect(screen.queryByText('Another asset')).not.toBeInTheDocument();
  fireEvent.click(openAlert);
  expect(openAiAgentSessionFlyoutAsChild).toHaveBeenLastCalledWith(
    expect.objectContaining({
      sessionId: launch.id,
      alertId: alert.id,
      initialAlert: alert,
    })
  );
  fireEvent.click(openFinding);
  expect(openAiAgentSessionFlyoutAsChild).toHaveBeenLastCalledWith(
    expect.objectContaining({
      sessionId: conversation.id,
      actionKey: finding.actionKey,
      initialFinding: finding,
    })
  );
});

it('uses a prompt and observed model requests for titles and keeps location coverage qualified', () => {
  setRead({
    data: {
      records: [
        {
          ...conversation,
          firstPrompt: 'What stopped the release?\nCheck the overnight job.',
          hostId: 'machine-id',
          hostName: 'build-worker',
          processEntityId: 'launch-2',
          sources: ['claude_code', 'endpoint'],
          requesterEmail: 'avery@example.org',
          launchType: 'ssh',
          interactive: true,
          userName: 'avery',
        },
        {
          ...conversation,
          id: 'conversation-2',
          start: '2026-12-01T10:10:00.000Z',
          hostId: 'client-id',
          hostName: 'client-telemetry',
          models: ['claude-sonnet-5-5'],
          requests: 2,
        },
      ],
      partial: true,
      took: 1,
    },
  });
  renderAsset();
  expect(screen.getAllByTestId('aiAssetSession').map(({ textContent }) => textContent)).toEqual([
    '2 requests to claude-sonnet-5-5',
    '“What stopped the release? Check the overnight job.”',
  ]);
  expect(screen.getByText(/Authentication unverified/)).toBeInTheDocument();
  expect(screen.getByText('1 with location unreported')).toBeInTheDocument();
  expect(screen.getByText('Execution location coverage is incomplete.')).toBeInTheDocument();
  expect(screen.getByText(/Interactive SSH · avery on/)).toBeInTheDocument();
  expect(screen.queryByText('client-telemetry')).not.toBeInTheDocument();
});

it('shows explicit hosted execution and host metadata while keeping other locations expandable', () => {
  jest.mocked(useAssetEntityContext).mockReturnValue({
    hosts: new Map([
      [
        'machine-id',
        {
          os: 'Amazon Linux 2023',
          cloudProvider: 'aws',
          riskLevel: 'Moderate',
          riskScore: 45.8256,
          criticality: 'medium_impact',
        },
      ],
    ]),
    partial: false,
  });
  setRead({
    data: {
      records: [
        launch,
        {
          ...conversation,
          kind: 'agent_run',
          hostedService: 'release-agent',
          agentId: 'deployment-id',
        },
      ],
      partial: false,
      took: 1,
    },
  });
  renderAsset({ storeInstalled: true });
  const header = screen.getByTestId('aiAssetFlyout');
  expect(header).toHaveTextContent('Amazon Linux 2023 · aws');
  expect(header).toHaveTextContent(/Host risk score\s*Moderate\s*45.83/);
  expect(header).toHaveTextContent(/Host asset criticality\s*Medium impact/i);
  expect(screen.queryByText('User asset criticality')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '1 more location' }));
  expect(header).toHaveTextContent('Hosted service · release-agent');
});

it('filters the list by the text a row says and says how many are shown', () => {
  setRead({ data: { records: [conversation, launch], partial: false, took: 1 } });
  renderAsset({ alerts: [alert], findings: [finding] });
  expect(screen.getAllByTestId('aiAssetSessionRow')).toHaveLength(2);
  const search = screen.getByTestId('aiAssetSessionSearch');
  fireEvent.change(search, { target: { value: 'suspicious process' } });
  // The rule name of an alert on a conversation is searchable.
  expect(screen.getAllByTestId('aiAssetSessionRow')).toHaveLength(1);
  expect(screen.getByText('Showing 1 of 2')).toBeInTheDocument();
  fireEvent.change(search, { target: { value: 'zzz-nothing' } });
  expect(screen.queryAllByTestId('aiAssetSessionRow')).toHaveLength(0);
  expect(screen.getByTestId('aiAssetSessionNoMatch')).toBeInTheDocument();
});

it('says under the title which agent it is when the account block would not', () => {
  renderAsset({
    row: {
      ...row,
      kind: 'install',
      key: 'install|claude_code|machine-id|aquinn',
      accountEmail: undefined,
      hostId: 'machine-id',
      hostName: 'dev-aquinn-01',
      userName: 'aquinn',
    },
  });
  expect(screen.getByTestId('aiAssetSubtitle')).toHaveTextContent('aquinn on dev-aquinn-01');
});

it('adds no second copy of the account under the title', () => {
  renderAsset();
  expect(screen.queryByTestId('aiAssetSubtitle')).not.toBeInTheDocument();
});

it('titles every flyout for an agent with the tool and what tells it apart', () => {
  expect(getAgentFlyoutTitle(row)).toBe('Claude Code · avery@example.org');
  expect(getAgentFlyoutTitle({ ...row, person: { name: 'Avery Quinn' } as never })).toBe(
    'Claude Code · Avery Quinn'
  );
  expect(
    getAgentFlyoutTitle({ ...row, kind: 'install', userName: 'aquinn', hostName: 'dev-aquinn-01' })
  ).toBe('Claude Code · aquinn on dev-aquinn-01');
  expect(getAgentFlyoutTitle({ ...row, kind: 'hosted', agentId: 'agent_8f2c' })).toBe(
    'Claude Code · agent_8f2c'
  );
});

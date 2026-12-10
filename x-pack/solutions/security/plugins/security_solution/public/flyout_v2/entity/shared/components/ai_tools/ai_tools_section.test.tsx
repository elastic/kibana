/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { getFlyoutManagerStore } from '@elastic/eui';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PolicyFinding } from '../../../../../../common/entity_analytics/ai_security/policies/policy_types';
import {
  riskInputKey,
  useFindingsRiskSummaries,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_ai_tools';
import { usePolicyFindings } from '../../../../../entity_analytics/components/ai_security/hooks/use_policies';
import type { ReviewAlert } from '../../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import type { SessionRecord } from '../../../../../entity_analytics/components/ai_security/sessions/session_records';
import { useSessionAlerts } from '../../../../../entity_analytics/components/ai_security/sessions/use_session_alerts';
import { AiToolsSection } from './ai_tools_section';

const openAiAgentSessionFlyoutAsChild = jest.fn();
const openAiAssetFlyout = jest.fn();
jest.mock('../../../../use_flyout_api', () => ({
  useFlyoutApi: () => ({ openAiAgentSessionFlyoutAsChild, openAiAssetFlyout }),
}));
jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  getFlyoutManagerStore: jest.fn(),
}));
jest.mock('../../../../../common/components/links', () => ({
  SecuritySolutionLinkAnchor: ({
    children,
    onClick,
    ...rest
  }: React.PropsWithChildren<{ onClick?: () => void; 'data-test-subj'?: string }>) => (
    <a href="#activity" onClick={onClick} data-test-subj={rest['data-test-subj']}>
      {children}
    </a>
  ),
}));
jest.mock('../../../../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { application: { navigateToApp: jest.fn() } } }),
}));
jest.mock(
  '../../../../../entity_analytics/components/ai_security/hooks/use_requester_people',
  () => ({
    getRequesterKey: (tool: string, email: string) => `${tool}|${email}`,
    useRequesterPeople: () => ({ data: { installed: true, byAccount: new Map() } }),
  })
);
jest.mock('../../../../../common/components/formatted_date', () => ({
  FormattedRelativePreferenceDate: ({ value }: { value: string }) => <time>{value}</time>,
}));
jest.mock('../../../../../entity_analytics/components/ai_security/hooks/use_policies', () => ({
  useApprovedLists: () => ({}),
  usePolicyFindings: jest.fn(),
}));
jest.mock(
  '../../../../../entity_analytics/components/ai_security/sessions/use_session_alerts',
  () => ({
    useSessionAlerts: jest.fn(),
  })
);
jest.mock('../../../../../entity_analytics/components/ai_security/hooks/use_ai_tools', () => ({
  ...jest.requireActual(
    '../../../../../entity_analytics/components/ai_security/hooks/use_ai_tools'
  ),
  useFindingsRiskSummaries: jest.fn(),
}));

const session: SessionRecord = {
  id: 'conversation-session-1',
  vendorSessionId: 'conversation-1',
  kind: 'conversation',
  agentName: 'claude_code',
  requesterEmail: 'avery@example.org',
  sources: ['claude_code'],
  start: '2026-12-03T11:00:00Z',
};
const alert: ReviewAlert = {
  id: 'alert-1',
  index: 'alerts-index',
  ruleName: 'Permission Mode Changed to Bypass',
  severity: 'medium',
  workflowStatus: 'open',
  timestamp: session.start,
  sessionId: session.vendorSessionId,
  ancestry: [],
  sourceIds: [],
};
const finding: PolicyFinding = {
  policyId: 'claude-code-outside-domain',
  ruleId: 'policy-rule',
  actionKey: 'conversation-1|call-2',
  groupHash: 'group-2',
  revision: 1,
  latestRevision: 1,
  evaluations: 1,
  stillMatches: true,
  source: 'claude_code',
  account: session.requesterEmail,
  conversationId: session.vendorSessionId,
};

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useSessionAlerts)
    .mockReturnValue({ data: [alert] } as unknown as ReturnType<typeof useSessionAlerts>);
  jest.mocked(usePolicyFindings).mockReturnValue({
    data: { findings: [finding], ruleEvents: 1 },
  } as unknown as ReturnType<typeof usePolicyFindings>);
  jest
    .mocked(useFindingsRiskSummaries)
    .mockReturnValue([{ state: 'in_score', contribution: 8.32 }]);
});

const rowOf = (name: string) =>
  within(
    screen.getAllByTestId('aiNeedsAttentionRow').find((row) => row.textContent?.includes(name))!
  );

it('lists the alert and the finding in one list, and says once that all of them counted in the score', () => {
  render(
    <AiToolsSection
      sessions={[session]}
      riskInputIds={new Set([riskInputKey('alerts-index', alert.id)])}
      entityIds={['user:avery']}
    />
  );

  expect(screen.getByTestId('aiNeedsAttentionCounts')).toHaveTextContent(
    '1 alert · 1 policy finding'
  );
  expect(screen.getByTestId('aiNeedsAttentionNote')).toHaveTextContent(
    'All 2 counted in the latest risk score.'
  );
  const alertRow = rowOf('Permission Mode Changed to Bypass');
  expect(alertRow.getByText('Medium')).toBeInTheDocument();
  // no mark on a row that counted
  expect(alertRow.getByText(/^Alert/)).toHaveTextContent(/^Alert · Claude Code$/);
  fireEvent.click(alertRow.getByTestId('aiToolsSectionAlert'));
  expect(openAiAgentSessionFlyoutAsChild).toHaveBeenLastCalledWith(
    expect.objectContaining({ sessionId: session.id, alertId: alert.id, initialAlert: alert })
  );

  const findingRow = rowOf('Claude Code tool call through an');
  expect(findingRow.getByText(/^Policy finding/)).toHaveTextContent(
    'Policy finding · Claude Code · +8.32 to the score'
  );
  expect(useFindingsRiskSummaries).toHaveBeenCalledWith([finding], expect.any(Function));
  fireEvent.click(findingRow.getByTestId('aiToolsSectionFinding'));
  expect(openAiAgentSessionFlyoutAsChild).toHaveBeenLastCalledWith(
    expect.objectContaining({
      sessionId: session.id,
      actionKey: finding.actionKey,
      initialFinding: finding,
    })
  );
});

it('says "not counted" only on a row that differs, and counts how many did', () => {
  jest.mocked(useFindingsRiskSummaries).mockReturnValue([{ state: 'not_in_score' }]);
  render(
    <AiToolsSection
      sessions={[session]}
      riskInputIds={new Set([riskInputKey('alerts-index', alert.id)])}
    />
  );
  expect(screen.getByTestId('aiNeedsAttentionNote')).toHaveTextContent(
    '1 of 2 counted in the latest risk score.'
  );
  expect(rowOf('Claude Code tool call through an').getByText(/^Policy finding/)).toHaveTextContent(
    'Policy finding · Claude Code · not counted'
  );
  expect(screen.getAllByTestId('aiToolsSectionNotCounted')).toHaveLength(1);
});

it('has no line when nothing counted or there is no score to compare', () => {
  jest.mocked(useFindingsRiskSummaries).mockReturnValue([{ state: 'not_in_score' }]);
  render(<AiToolsSection sessions={[session]} riskInputIds={new Set()} />);
  expect(screen.queryByTestId('aiNeedsAttentionNote')).not.toBeInTheDocument();

  jest.mocked(useFindingsRiskSummaries).mockReturnValue([undefined]);
  render(<AiToolsSection sessions={[session]} />);
  expect(screen.queryByTestId('aiNeedsAttentionNote')).not.toBeInTheDocument();
});

it('gives a finding with no session to open a plain name', () => {
  jest.mocked(usePolicyFindings).mockReturnValue({
    data: { findings: [{ ...finding, conversationId: 'elsewhere' }], ruleEvents: 1 },
  } as unknown as ReturnType<typeof usePolicyFindings>);
  render(<AiToolsSection sessions={[session]} />);
  const name = 'Claude Code tool call through an account outside the approved domains';
  expect(screen.getByText(name)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
});

it('opens the agent a row is about from its name', () => {
  render(<AiToolsSection sessions={[session]} />);
  fireEvent.click(screen.getByTestId('aiToolsSectionOpenAgent'));
  expect(openAiAssetFlyout).toHaveBeenCalledTimes(1);
  expect(openAiAssetFlyout).toHaveBeenLastCalledWith(
    expect.objectContaining({
      title: 'Claude Code · avery@example.org',
      storeInstalled: true,
      row: expect.objectContaining({ toolName: 'claude_code', accountEmail: 'avery@example.org' }),
    })
  );
});

it('has no line when the score has no word on one of the rows', () => {
  // The finding is outside the saved inputs, so the heading's 2 cannot be compared with the score.
  jest.mocked(useFindingsRiskSummaries).mockReturnValue([{ state: 'outside_saved_inputs' }]);
  render(
    <AiToolsSection
      sessions={[session]}
      riskInputIds={new Set([riskInputKey('alerts-index', alert.id)])}
    />
  );
  expect(screen.getByTestId('aiNeedsAttentionCounts')).toHaveTextContent(
    '1 alert · 1 policy finding'
  );
  expect(screen.queryByTestId('aiNeedsAttentionNote')).not.toBeInTheDocument();
});

it('closes every open flyout when the link to the machine’s activity is followed', () => {
  const closeAllFlyouts = jest.fn();
  jest
    .mocked(getFlyoutManagerStore)
    .mockReturnValue({ closeAllFlyouts } as unknown as ReturnType<typeof getFlyoutManagerStore>);
  render(<AiToolsSection sessions={[session]} machine={{ hostId: 'ci-build-01' }} />);

  expect(closeAllFlyouts).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('aiToolsSectionViewActivity'));
  expect(closeAllFlyouts).toHaveBeenCalledTimes(1);
});

it('says "not counted" on no row where there is no score to compare, such as with Entity Store off', () => {
  jest.mocked(useFindingsRiskSummaries).mockReturnValue([{ state: 'not_in_score' }]);
  render(<AiToolsSection sessions={[session]} />);

  expect(screen.getByTestId('aiNeedsAttentionCounts')).toHaveTextContent(
    '1 alert · 1 policy finding'
  );
  expect(screen.queryByTestId('aiNeedsAttentionNote')).not.toBeInTheDocument();
  expect(screen.queryByTestId('aiToolsSectionNotCounted')).not.toBeInTheDocument();
  expect(rowOf('Claude Code tool call through an').getByText(/^Policy finding/)).toHaveTextContent(
    /^Policy finding · Claude Code$/
  );
});

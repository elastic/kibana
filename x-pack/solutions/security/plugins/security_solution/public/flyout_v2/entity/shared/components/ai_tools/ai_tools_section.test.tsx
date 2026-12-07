/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PolicyFinding } from '../../../../../../common/entity_analytics/ai_security/policies/policy_types';
import {
  riskInputKey,
  useFindingContribution,
  useFindingInRiskScore,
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
  useFindingInRiskScore: jest.fn(),
  useFindingContribution: jest.fn(),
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
  jest.mocked(useFindingInRiskScore).mockReturnValue({
    data: 'in_score',
  } as unknown as ReturnType<typeof useFindingInRiskScore>);
  jest.mocked(useFindingContribution).mockReturnValue({
    data: 8.32,
  } as unknown as ReturnType<typeof useFindingContribution>);
});

it('groups each detection with its severity, attribution and exact session action', () => {
  render(
    <AiToolsSection
      sessions={[session]}
      riskInputIds={new Set([riskInputKey('alerts-index', alert.id)])}
      entityIds={['user:avery']}
    />
  );

  const alertRow = within(screen.getByTestId('aiToolsSectionAlert'));
  expect(alertRow.getByText('Medium')).toBeInTheDocument();
  expect(alertRow.getByText('In latest risk score')).toBeInTheDocument();
  fireEvent.click(alertRow.getByRole('button', { name: `Open session for ${alert.ruleName}` }));
  expect(openAiAgentSessionFlyoutAsChild).toHaveBeenLastCalledWith(
    expect.objectContaining({ sessionId: session.id, alertId: alert.id, initialAlert: alert })
  );

  const findingRow = within(screen.getByTestId('aiToolsSectionFinding'));
  expect(findingRow.getByText('In latest risk score')).toBeInTheDocument();
  expect(findingRow.getByTestId('aiFindingContribution')).toHaveTextContent('8.32');
  expect(useFindingContribution).toHaveBeenCalledWith(
    finding,
    expect.arrayContaining(['user:avery'])
  );
  fireEvent.click(findingRow.getByRole('button', { name: /^Open action for / }));
  expect(openAiAgentSessionFlyoutAsChild).toHaveBeenLastCalledWith(
    expect.objectContaining({
      sessionId: session.id,
      actionKey: finding.actionKey,
      initialFinding: finding,
    })
  );
});

it('retains the distinction between an omitted alert and an unavailable score comparison', () => {
  const { rerender } = render(<AiToolsSection sessions={[session]} riskInputIds={new Set()} />);
  const alertRow = within(screen.getByTestId('aiToolsSectionAlert'));
  expect(alertRow.getByText('Not in the score’s returned inputs')).toBeInTheDocument();
  rerender(<AiToolsSection sessions={[session]} />);
  expect(alertRow.queryByTestId('aiToolsSectionInRisk')).not.toBeInTheDocument();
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

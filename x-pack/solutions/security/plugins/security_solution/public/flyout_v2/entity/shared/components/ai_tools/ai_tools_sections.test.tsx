/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import {
  riskInputKey,
  useAiToolSessions,
  useFindingsRiskSummaries,
  useLatestRiskInputIds,
  usePersonAiAccounts,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_ai_tools';
import { usePolicyFindings } from '../../../../../entity_analytics/components/ai_security/hooks/use_policies';
import type { ReviewAlert } from '../../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import type { SessionRecord } from '../../../../../entity_analytics/components/ai_security/sessions/session_records';
import { useSessionAlerts } from '../../../../../entity_analytics/components/ai_security/sessions/use_session_alerts';
import type { PolicyFinding } from '../../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { HostAiToolsSection, UserAiToolsSection } from './ai_tools_sections';

jest.mock('../../../../use_flyout_api', () => ({ useFlyoutApi: () => ({}) }));
jest.mock('../../../../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { application: { navigateToApp: jest.fn() } } }),
}));
jest.mock('../../../../../common/components/links', () => ({
  SecuritySolutionLinkAnchor: ({ children }: React.PropsWithChildren<unknown>) => (
    <a href="#activity">{children}</a>
  ),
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
  () => ({ useSessionAlerts: jest.fn() })
);
jest.mock('../../../../../entity_analytics/components/ai_security/hooks/use_ai_tools', () => ({
  ...jest.requireActual(
    '../../../../../entity_analytics/components/ai_security/hooks/use_ai_tools'
  ),
  useAiToolSessions: jest.fn(),
  useLatestRiskInputIds: jest.fn(),
  usePersonAiAccounts: jest.fn(),
  useFindingsRiskSummaries: jest.fn(),
}));

const session: SessionRecord = {
  id: 'machine-session-1',
  vendorSessionId: 'conversation-1',
  kind: 'conversation',
  agentName: 'claude_code',
  hostId: 'ci-build-01',
  hostName: 'ci-build-01',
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

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useAiToolSessions)
    .mockReturnValue({ data: [session], partial: false } as unknown as ReturnType<
      typeof useAiToolSessions
    >);
  jest
    .mocked(useSessionAlerts)
    .mockReturnValue({ data: [alert] } as unknown as ReturnType<typeof useSessionAlerts>);
  jest.mocked(usePolicyFindings).mockReturnValue({
    data: { findings: [], ruleEvents: 0 },
  } as unknown as ReturnType<typeof usePolicyFindings>);
  jest.mocked(useFindingsRiskSummaries).mockReturnValue([]);
  jest.mocked(useLatestRiskInputIds).mockReturnValue({
    data: new Set([riskInputKey('alerts-index', alert.id)]),
  } as unknown as ReturnType<typeof useLatestRiskInputIds>);
});

describe('HostAiToolsSection', () => {
  it('compares the rows with the host’s own risk inputs, and gives the heading’s total', () => {
    render(
      <HostAiToolsSection
        hostId="ci-build-01"
        hostName="ci-build-01"
        entityId="host:ci-build-01"
        storeOn
      />
    );

    expect(useLatestRiskInputIds).toHaveBeenCalledWith('host:ci-build-01');
    expect(screen.getByTestId('aiNeedsAttentionCounts')).toHaveTextContent('1 alert');
    expect(screen.getByTestId('aiNeedsAttentionNote')).toHaveTextContent(
      'All 1 counted in the latest risk score.'
    );
  });

  it('says a row did not count when the host’s inputs do not hold it', () => {
    jest.mocked(useLatestRiskInputIds).mockReturnValue({
      data: new Set(),
    } as unknown as ReturnType<typeof useLatestRiskInputIds>);
    render(<HostAiToolsSection hostId="ci-build-01" entityId="host:ci-build-01" storeOn />);

    expect(screen.getByTestId('aiToolsSectionNotCounted')).toBeInTheDocument();
    expect(screen.queryByTestId('aiNeedsAttentionNote')).not.toBeInTheDocument();
  });

  it('reads no inputs and shows no line with Entity Store off', () => {
    render(<HostAiToolsSection hostId="ci-build-01" hostName="ci-build-01" />);

    expect(useLatestRiskInputIds).toHaveBeenCalledWith(undefined);
    expect(screen.getByTestId('aiNeedsAttentionCounts')).toHaveTextContent('1 alert');
    expect(screen.queryByTestId('aiNeedsAttentionNote')).not.toBeInTheDocument();
    expect(screen.queryByTestId('aiToolsSectionNotCounted')).not.toBeInTheDocument();
  });
});

describe('UserAiToolsSection', () => {
  it('says "not counted" on no row with Entity Store off', () => {
    const mine: SessionRecord = { ...session, requesterEmail: 'avery@example.org' };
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
      account: mine.requesterEmail,
      conversationId: mine.vendorSessionId,
    };
    jest
      .mocked(useAiToolSessions)
      .mockReturnValue({ data: [mine], partial: false } as unknown as ReturnType<
        typeof useAiToolSessions
      >);
    jest.mocked(usePersonAiAccounts).mockReturnValue({} as ReturnType<typeof usePersonAiAccounts>);
    jest.mocked(usePolicyFindings).mockReturnValue({
      data: { findings: [finding], ruleEvents: 1 },
    } as unknown as ReturnType<typeof usePolicyFindings>);
    jest.mocked(useFindingsRiskSummaries).mockReturnValue([{ state: 'not_in_score' }]);
    render(<UserAiToolsSection userName="ec2-user" storeOn={false} />);

    expect(screen.getByTestId('aiNeedsAttentionCounts')).toHaveTextContent(
      '1 alert · 1 policy finding'
    );
    expect(screen.queryByTestId('aiNeedsAttentionNote')).not.toBeInTheDocument();
    expect(screen.queryByTestId('aiToolsSectionNotCounted')).not.toBeInTheDocument();
  });
});

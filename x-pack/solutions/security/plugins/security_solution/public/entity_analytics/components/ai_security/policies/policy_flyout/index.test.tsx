/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useFlyoutApi } from '../../../../../flyout_v2/use_flyout_api';
import { useKibana } from '../../../../../common/lib/kibana';
import type { PolicyFinding } from '../../../../../../common/entity_analytics/ai_security/policies/policy_types';
import {
  usePolicies,
  usePolicyFindings,
  usePolicyPreview,
  usePolicyRevision,
} from '../../hooks/use_policies';
import { useSessionById } from '../../hooks/use_scoped_sessions';
import type { PolicyRule } from '../policies_api';
import { AiPolicyFlyout } from '.';

jest.mock('../../../../../flyout_v2/use_flyout_api', () => ({ useFlyoutApi: jest.fn() }));
jest.mock('../../../../../common/lib/kibana', () => ({ useKibana: jest.fn() }));
jest.mock('../../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'example' }));
jest.mock('../../hooks/use_policies', () => ({
  usePolicies: jest.fn(),
  usePolicyFindings: jest.fn(),
  usePolicyPreview: jest.fn(),
  usePolicyRevision: jest.fn(),
}));
jest.mock('../../hooks/use_scoped_sessions', () => ({ useSessionById: jest.fn() }));
jest.mock('../finding_risk_badge', () => ({ FindingRiskBadge: () => 'Risk' }));
jest.mock('../finding_flyout', () => ({ PolicyFindingFlyout: () => 'Finding evidence' }));

const policyId = 'claude-code-outside-domain';
const now = '2026-12-03T10:30:00.000Z';
const rule: PolicyRule = {
  id: 'example-rule',
  enabled: true,
  version: 2,
  metadata: { name: 'Example rule', tags: ['approved:example.org'] },
  query: { base: '', breach: { segment: '' } },
  schedule: { every: '1m', lookback: '1m' },
  updated_at: now,
};
const finding: PolicyFinding = {
  policyId,
  ruleId: 'example-rule',
  groupHash: 'group',
  actionKey: 'call-1',
  revision: 1,
  latestRevision: 2,
  evaluations: 2,
  stillMatches: true,
  source: 'claude_code',
  toolName: 'Bash',
  account: 'avery@example.org',
  conversationId: 'conversation-1',
};
const preview = jest.fn();
const openAiAgentSessionFlyoutAsChild = jest.fn();
const get = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  get.mockResolvedValue({
    items: [
      { id: 'change-1', version: 1, created_at: '2026-12-02T10:30:00.000Z', action: 'create' },
    ],
  });
  jest
    .mocked(useKibana)
    .mockReturnValue({ services: { http: { get } } } as unknown as ReturnType<typeof useKibana>);
  jest
    .mocked(useFlyoutApi)
    .mockReturnValue({ openAiAgentSessionFlyoutAsChild } as unknown as ReturnType<
      typeof useFlyoutApi
    >);
  jest.mocked(usePolicies).mockReturnValue({
    policies: [{ policyId, rule, approved: ['example.org'] }],
    publish: { isLoading: false },
  } as unknown as ReturnType<typeof usePolicies>);
  jest.mocked(usePolicyFindings).mockReturnValue({
    data: { findings: [finding], ruleEvents: 2 },
  } as unknown as ReturnType<typeof usePolicyFindings>);
  jest.mocked(usePolicyPreview).mockReturnValue({
    mutate: preview,
    variables: { policyId, approved: ['example.net'] },
    data: {
      counts: { match: 2, approved: 3, cannot_evaluate: 4 },
      actions: [
        {
          actionKey: 'evaluated',
          evaluation: 'match',
          source: 'claude_code',
          domain: 'example.org',
        },
        {
          actionKey: 'missing',
          evaluation: 'cannot_evaluate',
          source: 'claude_code',
          domain: 'invalid',
        },
      ],
      truncated: false,
    },
  } as unknown as ReturnType<typeof usePolicyPreview>);
  jest.mocked(usePolicyRevision).mockImplementation(
    (_policy, revision) =>
      ({
        data:
          revision === 1
            ? {
                ...rule,
                version: 1,
                metadata: { name: 'Example rule', tags: ['approved:old.example.org'] },
              }
            : undefined,
      }) as ReturnType<typeof usePolicyRevision>
  );
  jest.mocked(useSessionById).mockImplementation(
    (id) =>
      ({
        isSuccess: !!id,
        data: id ? { record: { id, vendorSessionId: id, agentName: 'claude_code' } } : undefined,
      }) as ReturnType<typeof useSessionById>
  );
});

const renderPolicy = (revision?: number) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <AiPolicyFlyout policyId={policyId} revision={revision} />
      </I18nProvider>
    </QueryClientProvider>
  );

it('shows the policy state, approved values, preview counts, revisions and grouped findings', async () => {
  renderPolicy();
  expect(screen.getByRole('heading', { name: /Claude Code tool call/ })).toBeInTheDocument();
  expect(screen.getByText(/Claude Code · On · Revision 2/)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Approved values' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Revisions' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Findings' })).toBeInTheDocument();
  expect(screen.getByText('Revision 1 · 1 finding')).toBeInTheDocument();
  expect(screen.getByText(/through avery@example.org/)).toBeInTheDocument();
  expect(screen.getByText('Matches now')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();

  fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
  expect(preview).toHaveBeenCalledWith({ policyId, approved: ['example.org'] });
  expect(screen.getByText('Would match: 2')).toBeInTheDocument();
  expect(screen.getByText('Approved: 3')).toBeInTheDocument();
  expect(screen.getByText("Couldn't evaluate: 4")).toBeInTheDocument();
  expect(screen.getAllByText('user.email')).toHaveLength(2);
  expect(screen.getAllByText('Outside approved domains')).toHaveLength(2);
  expect(screen.getByText('example.net')).toBeInTheDocument();
  expect(screen.getByTestId('aiSecurityPreview-cannot_evaluate')).toHaveTextContent(
    'Cannot evaluate'
  );
  expect(screen.queryByText('invalid')).not.toBeInTheDocument();
  await screen.findByRole('option', { name: /^Revision 1/ });
});

it('selects an older revision without changing the current editor', async () => {
  renderPolicy();
  await screen.findByRole('option', { name: /^Revision 1/ });
  fireEvent.change(screen.getByRole('combobox', { name: 'Revisions' }), { target: { value: '1' } });
  expect(
    screen.getByText(/Approved values at revision 1: old.example.org/, { selector: 'p' })
  ).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: /Remove example\.org from selection/ })
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
});

it('starts on a linked revision', async () => {
  renderPolicy(1);
  expect(screen.getByRole('combobox', { name: 'Revisions' })).toHaveValue('1');
  expect(
    screen.getByText(/Approved values at revision 1: old.example.org/, { selector: 'p' })
  ).toBeInTheDocument();
  await screen.findByRole('option', { name: /Revision 1 ·/ });
});

it('looks up the session on Open and passes the exact action key', async () => {
  renderPolicy();
  expect(useSessionById).toHaveBeenCalledWith('');
  fireEvent.click(screen.getByRole('button', { name: 'Open Bash call' }));
  expect(useSessionById).toHaveBeenCalledWith('conversation-1');
  expect(openAiAgentSessionFlyoutAsChild).toHaveBeenCalledWith(
    expect.objectContaining({
      sessionId: 'conversation-1',
      actionKey: 'call-1',
    })
  );
  await screen.findByRole('option', { name: /^Revision 1/ });
});

it('opens the evidence when a launch lookup returns a different host', async () => {
  const launch: PolicyFinding = {
    ...finding,
    source: 'endpoint',
    tool: 'cursor',
    conversationId: undefined,
    processEntityId: 'process-1',
    hostId: 'host-1',
  };
  jest.mocked(usePolicyFindings).mockReturnValue({
    data: { findings: [launch], ruleEvents: 2 },
  } as unknown as ReturnType<typeof usePolicyFindings>);
  jest.mocked(useSessionById).mockImplementation(
    (id) =>
      ({
        isSuccess: !!id,
        data: id ? { record: { id, processEntityId: id, hostId: 'other-host' } } : undefined,
      }) as ReturnType<typeof useSessionById>
  );
  renderPolicy();
  fireEvent.click(screen.getByRole('button', { name: 'Open Launch · cursor' }));
  expect(useSessionById).toHaveBeenCalledWith('process-1');
  await waitFor(() => expect(screen.getByText('Finding evidence')).toBeInTheDocument());
  expect(openAiAgentSessionFlyoutAsChild).not.toHaveBeenCalled();
  await screen.findByRole('option', { name: /^Revision 1/ });
});

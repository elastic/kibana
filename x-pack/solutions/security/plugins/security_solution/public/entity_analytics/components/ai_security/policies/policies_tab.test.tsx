/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { AI_POLICIES } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import { usePolicies, usePolicyCoverage, usePolicyFindings } from '../hooks/use_policies';
import { PoliciesTab, POLICIES_TEST_IDS } from './policies_tab';
import { policyConditionSummary } from './policy_condition';
import { useOpenPolicy } from './policy_focus';

jest.mock('../../../../flyout_v2/use_flyout_api', () => ({ useFlyoutApi: jest.fn() }));
jest.mock('../hooks/use_policies');
jest.mock('./policy_watchlist_line', () => ({ PolicyWatchlistLine: () => null }));

const openAiPolicyFlyout = jest.fn();
const toggle = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useFlyoutApi).mockReturnValue({
    openAiPolicyFlyout,
  } as unknown as ReturnType<typeof useFlyoutApi>);
  jest.mocked(usePolicies).mockReturnValue({
    policies: AI_POLICIES.map(({ id }) => ({
      policyId: id,
      rule: {
        id,
        enabled: id !== 'launch-outside-domain',
        version: 2,
        metadata: { name: id },
        query: { base: '', breach: { segment: '' } },
        schedule: { every: '1m', lookback: '1m' },
      },
      approved: ['example.org'],
      lastRun: { at: '2026-12-03T10:30:00.000Z', outcome: 'success' },
    })),
    toggle: { mutate: toggle },
  } as unknown as ReturnType<typeof usePolicies>);
  jest.mocked(usePolicyFindings).mockReturnValue({
    data: {
      findings: [
        { policyId: 'claude-code-outside-domain', stillMatches: true },
        { policyId: 'claude-code-outside-domain', stillMatches: false },
      ],
    },
  } as unknown as ReturnType<typeof usePolicyFindings>);
  jest.mocked(usePolicyCoverage).mockReturnValue({
    data: { 'claude-code-outside-domain': { counts: { cannot_evaluate: 2 } } },
  } as unknown as ReturnType<typeof usePolicyCoverage>);
});

it('lists each policy once with its state, coverage and findings, and opens it by name', () => {
  render(<PoliciesTab />);
  expect(screen.getAllByText('Detect only')).toHaveLength(1);
  expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(
    AI_POLICIES.length
  );

  AI_POLICIES.forEach((policy) => {
    const { id, name, severity } = policy;
    const row = within(screen.getByTestId(POLICIES_TEST_IDS.row(id)));
    expect(row.getByRole('button', { name })).toBeInTheDocument();
    expect(row.getByText(policyConditionSummary(policy))).toBeInTheDocument();
    expect(row.getByText(`Severity: ${severity}`)).toBeInTheDocument();
    expect(row.getByText(/Revision 2/)).toBeInTheDocument();
    expect(row.getByText(/Last ran/)).toBeInTheDocument();
    if (policy.owaspIds?.length) {
      expect(row.getByText(`OWASP ${policy.owaspIds.join(', ')}`)).toBeInTheDocument();
    } else {
      expect(row.queryByText(/OWASP/)).not.toBeInTheDocument();
    }
  });

  const policy = AI_POLICIES[0];
  const row = within(screen.getByTestId(POLICIES_TEST_IDS.row(policy.id)));
  expect(row.getByText(/Claude Code · Revision 2/)).toBeInTheDocument();
  expect(row.getByText('1 finding matches now')).toBeInTheDocument();
  expect(row.getByText(/1 no longer matches/)).toBeInTheDocument();
  expect(row.getByText("2 records it couldn't evaluate")).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Preview' })).not.toBeInTheDocument();

  fireEvent.click(row.getByRole('button', { name: policy.name }));
  expect(openAiPolicyFlyout).toHaveBeenCalledWith({ policyId: policy.id, title: policy.name });
  expect(row.getByText('On')).toBeInTheDocument();
  fireEvent.click(row.getByRole('switch', { checked: true }));
  expect(toggle).toHaveBeenCalledWith({ policyId: policy.id, enabled: false });
  expect(openAiPolicyFlyout).toHaveBeenCalledTimes(1);
});

it('opens historical and current policy links while another tab is visible', () => {
  const { result } = renderHook(() => useOpenPolicy());
  const { id: policyId, name: title } = AI_POLICIES[0];
  result.current({ policyId, revision: 1 });
  result.current({ policyId });
  expect(openAiPolicyFlyout.mock.calls).toEqual([
    [{ policyId, revision: 1, title }],
    [{ policyId, revision: undefined, title }],
  ]);
});

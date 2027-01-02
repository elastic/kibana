/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react';

import type { TestRenderer } from '../../mock';
import { createFleetTestRendererMock } from '../../mock';

import type { AgentPolicy } from '../../types';

import { AgentPolicySelection } from '.';

const mockSendGetEnrollmentAPIKeys = jest.fn();

jest.mock('../../applications/fleet/hooks', () => ({
  ...jest.requireActual('../../applications/fleet/hooks'),
  sendGetEnrollmentAPIKeys: (...args: unknown[]) => mockSendGetEnrollmentAPIKeys(...args),
}));

jest.mock('../agent_policy_package_badges', () => ({
  AgentPolicyPackageBadges: () => null,
}));

jest.setTimeout(30_000);

// FLAKY: https://github.com/elastic/kibana/issues/200777
describe.skip('step select agent policy', () => {
  let testRenderer: TestRenderer;
  let renderResult: ReturnType<typeof testRenderer.render>;
  let agentPolicies: AgentPolicy[] = [];
  const render = () =>
    (renderResult = testRenderer.render(
      <AgentPolicySelection
        setSelectedPolicyId={jest.fn()}
        selectedPolicyId={agentPolicies[0].id}
        agentPolicies={agentPolicies}
        withKeySelection={false}
        excludeFleetServer={true}
        onClickCreatePolicy={jest.fn()}
        isFleetServerPolicy={false}
      />
    ));

  beforeEach(() => {
    testRenderer = createFleetTestRendererMock();
  });

  test('should select first agent policy by default if multiple exists', async () => {
    agentPolicies = [
      { id: 'policy-1', name: 'Policy 1' } as AgentPolicy,
      { id: 'policy-2', name: 'Policy 2' } as AgentPolicy,
    ];

    render();

    await act(async () => {
      const select = renderResult.container.querySelector('[data-test-subj="agentPolicyDropdown"]');
      expect((select as any)?.value).toEqual('policy-1');

      expect(renderResult.getAllByRole('option').length).toBe(2);
    });
  });

  test('should select agent policy by default if one exists', async () => {
    agentPolicies = [{ id: 'policy-1', name: 'Policy 1' } as AgentPolicy];

    render();

    await act(async () => {
      const select = renderResult.container.querySelector('[data-test-subj="agentPolicyDropdown"]');
      expect((select as any)?.value).toEqual('policy-1');
    });
  });
});

describe('AgentPolicySelection enrollment token settings', () => {
  const noTokensTitle = 'There are no enrollment tokens for the selected agent policy';
  const agentPolicies = [
    { id: 'policy-1', name: 'Policy 1' } as AgentPolicy,
    { id: 'agentless-policy', name: 'Agentless policy', supports_agentless: true } as AgentPolicy,
  ];

  const renderSelection = (selectedPolicyId?: string) =>
    createFleetTestRendererMock().render(
      <AgentPolicySelection
        setSelectedPolicyId={jest.fn()}
        selectedPolicyId={selectedPolicyId}
        agentPolicies={agentPolicies}
        withKeySelection
        onKeyChange={jest.fn()}
        excludeFleetServer
        onClickCreatePolicy={jest.fn()}
      />
    );

  beforeEach(() => {
    jest.clearAllMocks();
    mockSendGetEnrollmentAPIKeys.mockResolvedValue({ data: { items: [] } });
  });

  it('warns about missing enrollment tokens when the selected policy has none', async () => {
    const result = renderSelection('policy-1');

    await waitFor(() => expect(result.getByText(noTokensTitle)).toBeInTheDocument());
  });

  it('does not warn when the selected policy is not one of the listed policies', () => {
    // A policy created from another space with only other spaces selected is not in this list.
    const result = renderSelection('policy-in-another-space');

    expect(result.queryByText('Authentication settings')).toBeNull();
    expect(result.queryByText(noTokensTitle)).toBeNull();
    expect(mockSendGetEnrollmentAPIKeys).not.toHaveBeenCalled();
  });

  it('does not warn when the selected policy is not offered in the policy list', () => {
    const result = renderSelection('agentless-policy');

    expect(result.queryByText('Authentication settings')).toBeNull();
    expect(result.queryByText(noTokensTitle)).toBeNull();
    expect(mockSendGetEnrollmentAPIKeys).not.toHaveBeenCalled();
  });

  it('clears the enrollment token when the selected policy changes to one that is not listed', async () => {
    mockSendGetEnrollmentAPIKeys.mockResolvedValue({
      data: { items: [{ id: 'key-1', name: 'Key 1', policy_id: 'policy-1', active: true }] },
    });

    const SelectionWithState = () => {
      const [selectedPolicyId, setSelectedPolicyId] = useState<string | undefined>('policy-1');
      const [selectedApiKeyId, setSelectedApiKeyId] = useState<string | undefined>();
      return (
        <>
          <button onClick={() => setSelectedPolicyId('policy-in-another-space')}>
            Select unlisted policy
          </button>
          <span data-test-subj="selectedApiKeyId">{selectedApiKeyId ?? 'none'}</span>
          <AgentPolicySelection
            setSelectedPolicyId={setSelectedPolicyId}
            selectedPolicyId={selectedPolicyId}
            agentPolicies={agentPolicies}
            withKeySelection
            selectedApiKeyId={selectedApiKeyId}
            onKeyChange={setSelectedApiKeyId}
            excludeFleetServer
            onClickCreatePolicy={jest.fn()}
          />
        </>
      );
    };

    const result = createFleetTestRendererMock().render(<SelectionWithState />);
    await waitFor(() => expect(result.getByTestId('selectedApiKeyId')).toHaveTextContent('key-1'));

    fireEvent.click(result.getByText('Select unlisted policy'));

    await waitFor(() => expect(result.getByTestId('selectedApiKeyId')).toHaveTextContent('none'));
  });

  it('does not warn when no policy is selected', () => {
    const result = renderSelection(undefined);

    expect(result.queryByText('Authentication settings')).toBeNull();
    expect(result.queryByText(noTokensTitle)).toBeNull();
    expect(mockSendGetEnrollmentAPIKeys).not.toHaveBeenCalled();
  });
});

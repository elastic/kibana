/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { renderWithI18n } from '@kbn/test-jest-helpers';

import { AgentBasedPackagePoliciesTable } from './agent_based_table';

const mockStartServices = {
  security: { authc: { getCurrentUser: jest.fn().mockResolvedValue(null) } },
};

jest.mock('../../../../../../hooks', () => ({
  useStartServices: () => mockStartServices,
  useLink: () => ({ getHref: () => '/mock' }),
  useAuthz: () => ({
    integrations: { readIntegrationPolicies: true },
    fleet: { readAgentPolicies: true },
  }),
  useMultipleAgentPolicies: () => ({ canUseMultipleAgentPolicies: false }),
  useOnboardingInstanceUrl: () => () => undefined,
}));

jest.mock('../../../../../../components', () => ({
  AgentEnrollmentFlyout: ({ agentPolicy }: { agentPolicy?: { id: string } }) => (
    <div data-test-subj="agentEnrollmentFlyout">{agentPolicy?.id}</div>
  ),
  MultipleAgentPoliciesSummaryLine: () => null,
  AgentPolicySummaryLine: () => null,
  PackagePolicyActionsMenu: () => null,
}));

jest.mock('./package_policy_agents_cell', () => ({ PackagePolicyAgentsCell: () => null }));
jest.mock('./package_policy_upgrade_cell', () => ({ PackagePolicyUpgradeCell: () => null }));

const mockPackagePolicies = [
  {
    agentPolicies: [
      {
        id: '1',
        name: 'Agent Policy 1',
        status: 'active' as const,
        is_managed: false,
        is_protected: false,
        updated_at: '2023-01-01T00:00:00Z',
        updated_by: 'user',
        created_at: '2023-01-01T00:00:00Z',
        created_by: 'user',
        namespace: 'default',
        revision: 1,
        monitoring_enabled: [],
      },
    ],
    packagePolicy: {
      id: 'pkg1',
      name: 'Package Policy 1',
      package: { name: 'package-name', title: 'Package Title', version: '1.0.0' },
      hasUpgrade: true,
      inputs: [],
      revision: 1,
      updated_at: '2023-01-01T00:00:00Z',
      updated_by: 'user',
      created_at: '2023-01-01T00:00:00Z',
      created_by: 'user',
      namespace: 'default',
      policy_id: 'policy1',
      policy_ids: ['policy1'],
      enabled: true,
    },
    rowIndex: 0,
  },
];

const mockPagination = {
  pagination: { currentPage: 1, pageSize: 10, totalItemCount: 1, pageSizeOptions: [10, 20, 50] },
  setPagination: jest.fn(),
  pageSizeOptions: [10, 20, 50],
};

const renderTable = (addAgentToPolicyIdFromParams: string) =>
  renderWithI18n(
    <MemoryRouter>
      <AgentBasedPackagePoliciesTable
        isLoading={false}
        packagePolicies={mockPackagePolicies}
        packagePoliciesTotal={1}
        refreshPackagePolicies={jest.fn()}
        pagination={mockPagination}
        returnTarget="integration-policies"
        addAgentToPolicyIdFromParams={addAgentToPolicyIdFromParams}
      />
    </MemoryRouter>
  );

describe('AgentBasedPackagePoliciesTable add agent from query param', () => {
  it('opens the agent enrollment flyout for the agent policy id coming from the url', () => {
    const result = renderTable('1');

    expect(result.getByTestId('agentEnrollmentFlyout')).toHaveTextContent('1');
  });

  it('does not open the agent enrollment flyout when the url agent policy id is unknown', () => {
    const result = renderTable('nonexistent-id');

    expect(result.queryByTestId('agentEnrollmentFlyout')).not.toBeInTheDocument();
  });
});

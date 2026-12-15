/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { fireEvent, act, waitFor } from '@testing-library/react';
import { useLocation } from 'react-router-dom';

import { AGENTS_PREFIX } from '../../../../../../../../../common/constants';
import { sendGetAgentsForRq } from '../../../../../../../../hooks/use_request/agents';
// The flyout imports sendGetAgents directly from the top-level public/hooks barrel,
// which is a different Jest module instance than the integrations hooks barrel the
// table uses. Import + mock it separately so we can assert the flyout's own agent lookup.
import { sendGetAgents as sendGetAgentsFromFlyout } from '../../../../../../../../hooks';
import { createIntegrationsTestRendererMock } from '../../../../../../../../mock';
import { allowedExperimentalValues } from '../../../../../../../../../common/experimental_features';
import { ExperimentalFeaturesService } from '../../../../../../services';

import { AgentlessPackagePoliciesTable } from './agentless_table';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useLocation: jest.fn(),
}));

jest.mock('../../../../../../hooks', () => ({
  ...jest.requireActual('../../../../../../hooks'),
  useConfirmForceInstall: jest.fn(),
}));

// The table gets its agents through useAgentsForPolicyIds, which requests them with this.
jest.mock('../../../../../../../../hooks/use_request/agents', () => ({
  ...jest.requireActual('../../../../../../../../hooks/use_request/agents'),
  sendGetAgentsForRq: jest.fn(),
}));

jest.mock('../../../../../../../../hooks', () => ({
  ...jest.requireActual('../../../../../../../../hooks'),
  sendGetAgents: jest.fn(),
  sendGetPackageInfoByKeyForRq: jest.fn().mockResolvedValue({ data: undefined, error: null }),
}));

const mockUseLocation = useLocation as jest.MockedFunction<typeof useLocation>;

describe('AgentlessPackagePoliciesTable', () => {
  const mockSendGetAgents = sendGetAgentsForRq as jest.MockedFunction<typeof sendGetAgentsForRq>;
  const mockSendGetAgentsFromFlyout = sendGetAgentsFromFlyout as jest.MockedFunction<
    typeof sendGetAgentsFromFlyout
  >;

  beforeEach(() => {
    mockUseLocation.mockReturnValue({
      pathname: '/',
      search: '',
      hash: '',
      state: undefined,
    });

    // The flyout polls for its enrolled agent; return an empty result so it keeps
    // rendering its header without resolving to a healthy agent.
    mockSendGetAgentsFromFlyout.mockResolvedValue({
      data: { items: [], total: 0, page: 1, perPage: 20 },
      error: null,
    });

    mockSendGetAgents.mockResolvedValue({
      items: [
        {
          policy_id: 'policy1',
          id: 'agent1',
          packages: ['package'],
          type: 'PERMANENT',
          active: true,
          enrolled_at: '2023-01-01T00:00:00Z',
          local_metadata: {},
          status: 'online',
        },
      ],
      total: 1,
      page: 1,
      perPage: 10000,
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  const defaultProps = {
    returnTarget: 'integration-policies' as const,
    isLoading: false,
    packagePolicies: [
      {
        agentPolicies: [
          {
            id: 'policy1',
            name: 'Policy 1',
            status: 'active' as const,
            is_managed: false,
            updated_at: '2023-01-01T00:00:00Z',
            updated_by: 'user1',
            namespace: 'default',
            monitoring_enabled: [],
            revision: 1,
            is_protected: false,
          },
        ],
        packagePolicy: {
          id: 'packagePolicy1',
          name: 'Package Policy 1',
          updated_by: 'user1',
          updated_at: '2023-01-01T00:00:00Z',
          inputs: [],
          policy_id: 'policy1',
          namespace: 'default',
          enabled: true,
          package: {
            name: 'package',
            title: 'Package',
            version: '1.0.0',
          },
          hasUpgrade: false,
          revision: 1,
          created_at: '2023-01-01T00:00:00Z',
          created_by: 'user1',
          policy_ids: ['policy1'],
        },
        rowIndex: 0,
      },
    ],
    packagePoliciesTotal: 1,
    refreshPackagePolicies: jest.fn(),
    pagination: {
      pagination: { currentPage: 1, pageSize: 10 },
      setPagination: jest.fn(),
      pageSizeOptions: [10, 20, 50],
    },
  };

  it('shows loading message when isLoading is true', async () => {
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(
      <AgentlessPackagePoliciesTable {...defaultProps} packagePolicies={[]} isLoading={true} />
    );
    await act(async () => {
      expect(result.getByText('Loading integration policies…')).toBeInTheDocument();
    });
  });

  it('shows no items message when there are no package policies', async () => {
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(
      <AgentlessPackagePoliciesTable {...defaultProps} packagePolicies={[]} />
    );
    await act(async () => {
      expect(result.getByText('No managed integrations')).toBeInTheDocument();
    });
  });

  it('shows an error prompt (not the empty message) when the list request fails', async () => {
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(
      <AgentlessPackagePoliciesTable
        {...defaultProps}
        packagePolicies={[]}
        packagePoliciesTotal={0}
        error={new Error('boom')}
      />
    );
    await act(async () => {
      expect(result.getByText('Unable to load managed integrations')).toBeInTheDocument();
      expect(result.getByText('boom')).toBeInTheDocument();
      expect(result.queryByText('No managed integrations')).not.toBeInTheDocument();
    });
  });

  it('retries the list request when the error prompt retry button is clicked', async () => {
    const refreshPackagePolicies = jest.fn();
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(
      <AgentlessPackagePoliciesTable
        {...defaultProps}
        packagePolicies={[]}
        packagePoliciesTotal={0}
        error={new Error('boom')}
        refreshPackagePolicies={refreshPackagePolicies}
      />
    );
    await act(async () => {
      fireEvent.click(result.getByTestId('agentlessPoliciesLoadErrorRetryButton'));
    });
    expect(refreshPackagePolicies).toHaveBeenCalledTimes(1);
  });

  it('renders the table with package policies', async () => {
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(<AgentlessPackagePoliciesTable {...defaultProps} />);

    await act(async () => {
      expect(result.getByText('Package Policy 1')).toBeInTheDocument();
      expect(result.getByText('user1')).toBeInTheDocument();
    });
  });

  it('links the name of a policy managed by a cloud onboarding instance to the onboarding flow', async () => {
    const renderer = createIntegrationsTestRendererMock();
    renderer.startServices.featureFlags.useBooleanValue.mockReturnValue(true);
    renderer.startServices.application.getUrlForApp.mockImplementation(
      (appId, { path = '' } = {}) => `/app/${appId}${path}`
    );
    const [row] = defaultProps.packagePolicies;
    const result = renderer.render(
      <AgentlessPackagePoliciesTable
        {...defaultProps}
        packagePolicies={[
          { ...row, packagePolicy: { ...row.packagePolicy, onboarding_deployment_id: 'deploy-1' } },
        ]}
      />
    );

    const nameLink = await result.findByTestId('agentlessIntegrationNameLink');
    expect(nameLink).toHaveAttribute('href', '/app/onboarding/aws?deploymentId=deploy-1');
  });

  it('appends the isAgentless hint to edit links when the agentless policies UI is enabled', async () => {
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(<AgentlessPackagePoliciesTable {...defaultProps} />);

    const nameLink = await result.findByTestId('agentlessIntegrationNameLink');
    expect(nameLink.getAttribute('href')).toContain('isAgentless=true');
  });

  it('does not append the isAgentless hint to edit links when the agentless policies UI is disabled', async () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({
      ...allowedExperimentalValues,
      enableAgentlessPoliciesUI: false,
      // disableAgentlessLegacyAPI forces the UI on, so it must be off to exercise the disabled path.
      disableAgentlessLegacyAPI: false,
    });
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(<AgentlessPackagePoliciesTable {...defaultProps} />);

    const nameLink = await result.findByTestId('agentlessIntegrationNameLink');
    expect(nameLink.getAttribute('href')).not.toContain('isAgentless');
    // With the hint suppressed and no `from`, the query string is empty — the href must not
    // end in a dangling `?`.
    expect(nameLink.getAttribute('href')).not.toContain('?');
    jest.mocked(ExperimentalFeaturesService.get).mockRestore();
  });

  it('displays agent health status when agents are loaded', async () => {
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(<AgentlessPackagePoliciesTable {...defaultProps} />);
    await waitFor(() => {
      expect(mockSendGetAgents).toHaveBeenCalledWith({
        perPage: 1000,
        page: 1,
        kuery: `(${AGENTS_PREFIX}.policy_base_id:(policy1) or (${AGENTS_PREFIX}.policy_id:(policy1) and not ${AGENTS_PREFIX}.policy_base_id:*))`,
      });
    });
    expect(await result.findByText('Healthy')).toBeInTheDocument();
  });

  it('opens the enrollment flyout when status badge is clicked', async () => {
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(<AgentlessPackagePoliciesTable {...defaultProps} />);
    await waitFor(() => {
      expect(mockSendGetAgents).toHaveBeenCalledWith({
        perPage: 1000,
        page: 1,
        kuery: `(${AGENTS_PREFIX}.policy_base_id:(policy1) or (${AGENTS_PREFIX}.policy_id:(policy1) and not ${AGENTS_PREFIX}.policy_base_id:*))`,
      });
    });
    await act(async () => {
      fireEvent.click(await result.findByText('Healthy'));
    });
    expect(result.getByText('Confirm managed integration enrollment')).toBeInTheDocument();
    expect(result.queryByTestId('agentlessStatusDetailsFlyout')).not.toBeInTheDocument();
  });

  describe('Details row action', () => {
    const agentlessProps = {
      ...defaultProps,
      packagePolicies: [
        {
          ...defaultProps.packagePolicies[0],
          packagePolicy: {
            ...defaultProps.packagePolicies[0].packagePolicy,
            supports_agentless: true,
          },
        },
      ],
    };

    it('is enabled and opens the status details flyout when an agent is enrolled', async () => {
      const renderer = createIntegrationsTestRendererMock();
      const result = renderer.render(<AgentlessPackagePoliciesTable {...agentlessProps} />);
      await result.findByText('Healthy');
      await act(async () => {
        fireEvent.click(result.getByLabelText('Actions for Package Policy 1'));
      });
      const details = await result.findByTestId('PackagePolicyActionsDetailsItem');
      expect(details).toBeEnabled();
      await act(async () => {
        fireEvent.click(details);
      });
      expect(await result.findByTestId('agentlessStatusDetailsFlyout')).toBeInTheDocument();
    });

    it('is disabled when no agent is enrolled', async () => {
      mockSendGetAgents.mockResolvedValue({ items: [], total: 0, page: 1, perPage: 1000 });
      const renderer = createIntegrationsTestRendererMock();
      const result = renderer.render(<AgentlessPackagePoliciesTable {...agentlessProps} />);
      await result.findByText('Pending');
      await act(async () => {
        fireEvent.click(result.getByLabelText('Actions for Package Policy 1'));
      });
      expect(await result.findByTestId('PackagePolicyActionsDetailsItem')).toBeDisabled();
    });
  });

  it('opens flyout when openEnrollmentFlyout query param matches a package policy id', async () => {
    mockUseLocation.mockReturnValue({
      pathname: '/',
      search: '?openEnrollmentFlyout=packagePolicy1',
      hash: '',
      state: undefined,
    });
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(<AgentlessPackagePoliciesTable {...defaultProps} />);
    await waitFor(() => {
      expect(result.getByText('Confirm managed integration enrollment')).toBeInTheDocument();
    });
  });

  it('displays agent health status when agent has a version-specific variant policy_id', async () => {
    // Simulate an agent whose .fleet-agents doc has policy_id: 'policy1#9.2' (suffix from the
    // version-specific assignment task). The result map must key by the stripped base id so the
    // lookup by agentPolicy.id ('policy1') still resolves correctly.
    mockSendGetAgents.mockResolvedValueOnce({
      items: [
        {
          policy_id: 'policy1#9.2',
          id: 'agent-variant',
          packages: ['package'],
          type: 'PERMANENT',
          active: true,
          enrolled_at: '2023-01-01T00:00:00Z',
          local_metadata: {},
          status: 'online',
        },
      ],
      total: 1,
      page: 1,
      perPage: 10000,
    });
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(<AgentlessPackagePoliciesTable {...defaultProps} />);
    expect(await result.findByText('Healthy')).toBeInTheDocument();
  });

  it('shows an error toast when the agents cannot be fetched', async () => {
    const error = new Error('agents unavailable');
    mockSendGetAgents.mockRejectedValue(error);
    const renderer = createIntegrationsTestRendererMock();
    renderer.render(<AgentlessPackagePoliciesTable {...defaultProps} />);

    await waitFor(() => {
      expect(renderer.startServices.notifications.toasts.addError).toHaveBeenCalledWith(error, {
        title: 'Error fetching managed integration status information',
      });
    });
  });

  it('does not open flyout when openEnrollmentFlyout query param does not match any policy', async () => {
    mockUseLocation.mockReturnValue({
      pathname: '/',
      search: '?openEnrollmentFlyout=nonexistent-id',
      hash: '',
      state: undefined,
    });
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(<AgentlessPackagePoliciesTable {...defaultProps} />);
    await waitFor(() => {
      expect(mockSendGetAgents).toHaveBeenCalled();
    });
    expect(result.queryByText('Confirm managed integration enrollment')).not.toBeInTheDocument();
  });
});

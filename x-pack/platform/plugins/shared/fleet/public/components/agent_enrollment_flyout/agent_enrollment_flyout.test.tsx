/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import './agent_enrollment_flyout.test.mocks';

import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';

import { createFleetTestRendererMock } from '../../mock';
import type { AgentPolicy } from '../../../common';
import { sendGetOneAgentPolicy } from '../../hooks/use_request';
import {
  FIPS_SUPPORTED_PLATFORMS,
  FLEET_SERVER_FIPS_SUPPORTED_PLATFORMS,
  useAgentEnrollmentFlyoutData,
  useAuthz,
  useFleetServerStandalone,
  useFleetStatus,
} from '../../hooks';

import { useAdvancedForm } from '../../applications/fleet/components/fleet_server_instructions/hooks';
import { useFleetServerUnhealthy } from '../../applications/fleet/sections/agents/hooks/use_fleet_server_unhealthy';

import type { FlyOutProps } from './types';
import {
  mockAgentPolicySelectionStep,
  mockInstallManagedAgentStep,
} from './agent_enrollment_flyout.test.mocks';
import { AgentEnrollmentFlyout } from '.';

const render = (props?: Partial<FlyOutProps>) => {
  const renderer = createFleetTestRendererMock();
  return renderer.render(<AgentEnrollmentFlyout onClose={jest.fn()} {...props} />);
};

const testAgentPolicy: AgentPolicy = {
  id: 'test',
  is_managed: false,
  namespace: 'test',
  package_policies: [],
  revision: 1,
  status: 'active',
  updated_at: 'test',
  updated_by: 'test',
  name: 'test',
  is_protected: false,
};

describe('<AgentEnrollmentFlyout />', () => {
  let results: RenderResult;

  beforeEach(() => {
    jest.mocked(useAuthz).mockReturnValue({
      fleet: {
        readAgentPolicies: true,
      },
      integrations: {
        readIntegrationPolicies: true,
      },
    } as any);
    jest.mocked(useFleetServerStandalone).mockReturnValue({ isFleetServerStandalone: false });

    (useFleetServerUnhealthy as jest.Mock).mockReturnValue({
      isLoading: false,
      isUnhealthy: false,
    });

    (sendGetOneAgentPolicy as jest.Mock).mockResolvedValue({
      data: { item: { package_policies: [] } },
    });

    (useAdvancedForm as jest.Mock).mockReturnValue({
      eligibleFleetServerPolicies: [{ name: 'test', id: 'test' }],
      refreshEligibleFleetServerPolicies: jest.fn(),
      fleetServerPolicyId: 'test',
      setFleetServerPolicyId: jest.fn(),
      isFleetServerReady: true,
      serviceToken: 'test',
      isLoadingServiceToken: false,
      generateServiceToken: jest.fn(),
      fleetServerHostForm: {
        submitForm: jest.fn(),
        fleetServerHost: 'https://test.server:8220',
        setFleetServerHost: jest.fn(),
        error: '',
        validateFleetServerHost: jest.fn(),
      },
      deploymentMode: 'quickstart',
      setDeploymentMode: jest.fn(),
    });

    (useAgentEnrollmentFlyoutData as jest.Mock).mockReturnValue?.({
      agentPolicies: [{ id: 'fleet-server-policy' } as AgentPolicy],
      refreshAgentPolicies: jest.fn(),
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should show loading when agent policies are loading', () => {
    (useAgentEnrollmentFlyoutData as jest.Mock).mockReturnValue?.({
      agentPolicies: [],
      refreshAgentPolicies: jest.fn(),
      isLoadingInitialAgentPolicies: true,
    });

    results = render();

    expect(results.queryByTestId('agentEnrollmentFlyout')).not.toBeNull();
    expect(results.queryByTestId('loadingSpinner')).not.toBeNull();
  });

  describe('managed instructions', () => {
    it('uses the agent policy selection step', () => {
      results = render();

      expect(results.queryByTestId('agentEnrollmentFlyout')).not.toBeNull();
      expect(results.queryByTestId('agent-policy-selection-step')).not.toBeNull();
      expect(results.queryByTestId('agent-enrollment-key-selection-step')).toBeNull();
    });

    describe('with agent policies passed by an integration', () => {
      const integrationPolicies = [
        { ...testAgentPolicy, id: 'integration-policy-1', name: 'Integration policy 1' },
        { ...testAgentPolicy, id: 'integration-policy-2', name: 'Integration policy 2' },
      ];
      const createdPolicy = { ...testAgentPolicy, id: 'created-policy', name: 'Created policy' };
      const otherPolicy = { ...testAgentPolicy, id: 'other-policy', name: 'Other policy' };

      const getPickerPolicyIds = () =>
        mockAgentPolicySelectionStep.mock.calls
          .at(-1)?.[0]
          .agentPolicies.map(({ id }: AgentPolicy) => id);

      const createPolicyInFlyout = (policy: AgentPolicy) =>
        act(() => {
          mockAgentPolicySelectionStep.mock.calls.at(-1)?.[0].onAgentPolicyCreated?.(policy);
        });

      beforeEach(() => {
        jest.mocked(useAgentEnrollmentFlyoutData).mockReturnValue({
          agentPolicies: [...integrationPolicies, createdPolicy, otherPolicy],
          refreshAgentPolicies: jest.fn(),
          isLoadingInitialAgentPolicies: false,
          isLoadingAgentPolicies: false,
        });
      });

      it('offers only the passed policies', () => {
        results = render({ selectedAgentPolicies: integrationPolicies, isIntegrationFlow: true });

        expect(getPickerPolicyIds()).toEqual(['integration-policy-1', 'integration-policy-2']);
      });

      it('adds a policy created in the flyout that is visible in the current space', () => {
        const onAgentPolicyCreated = jest.fn();
        results = render({
          selectedAgentPolicies: integrationPolicies,
          isIntegrationFlow: true,
          onAgentPolicyCreated,
        });

        createPolicyInFlyout(createdPolicy);

        expect(getPickerPolicyIds()).toEqual([
          'integration-policy-1',
          'integration-policy-2',
          'created-policy',
        ]);
        expect(onAgentPolicyCreated).toHaveBeenCalledWith(createdPolicy);
      });

      it('adds a policy created in the standalone tab and keeps it in the managed tab', async () => {
        const onAgentPolicyCreated = jest.fn();
        results = render({
          selectedAgentPolicies: integrationPolicies,
          isIntegrationFlow: true,
          onAgentPolicyCreated,
        });

        fireEvent.click(results.getByTestId('standaloneTab'));
        await waitFor(() => {
          expect(results.queryByTestId('configure-standalone-step')).not.toBeNull();
        });

        createPolicyInFlyout(createdPolicy);

        expect(getPickerPolicyIds()).toEqual([
          'integration-policy-1',
          'integration-policy-2',
          'created-policy',
        ]);
        expect(onAgentPolicyCreated).not.toHaveBeenCalled();

        fireEvent.click(results.getByTestId('managedTab'));
        await waitFor(() => {
          expect(results.queryByTestId('configure-standalone-step')).toBeNull();
        });

        expect(getPickerPolicyIds()).toEqual([
          'integration-policy-1',
          'integration-policy-2',
          'created-policy',
        ]);
      });

      it('does not add a created policy that is not visible in the current space', () => {
        results = render({ selectedAgentPolicies: integrationPolicies, isIntegrationFlow: true });

        createPolicyInFlyout({ ...testAgentPolicy, id: 'policy-in-another-space' });

        expect(getPickerPolicyIds()).toEqual(['integration-policy-1', 'integration-policy-2']);
      });
    });

    describe('with a specific policy', () => {
      beforeEach(async () => {
        results = render({
          agentPolicy: testAgentPolicy,
        });
        await waitFor(() => {
          expect(sendGetOneAgentPolicy).toHaveBeenCalled();
        });
      });

      it('uses the configure enrollment step, not the agent policy selection step', () => {
        expect(results.queryByTestId('agentEnrollmentFlyout')).not.toBeNull();
        expect(results.queryByTestId('agent-policy-selection-step')).toBeNull();
        expect(results.queryByTestId('agent-enrollment-key-selection-step')).not.toBeNull();
      });
    });

    describe('with a specific policy when no agentPolicies set', () => {
      beforeEach(async () => {
        jest.clearAllMocks();
        results = render({
          agentPolicy: testAgentPolicy,
        });
        await waitFor(() => {
          expect(sendGetOneAgentPolicy).toHaveBeenCalled();
        });
      });

      it('should not show fleet server instructions', () => {
        expect(results.queryByTestId('agentEnrollmentFlyout')).not.toBeNull();
        expect(results.queryByTestId('agent-enrollment-key-selection-step')).not.toBeNull();
      });
    });

    describe('standalone instructions', () => {
      function goToStandaloneTab() {
        fireEvent.click(results.getByTestId('standaloneTab'));
      }

      it('uses the agent policy selection step', async () => {
        results = render({
          isIntegrationFlow: true,
        });

        goToStandaloneTab();

        await waitFor(() => {
          expect(results.queryByTestId('agentEnrollmentFlyout')).not.toBeNull();
          expect(results.queryByTestId('agent-policy-selection-step')).not.toBeNull();
          expect(results.queryByTestId('agent-enrollment-key-selection-step')).toBeNull();
          expect(results.queryByTestId('configure-standalone-step')).not.toBeNull();
        });
      });

      it('does not call onAgentPolicyCreated for a policy created in the standalone tab', async () => {
        const onAgentPolicyCreated = jest.fn();
        results = render({ isIntegrationFlow: true, onAgentPolicyCreated });

        goToStandaloneTab();
        await waitFor(() => {
          expect(results.queryByTestId('configure-standalone-step')).not.toBeNull();
        });

        act(() => {
          mockAgentPolicySelectionStep.mock.calls
            .at(-1)?.[0]
            .onAgentPolicyCreated?.({ ...testAgentPolicy, id: 'created-policy' });
        });

        expect(onAgentPolicyCreated).not.toHaveBeenCalled();
      });

      describe('with a specific policy', () => {
        beforeEach(async () => {
          results = render({
            isIntegrationFlow: true,
            agentPolicy: testAgentPolicy,
          });
          await waitFor(() => {
            expect(sendGetOneAgentPolicy).toHaveBeenCalled();
          });
        });

        it('does not use either of the agent policy selection or enrollment key steps', async () => {
          goToStandaloneTab();

          await waitFor(() => {
            expect(results.queryByTestId('agentEnrollmentFlyout')).not.toBeNull();
            expect(results.queryByTestId('agent-policy-selection-step')).toBeNull();
            expect(results.queryByTestId('agent-enrollment-key-selection-step')).toBeNull();
            expect(results.queryByTestId('configure-standalone-step')).not.toBeNull();
          });
        });
      });

      describe('without integration policies read permission', () => {
        beforeEach(async () => {
          jest.mocked(useAuthz).mockReturnValue({
            fleet: {
              readAgentPolicies: true,
            },
            integrations: {
              readIntegrationPolicies: false,
            },
          } as any);
          results = render({
            isIntegrationFlow: true,
            agentPolicy: testAgentPolicy,
          });
          await waitFor(() => {
            expect(sendGetOneAgentPolicy).toHaveBeenCalled();
          });
        });

        it('disables the standalone tab', async () => {
          const standaloneTab = results.getByTestId('standaloneTab');
          expect(standaloneTab).toHaveAttribute('disabled');

          fireEvent.click(standaloneTab);
          expect(results.queryByTestId('configure-standalone-step')).toBeNull();
        });

        it('shows a tooltip explaining the missing permissions', async () => {
          fireEvent.mouseOver(results.getByTestId('standaloneTab').parentElement!);

          await waitFor(() => {
            expect(
              results.getByText(
                'Read access to Agent policies and Integrations is required to see the standalone instructions.'
              )
            ).toBeInTheDocument();
          });
        });
      });
    });
  });

  describe('Fleet Server policy', () => {
    const fleetServerPolicy: AgentPolicy = {
      id: 'fleet-server-test',
      is_managed: false,
      namespace: 'test',
      package_policies: [
        {
          id: 'fleet-server-pkg-policy',
          name: 'fleet_server-1',
          package: {
            name: 'fleet_server',
            title: 'Fleet Server',
            version: '1.0.0',
          },
          inputs: [],
        },
      ] as any,
      revision: 1,
      status: 'active',
      updated_at: 'test',
      updated_by: 'test',
      name: 'Fleet Server Policy',
      is_protected: false,
    };

    beforeEach(async () => {
      (sendGetOneAgentPolicy as jest.Mock).mockResolvedValue({
        data: { item: fleetServerPolicy },
      });
      results = render({
        isIntegrationFlow: true,
        agentPolicy: fleetServerPolicy,
      });
      await waitFor(() => {
        expect(sendGetOneAgentPolicy).toHaveBeenCalled();
      });
    });

    it('should disable standalone tab for Fleet Server policy', async () => {
      await waitFor(() => {
        const standaloneTab = results.getByTestId('standaloneTab');
        expect(standaloneTab).toBeInTheDocument();
        expect(standaloneTab).toHaveAttribute('disabled');
      });
    });

    it('should not allow switching to standalone mode for Fleet Server policy', async () => {
      await waitFor(() => {
        const standaloneTab = results.getByTestId('standaloneTab');
        expect(standaloneTab).toHaveAttribute('disabled');
        // Verify clicking disabled tab doesn't change mode
        fireEvent.click(standaloneTab);
        expect(results.queryByTestId('configure-standalone-step')).toBeNull();
      });
    });
  });

  describe('FIPS install commands', () => {
    const getInstallStepProps = () => mockInstallManagedAgentStep.mock.calls.at(-1)?.[0];

    const renderWithPolicy = async (agentPolicy: AgentPolicy) => {
      (sendGetOneAgentPolicy as jest.Mock).mockResolvedValue({ data: { item: agentPolicy } });
      results = render({ agentPolicy });
      await waitFor(() => {
        expect(mockInstallManagedAgentStep).toHaveBeenCalled();
      });
    };

    afterEach(() => {
      jest
        .mocked(useFleetStatus)
        .mockReturnValue({ isReady: true } as ReturnType<typeof useFleetStatus>);
    });

    it('enables FIPS by default when Kibana runs in FIPS mode', async () => {
      jest.mocked(useFleetStatus).mockReturnValue({
        isReady: true,
        isFipsEnabled: true,
      } as ReturnType<typeof useFleetStatus>);

      await renderWithPolicy(testAgentPolicy);

      expect(getInstallStepProps()).toEqual(
        expect.objectContaining({
          defaultFipsEnabled: true,
          fipsSupportedPlatforms: FIPS_SUPPORTED_PLATFORMS,
        })
      );
      expect(getInstallStepProps().fipsInstallCommand.linux_x86_64).toContain(
        'elastic-agent-fips-8.1.0-linux-x86_64.tar.gz'
      );
    });

    it('does not enable FIPS by default otherwise', async () => {
      await renderWithPolicy(testAgentPolicy);

      expect(getInstallStepProps().defaultFipsEnabled).toBe(false);
    });

    it('limits FIPS platforms to those shipping server components when the policy needs --install-servers', async () => {
      await renderWithPolicy({
        ...testAgentPolicy,
        package_policies: [{ id: 'apm-1', inputs: [{ type: 'apm' }] }] as any,
      });

      expect(getInstallStepProps().fipsSupportedPlatforms).toBe(
        FLEET_SERVER_FIPS_SUPPORTED_PLATFORMS
      );
    });
  });
});

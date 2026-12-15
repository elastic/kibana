/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { act, fireEvent, waitFor } from '@testing-library/react';

import type { Agent, AgentPolicy, InMemoryPackagePolicy } from '../types';
import { createIntegrationsTestRendererMock } from '../mock';

import {
  useMultipleAgentPolicies,
  useLink,
  useGetOneAgentPolicy,
  sendBulkUpgradeAgentlessPolicies,
} from '../hooks';
import { allowedExperimentalValues } from '../../common/experimental_features';
import { ExperimentalFeaturesService } from '../services';
import type { PackagePolicyReturnTarget } from '../services/package_policy_return_target';

import { PackagePolicyActionsMenu } from './package_policy_actions_menu';

jest.mock('../hooks', () => {
  return {
    ...jest.requireActual('../hooks'),
    useMultipleAgentPolicies: jest.fn(),
    useGetOneAgentPolicy: jest.fn().mockReturnValue({ data: undefined, isLoading: false }),
    sendBulkUpgradeAgentlessPolicies: jest.fn(),
    useStartServices: jest.fn().mockReturnValue({
      application: {
        navigateToApp: jest.fn(),
      },
      notifications: {
        toasts: { addSuccess: jest.fn(), addWarning: jest.fn(), addError: jest.fn() },
      },
      cloud: {
        isCloudEnabled: true,
        isServerlessEnabled: false,
        deploymentId: 'abc123def456',
      },
    }),
    useLink: jest.fn().mockReturnValue({
      getHref: jest.fn().mockImplementation((page) => {
        if (page === 'edit_integration') {
          return '/mock/app/fleet/policies/some-uuid1/edit-integration/some-uuid2';
        } else if (page === 'integration_policy_edit') {
          return '/mock/app/integrations/edit-integration/some-uuid2';
        } else if (page === 'integration_policy_copy') {
          return '/mock/app/integrations/copy-integration/some-uuid2';
        } else {
          return '/mock/app';
        }
      }),
    }),
  };
});
jest.mock('../applications/integrations/sections/epm/screens/detail/policies/package_policies');
jest.mock(
  '../applications/integrations/sections/epm/screens/installed_integrations/components/pending_upgrade_review_status',
  () => ({
    scheduleAutoOpenModal: jest.fn(),
  })
);

// Capture the textToCopy prop passed to EuiCopy so tests can assert the bundle text
let capturedCopyText: string | undefined;
const mockCopy = jest.fn();
jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  return {
    ...actual,
    EuiCopy: ({
      textToCopy,
      children,
    }: {
      textToCopy: string;
      children: (fn: () => void) => React.ReactNode;
    }) => {
      capturedCopyText = textToCopy;
      return <>{children(mockCopy)}</>;
    },
  };
});

const useMultipleAgentPoliciesMock = useMultipleAgentPolicies as jest.MockedFunction<
  typeof useMultipleAgentPolicies
>;
const useGetOneAgentPolicyMock = useGetOneAgentPolicy as jest.MockedFunction<
  typeof useGetOneAgentPolicy
>;

function renderMenu({
  agentPolicies,
  packagePolicy,
  showAddAgent = false,
  defaultIsOpen = true,
  onUpgraded,
  agent,
  onboardingEnabled = true,
  returnTarget = 'agent-policy',
}: {
  agentPolicies: AgentPolicy[];
  packagePolicy: InMemoryPackagePolicy;
  showAddAgent?: boolean;
  defaultIsOpen?: boolean;
  onUpgraded?: () => void;
  agent?: Agent;
  onboardingEnabled?: boolean;
  returnTarget?: PackagePolicyReturnTarget;
}) {
  const renderer = createIntegrationsTestRendererMock();
  // Read by useOnboardingInstanceUrl, which uses the renderer's services.
  renderer.startServices.featureFlags.useBooleanValue.mockReturnValue(onboardingEnabled);
  renderer.startServices.application.getUrlForApp.mockImplementation(
    (appId, { path = '' } = {}) => `/app/${appId}${path}`
  );

  const utils = renderer.render(
    <PackagePolicyActionsMenu
      agentPolicies={agentPolicies}
      packagePolicy={packagePolicy}
      showAddAgent={showAddAgent}
      upgradePackagePolicyHref="/test/upgrade-link"
      defaultIsOpen={defaultIsOpen}
      onUpgraded={onUpgraded}
      agent={agent}
      returnTarget={returnTarget}
      key="test1"
    />
  );

  return { utils };
}

function createMockAgent(props: Partial<Agent> = {}): Agent {
  return {
    id: 'agent-uuid',
    status: 'online',
    policy_id: 'some-uuid1',
    last_checkin: new Date().toISOString(),
    type: 'PERMANENT',
    active: true,
    enrolled_at: new Date().toISOString(),
    local_metadata: {},
    user_provided_metadata: {},
    ...props,
  } as Agent;
}

function createMockAgentPolicies(props: Partial<AgentPolicy> = {}): AgentPolicy[] {
  return [
    {
      id: 'some-uuid1',
      namespace: 'default',
      monitoring_enabled: [],
      name: 'Test Policy',
      description: '',
      is_preconfigured: false,
      status: 'active',
      is_managed: false,
      revision: 1,
      updated_at: '',
      updated_by: 'elastic',
      package_policies: [],
      is_protected: false,
      ...props,
    },
  ];
}

function createMockPackagePolicy(
  props: Partial<InMemoryPackagePolicy> = {}
): InMemoryPackagePolicy {
  return {
    id: 'some-uuid2',
    name: 'mock-package-policy',
    description: '',
    created_at: '',
    created_by: '',
    updated_at: '',
    updated_by: '',
    policy_id: '',
    policy_ids: [''],
    enabled: true,
    namespace: 'default',
    inputs: [],
    revision: 1,
    hasUpgrade: false,
    ...props,
  };
}

describe('PackagePolicyActionsMenu', () => {
  beforeAll(() => {
    useMultipleAgentPoliciesMock.mockReturnValue({ canUseMultipleAgentPolicies: false });
    jest.mocked(useLink().getHref).mockClear();
  });

  it('Should not have upgrade button if package does not have upgrade', async () => {
    const agentPolicies = createMockAgentPolicies();
    const packagePolicy = createMockPackagePolicy({ hasUpgrade: false });
    const { utils } = renderMenu({ agentPolicies, packagePolicy });

    await waitFor(() => {
      expect(utils.queryByTestId('PackagePolicyActionsUpgradeItem')).toBeNull();
    });
  });

  it('Should enable upgrade button if package has upgrade', async () => {
    const agentPolicies = createMockAgentPolicies();
    const packagePolicy = createMockPackagePolicy({ hasUpgrade: true });
    const { utils } = renderMenu({ agentPolicies, packagePolicy });

    await waitFor(() => {
      const upgradeButton = utils.getByTestId('PackagePolicyActionsUpgradeItem');
      expect(upgradeButton).not.toBeDisabled();
    });
  });

  describe('agentless upgrade (disableAgentlessLegacyAPI enabled)', () => {
    beforeEach(() => {
      jest.mocked(sendBulkUpgradeAgentlessPolicies).mockReset();
      // disableAgentlessLegacyAPI is on by default via allowedExperimentalValues.
      jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({
        ...allowedExperimentalValues,
      });
    });

    afterEach(() => {
      jest.mocked(ExperimentalFeaturesService.get).mockRestore();
    });

    it('upgrades an agentless policy through the agentless API and refreshes on confirm', async () => {
      jest
        .mocked(sendBulkUpgradeAgentlessPolicies)
        .mockResolvedValue([
          { id: 'some-uuid2', name: 'mock-package-policy', success: true },
        ] as any);
      const onUpgraded = jest.fn();
      const agentPolicies = createMockAgentPolicies({ supports_agentless: true });
      const packagePolicy = createMockPackagePolicy({ hasUpgrade: true, supports_agentless: true });
      const { utils } = renderMenu({ agentPolicies, packagePolicy, onUpgraded });

      const upgradeButton = await utils.findByTestId('PackagePolicyActionsUpgradeItem');
      // With the legacy API disabled, the agentless upgrade opens a confirm modal instead of
      // linking to the (now-blocked) legacy edit route.
      expect(upgradeButton).not.toHaveAttribute('href');

      await act(async () => {
        fireEvent.click(upgradeButton);
      });

      const confirmButton = await utils.findByTestId('confirmModalConfirmButton');
      await act(async () => {
        fireEvent.click(confirmButton);
      });

      await waitFor(() => {
        expect(sendBulkUpgradeAgentlessPolicies).toHaveBeenCalledWith(['some-uuid2']);
      });
      expect(onUpgraded).toHaveBeenCalledTimes(1);
    });

    it('keeps the legacy upgrade link for a non-agentless policy', async () => {
      const agentPolicies = createMockAgentPolicies();
      const packagePolicy = createMockPackagePolicy({ hasUpgrade: true });
      const { utils } = renderMenu({ agentPolicies, packagePolicy });

      const upgradeButton = await utils.findByTestId('PackagePolicyActionsUpgradeItem');
      expect(upgradeButton).toHaveAttribute('href', '/test/upgrade-link');
    });
  });

  it('keeps the legacy upgrade link for an agentless policy while disableAgentlessLegacyAPI is off', async () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({
      ...allowedExperimentalValues,
      disableAgentlessLegacyAPI: false,
    });
    const agentPolicies = createMockAgentPolicies({ supports_agentless: true });
    const packagePolicy = createMockPackagePolicy({ hasUpgrade: true, supports_agentless: true });
    const { utils } = renderMenu({ agentPolicies, packagePolicy });

    const upgradeButton = await utils.findByTestId('PackagePolicyActionsUpgradeItem');
    // Flag off: the legacy edit-page upgrade still works, so the link is untouched.
    expect(upgradeButton).toHaveAttribute('href', '/test/upgrade-link');
    jest.mocked(ExperimentalFeaturesService.get).mockRestore();
  });

  describe('a policy managed by a cloud onboarding instance', () => {
    const onboardingPackagePolicy = (props: Partial<InMemoryPackagePolicy> = {}) =>
      createMockPackagePolicy({ onboarding_deployment_id: 'deploy-1', ...props });

    it('links to the onboarding instance instead of editing or deleting the policy', async () => {
      const { utils } = renderMenu({
        agentPolicies: createMockAgentPolicies(),
        packagePolicy: onboardingPackagePolicy(),
      });

      const manageItem = await utils.findByTestId('PackagePolicyActionsManageInOnboardingItem');
      expect(manageItem).toHaveAttribute(
        'href',
        expect.stringContaining('/aws?deploymentId=deploy-1')
      );
      expect(utils.queryByTestId('PackagePolicyActionsEditItem')).toBeNull();
      expect(utils.queryByText('Delete integration')).toBeNull();
      // A copy is not managed by the onboarding instance.
      expect(utils.getByTestId('PackagePolicyActionsCopyItem')).toBeInTheDocument();
    });

    it('explains instead of linking while the onboarding flow is turned off', async () => {
      const { utils } = renderMenu({
        agentPolicies: createMockAgentPolicies(),
        packagePolicy: onboardingPackagePolicy(),
        onboardingEnabled: false,
      });

      const manageItem = await utils.findByTestId('PackagePolicyActionsManageInOnboardingItem');
      expect(manageItem).toBeDisabled();
      expect(manageItem).not.toHaveAttribute('href');
      expect(utils.queryByTestId('PackagePolicyActionsEditItem')).toBeNull();
      expect(utils.queryByText('Delete integration')).toBeNull();
    });

    it('does not link to the upgrade page of an agent-based policy, which edits it', async () => {
      const { utils } = renderMenu({
        agentPolicies: createMockAgentPolicies(),
        packagePolicy: onboardingPackagePolicy({ hasUpgrade: true }),
      });

      await utils.findByTestId('PackagePolicyActionsManageInOnboardingItem');
      expect(utils.queryByTestId('PackagePolicyActionsUpgradeItem')).toBeNull();
    });

    it('keeps the in-place upgrade of a managed integration', async () => {
      jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({
        ...allowedExperimentalValues,
      });
      const { utils } = renderMenu({
        agentPolicies: createMockAgentPolicies({ supports_agentless: true }),
        packagePolicy: onboardingPackagePolicy({ hasUpgrade: true, supports_agentless: true }),
      });

      expect(await utils.findByTestId('PackagePolicyActionsUpgradeItem')).not.toHaveAttribute(
        'href'
      );
      jest.mocked(ExperimentalFeaturesService.get).mockRestore();
    });
  });

  it('Should not be able to delete integration from a managed policy', async () => {
    const agentPolicies = createMockAgentPolicies({ is_managed: true });
    const packagePolicy = createMockPackagePolicy();
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      expect(utils.queryByText('Delete integration')).toBeNull();
    });
  });

  it('Should be able to delete integration from a non-managed policy', async () => {
    const agentPolicies = createMockAgentPolicies({ is_managed: false });
    const packagePolicy = createMockPackagePolicy();
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      expect(utils.queryByText('Delete integration')).not.toBeNull();
    });
  });

  it('Should be able to delete integration from a managed agentless policy', async () => {
    const agentPolicies = createMockAgentPolicies({ is_managed: false, supports_agentless: true });
    const packagePolicy = createMockPackagePolicy();
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      expect(utils.queryByText('Delete integration')).not.toBeNull();
    });
  });

  it('Should show add button if the policy is not managed and showAddAgent=true', async () => {
    const agentPolicies = createMockAgentPolicies();
    const packagePolicy = createMockPackagePolicy({ hasUpgrade: true });
    const { utils } = renderMenu({ agentPolicies, packagePolicy, showAddAgent: true });
    await waitFor(() => {
      expect(utils.queryByText('Add agent')).not.toBeNull();
    });
  });

  it('Should not show add button if the policy is managed and showAddAgent=true', async () => {
    const agentPolicies = createMockAgentPolicies({ is_managed: true });
    const packagePolicy = createMockPackagePolicy({ hasUpgrade: true });
    const { utils } = renderMenu({ agentPolicies, packagePolicy, showAddAgent: true });
    await waitFor(() => {
      expect(utils.queryByText('Add agent')).toBeNull();
    });
  });

  it('Should not show add button if the policy is agentless and showAddAgent=true', async () => {
    const agentPolicies = createMockAgentPolicies({ supports_agentless: true });
    const packagePolicy = createMockPackagePolicy({ hasUpgrade: true });
    const { utils } = renderMenu({ agentPolicies, packagePolicy, showAddAgent: true });
    await waitFor(() => {
      expect(utils.queryByText('Add agent')).toBeNull();
    });
  });

  it('Should show Edit integration with correct href when agentPolicy is defined', async () => {
    const agentPolicies = createMockAgentPolicies();
    const packagePolicy = createMockPackagePolicy();
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      const editButton = utils.getByTestId('PackagePolicyActionsEditItem');
      expect(editButton).not.toHaveAttribute('disabled');
      expect(editButton).toHaveAttribute('href');
      expect(useLink().getHref as jest.Mock).toHaveBeenCalledWith('edit_integration', {
        policyId: 'some-uuid1',
        packagePolicyId: 'some-uuid2',
      });
      expect(editButton).toHaveAttribute(
        'href',
        '/mock/app/fleet/policies/some-uuid1/edit-integration/some-uuid2'
      );
    });
  });

  it.each([
    ['installed-integrations', '?from=installed-integrations'],
    ['integration-policies', ''],
  ] as const)(
    'Should open Edit and Copy integration in Integrations when returning to %s',
    async (returnTarget, query) => {
      const agentPolicies = createMockAgentPolicies();
      const packagePolicy = createMockPackagePolicy();
      const { utils } = renderMenu({ agentPolicies, packagePolicy, returnTarget });
      await waitFor(() => {
        expect(utils.getByTestId('PackagePolicyActionsEditItem')).toHaveAttribute(
          'href',
          `/mock/app/integrations/edit-integration/some-uuid2${query}`
        );
        expect(utils.getByTestId('PackagePolicyActionsCopyItem')).toHaveAttribute(
          'href',
          `/mock/app/integrations/copy-integration/some-uuid2${query}`
        );
      });
    }
  );

  it('Should show Edit integration with correct href when an agentless agentPolicy is defined', async () => {
    const agentPolicies = createMockAgentPolicies({});
    const packagePolicy = createMockPackagePolicy({
      supports_agentless: true,
    });
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      const editButton = utils.getByTestId('PackagePolicyActionsEditItem');
      expect(editButton).not.toHaveAttribute('disabled');
      expect(editButton).toHaveAttribute('href');
      expect(jest.mocked(useLink().getHref)).toHaveBeenCalledWith('integration_policy_edit', {
        packagePolicyId: 'some-uuid2',
      });
      // Agentless edit links carry the detect-before-read hint so the edit page uses the
      // agentless API instead of the package-policy API.
      expect(editButton).toHaveAttribute(
        'href',
        '/mock/app/integrations/edit-integration/some-uuid2?from=fleet-policy-list&isAgentless=true'
      );
    });
  });

  it('Should not append the isAgentless hint to agentless edit links when the agentless policies UI is disabled', async () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({
      ...allowedExperimentalValues,
      enableAgentlessPoliciesUI: false,
      // disableAgentlessLegacyAPI forces the UI on, so it must be off to exercise the disabled path.
      disableAgentlessLegacyAPI: false,
    });
    const agentPolicies = createMockAgentPolicies({});
    const packagePolicy = createMockPackagePolicy({
      supports_agentless: true,
    });
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      const editButton = utils.getByTestId('PackagePolicyActionsEditItem');
      // Route target is unchanged; only the hint is suppressed so the edit page falls
      // back to the legacy package-policy APIs.
      expect(editButton).toHaveAttribute(
        'href',
        '/mock/app/integrations/edit-integration/some-uuid2?from=fleet-policy-list'
      );
    });
    jest.mocked(ExperimentalFeaturesService.get).mockRestore();
  });

  it('Should show Edit integration with correct href when there is no agent policy', async () => {
    const packagePolicy = createMockPackagePolicy({
      policy_ids: [],
    });
    const { utils } = renderMenu({
      agentPolicies: [],
      packagePolicy,
    });
    await waitFor(() => {
      const editButton = utils.getByTestId('PackagePolicyActionsEditItem');
      expect(editButton).not.toHaveAttribute('disabled');
      expect(editButton).toHaveAttribute('href');
      expect(useLink().getHref as jest.Mock).toHaveBeenCalledWith('integration_policy_edit', {
        packagePolicyId: 'some-uuid2',
      });
    });
  });

  it('Should disable Copy integration for excluded packages', async () => {
    const agentPolicies = createMockAgentPolicies();
    const packagePolicy = createMockPackagePolicy({
      package: {
        name: 'endpoint',
        version: '1.0.0',
        title: 'Elastic Defend',
      },
    });
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      const copyButton = utils.getByTestId('PackagePolicyActionsCopyItem');
      expect(copyButton).toBeDisabled();
    });
  });

  it('Should enable Copy integration for non-excluded packages', async () => {
    const agentPolicies = createMockAgentPolicies();
    const packagePolicy = createMockPackagePolicy({
      package: {
        name: 'some-other-package',
        version: '1.0.0',
        title: 'Some Other Package',
      },
    });
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      const copyButton = utils.getByTestId('PackagePolicyActionsCopyItem');
      expect(copyButton).not.toBeDisabled();
    });
  });

  it('Should show "Review policy upgrade" when hasUpgrade, keepPoliciesUpToDate, and review is declined', async () => {
    const agentPolicies = createMockAgentPolicies();
    const packagePolicy = createMockPackagePolicy({
      hasUpgrade: true,
      keepPoliciesUpToDate: true,
      pendingUpgradeReview: {
        target_version: '2.0.0',
        reason: 'deprecated',
        created_at: '2026-01-01T00:00:00.000Z',
        action: 'declined',
      },
      package: { name: 'test-pkg', version: '1.0.0', title: 'Test Package' },
    });
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      expect(utils.getByTestId('PackagePolicyActionsDeclinedUpgradeItem')).not.toBeNull();
      expect(utils.queryByTestId('PackagePolicyActionsUpgradeItem')).toBeNull();
    });
  });

  it('Should show "Review policy upgrade" when hasUpgrade, keepPoliciesUpToDate, and review is pending', async () => {
    const agentPolicies = createMockAgentPolicies();
    const packagePolicy = createMockPackagePolicy({
      hasUpgrade: true,
      keepPoliciesUpToDate: true,
      pendingUpgradeReview: {
        target_version: '2.0.0',
        reason: 'deprecated',
        created_at: '2026-01-01T00:00:00.000Z',
        action: 'pending',
      },
      package: { name: 'test-pkg', version: '1.0.0', title: 'Test Package' },
    });
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      expect(utils.getByTestId('PackagePolicyActionsDeclinedUpgradeItem')).not.toBeNull();
      expect(utils.queryByTestId('PackagePolicyActionsUpgradeItem')).toBeNull();
    });
  });

  it('Should show standard upgrade button when hasUpgrade but keepPoliciesUpToDate is false', async () => {
    const agentPolicies = createMockAgentPolicies();
    const packagePolicy = createMockPackagePolicy({
      hasUpgrade: true,
      keepPoliciesUpToDate: false,
      pendingUpgradeReview: {
        target_version: '2.0.0',
        reason: 'deprecated',
        created_at: '2026-01-01T00:00:00.000Z',
        action: 'declined',
      },
      package: { name: 'test-pkg', version: '1.0.0', title: 'Test Package' },
    });
    const { utils } = renderMenu({ agentPolicies, packagePolicy });
    await waitFor(() => {
      expect(utils.getByTestId('PackagePolicyActionsUpgradeItem')).not.toBeNull();
      expect(utils.queryByTestId('PackagePolicyActionsDeclinedUpgradeItem')).toBeNull();
    });
  });

  describe('"Copy support info" button', () => {
    beforeEach(() => {
      capturedCopyText = undefined;
      useGetOneAgentPolicyMock.mockReturnValue({ data: undefined, isLoading: false } as any);
    });

    it('should not render for non-agentless policies', async () => {
      const agentPolicies = createMockAgentPolicies();
      const packagePolicy = createMockPackagePolicy({ supports_agentless: false });
      const { utils } = renderMenu({ agentPolicies, packagePolicy });
      await waitFor(() => {
        expect(utils.queryByTestId('PackagePolicyActionsCopySupportInfoItem')).toBeNull();
      });
    });

    it('should render for agentless policies', async () => {
      const agentPolicies = createMockAgentPolicies({ supports_agentless: true });
      const packagePolicy = createMockPackagePolicy({ supports_agentless: true });
      const { utils } = renderMenu({ agentPolicies, packagePolicy });
      await waitFor(() => {
        expect(utils.getByTestId('PackagePolicyActionsCopySupportInfoItem')).not.toBeNull();
      });
    });

    it('should copy the support info and show a success toast when clicked', async () => {
      mockCopy.mockClear();
      const { useStartServices } = jest.requireMock('../hooks');
      const { addSuccess } = useStartServices().notifications.toasts;
      addSuccess.mockClear();
      const agentPolicies = createMockAgentPolicies({ supports_agentless: true });
      const packagePolicy = createMockPackagePolicy({ supports_agentless: true });
      const { utils } = renderMenu({ agentPolicies, packagePolicy });
      await waitFor(() => {
        expect(utils.getByTestId('PackagePolicyActionsCopySupportInfoItem')).not.toBeNull();
      });
      fireEvent.click(utils.getByTestId('PackagePolicyActionsCopySupportInfoItem'));
      expect(mockCopy).toHaveBeenCalledTimes(1);
      expect(addSuccess).toHaveBeenCalledWith('Support info copied to clipboard');
    });

    it('should include deployment_id and policy_id from agentPolicy on ECH', async () => {
      const agentPolicies = createMockAgentPolicies({
        id: 'policy-uuid',
        supports_agentless: true,
        agentless: {},
      } as any);
      const packagePolicy = createMockPackagePolicy({
        supports_agentless: true,
        policy_ids: ['policy-uuid'],
        package: { name: 'cloud_security_posture', version: '1.0.0', title: 'CSPM' },
      });
      renderMenu({ agentPolicies, packagePolicy });
      await waitFor(() => {
        expect(capturedCopyText).toEqual(
          'elastic-support-bundle\ndeployment_id=abc123def456\npolicy_id=policy-uuid\nintegration=cloud_security_posture'
        );
      });
    });

    it('should include cluster_id when present on agentPolicy', async () => {
      const agentPolicies = createMockAgentPolicies({
        id: 'policy-uuid',
        supports_agentless: true,
        agentless: { cluster_id: 'my-cluster' },
      } as any);
      const packagePolicy = createMockPackagePolicy({
        supports_agentless: true,
        policy_ids: ['policy-uuid'],
        package: { name: 'cloud_security_posture', version: '1.0.0', title: 'CSPM' },
      });
      renderMenu({ agentPolicies, packagePolicy });
      await waitFor(() => {
        expect(capturedCopyText).toEqual(
          'elastic-support-bundle\ndeployment_id=abc123def456\ncluster_id=my-cluster\npolicy_id=policy-uuid\nintegration=cloud_security_posture'
        );
      });
    });

    it('should fall back to useGetOneAgentPolicy for cluster_id when agentPolicies is empty', async () => {
      useGetOneAgentPolicyMock.mockReturnValue({
        data: {
          item: {
            id: 'policy-uuid',
            agentless: { cluster_id: 'fetched-cluster' },
          },
        },
        isLoading: false,
      } as any);
      const packagePolicy = createMockPackagePolicy({
        supports_agentless: true,
        policy_ids: ['policy-uuid'],
        package: { name: 'cloud_security_posture', version: '1.0.0', title: 'CSPM' },
      });
      renderMenu({ agentPolicies: [], packagePolicy });
      await waitFor(() => {
        expect(capturedCopyText).toEqual(
          'elastic-support-bundle\ndeployment_id=abc123def456\ncluster_id=fetched-cluster\npolicy_id=policy-uuid\nintegration=cloud_security_posture'
        );
      });
    });

    it('should fall back to useGetOneAgentPolicy for cluster_id when the agent policy is a minimal synthesized one', async () => {
      useGetOneAgentPolicyMock.mockReturnValue({
        data: {
          item: {
            id: 'policy-uuid',
            agentless: { cluster_id: 'fetched-cluster' },
          },
        },
        isLoading: false,
      } as any);
      // The agentless deployments table synthesizes agent policies without `agentless` details.
      const agentPolicies = [
        { id: 'policy-uuid', name: 'Test Policy', supports_agentless: true },
      ] as AgentPolicy[];
      const packagePolicy = createMockPackagePolicy({
        supports_agentless: true,
        policy_ids: ['policy-uuid'],
        package: { name: 'cloud_security_posture', version: '1.0.0', title: 'CSPM' },
      });
      renderMenu({ agentPolicies, packagePolicy });
      await waitFor(() => {
        expect(capturedCopyText).toEqual(
          'elastic-support-bundle\ndeployment_id=abc123def456\ncluster_id=fetched-cluster\npolicy_id=policy-uuid\nintegration=cloud_security_posture'
        );
      });
    });

    it('should use project_id instead of deployment_id on serverless', async () => {
      const { useStartServices } = jest.requireMock('../hooks');
      const serverlessReturnValue = {
        application: { navigateToApp: jest.fn() },
        notifications: { toasts: { addSuccess: jest.fn() } },
        cloud: {
          isCloudEnabled: true,
          isServerlessEnabled: true,
          serverless: { projectId: 'my-project-id' },
        },
      };
      useStartServices.mockReturnValue(serverlessReturnValue);
      const agentPolicies = createMockAgentPolicies({
        id: 'policy-uuid',
        supports_agentless: true,
        agentless: {},
      } as any);
      const packagePolicy = createMockPackagePolicy({
        supports_agentless: true,
        policy_ids: ['policy-uuid'],
        package: { name: 'cloud_security_posture', version: '1.0.0', title: 'CSPM' },
      });
      renderMenu({ agentPolicies, packagePolicy });
      await waitFor(() => {
        expect(capturedCopyText).toEqual(
          'elastic-support-bundle\nproject_id=my-project-id\npolicy_id=policy-uuid\nintegration=cloud_security_posture'
        );
      });
      // Restore default mock for subsequent tests
      useStartServices.mockReturnValue({
        application: { navigateToApp: jest.fn() },
        notifications: { toasts: { addSuccess: jest.fn() } },
        cloud: {
          isCloudEnabled: true,
          isServerlessEnabled: false,
          deploymentId: 'abc123def456',
        },
      });
    });
  });

  describe('"Details" action', () => {
    it('should not render for non-agentless policies', async () => {
      const agentPolicies = createMockAgentPolicies();
      const packagePolicy = createMockPackagePolicy({ supports_agentless: false });
      const { utils } = renderMenu({ agentPolicies, packagePolicy });
      await waitFor(() => {
        expect(utils.queryByTestId('PackagePolicyActionsDetailsItem')).toBeNull();
      });
    });

    it('should render and be disabled for agentless policies when no agent is enrolled', async () => {
      const agentPolicies = createMockAgentPolicies({ supports_agentless: true });
      const packagePolicy = createMockPackagePolicy({ supports_agentless: true });
      // No `agent` prop — not yet enrolled
      const { utils } = renderMenu({ agentPolicies, packagePolicy });
      await waitFor(() => {
        const detailsItem = utils.getByTestId('PackagePolicyActionsDetailsItem');
        expect(detailsItem).not.toBeNull();
        expect(detailsItem).toBeDisabled();
      });
    });

    it('should render and be enabled for agentless policies when an agent is enrolled', async () => {
      const agentPolicies = createMockAgentPolicies({ supports_agentless: true });
      const packagePolicy = createMockPackagePolicy({ supports_agentless: true });
      const agent = createMockAgent();
      const { utils } = renderMenu({ agentPolicies, packagePolicy, agent });
      await waitFor(() => {
        const detailsItem = utils.getByTestId('PackagePolicyActionsDetailsItem');
        expect(detailsItem).not.toBeDisabled();
      });
    });

    it('should open the status details flyout when clicked', async () => {
      const agentPolicies = createMockAgentPolicies({ supports_agentless: true });
      const packagePolicy = createMockPackagePolicy({ supports_agentless: true });
      const agent = createMockAgent();
      const { utils } = renderMenu({ agentPolicies, packagePolicy, agent });

      const detailsItem = await utils.findByTestId('PackagePolicyActionsDetailsItem');
      await act(async () => {
        fireEvent.click(detailsItem);
      });

      await waitFor(() => {
        expect(utils.getByTestId('agentlessStatusDetailsFlyout')).not.toBeNull();
      });
    });
  });
});

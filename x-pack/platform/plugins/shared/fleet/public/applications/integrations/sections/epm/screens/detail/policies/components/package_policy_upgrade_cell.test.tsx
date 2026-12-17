/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';

import type { AgentPolicy, InMemoryPackagePolicy } from '../../../../../../types';
import { ExperimentalFeaturesService } from '../../../../../../services';
import { allowedExperimentalValues } from '../../../../../../../../../common/experimental_features';

import { PackagePolicyUpgradeCell } from './package_policy_upgrade_cell';

jest.mock('../../../../../../hooks', () => ({
  ...jest.requireActual('../../../../../../hooks'),
  useLink: jest.fn().mockReturnValue({ getHref: jest.fn().mockReturnValue('/mock/upgrade') }),
  useAuthz: jest.fn().mockReturnValue({ integrations: { writeIntegrationPolicies: true } }),
  useStartServices: jest.fn().mockReturnValue({
    notifications: {
      toasts: { addSuccess: jest.fn(), addWarning: jest.fn(), addError: jest.fn() },
    },
  }),
  // Stubbed so opening the confirm modal never risks a real request; the actual upgrade call +
  // refresh are covered end-to-end by the shared hook via `package_policy_actions_menu.test.tsx`.
  sendBulkUpgradeAgentlessPolicies: jest.fn(),
}));

jest.mock('../../../installed_integrations/components/pending_upgrade_review_status', () => ({
  PendingUpgradeReviewStatus: () => <div data-test-subj="pendingUpgradeReviewStatus" />,
}));

// These renders take ~45ms, so the 5s default only ever fails to a CI wall-clock stall.
jest.setTimeout(30_000);

const agentPolicies = [
  { id: 'agentless-1', name: 'Agentless', supports_agentless: true },
] as AgentPolicy[];

const createPackagePolicy = (props: Partial<InMemoryPackagePolicy> = {}): InMemoryPackagePolicy =>
  ({
    id: 'pp-1',
    name: 'my-agentless-policy',
    hasUpgrade: true,
    upgradeVersion: '0.5.0',
    package: { name: 'nginx', title: 'Nginx', version: '0.4.0' },
    ...props,
  }) as InMemoryPackagePolicy;

function renderCell(props: Partial<React.ComponentProps<typeof PackagePolicyUpgradeCell>> = {}) {
  return render(
    <IntlProvider>
      <PackagePolicyUpgradeCell
        agentPolicies={agentPolicies}
        packagePolicy={createPackagePolicy()}
        returnTarget="integration-policies"
        {...props}
      />
    </IntlProvider>
  );
}

describe('PackagePolicyUpgradeCell', () => {
  beforeEach(() => {
    ExperimentalFeaturesService.init(allowedExperimentalValues);
  });

  afterEach(() => {
    if (jest.isMockFunction(ExperimentalFeaturesService.get)) {
      jest.mocked(ExperimentalFeaturesService.get).mockRestore();
    }
  });

  it('links to the legacy upgrade route for a non-agentless policy', () => {
    const utils = renderCell({ packagePolicy: createPackagePolicy({ supports_agentless: false }) });
    const button = utils.getByTestId('integrationPolicyUpgradeBtn');
    expect(button).toHaveAttribute('href');
  });

  it('links to the legacy upgrade route for an agentless policy while disableAgentlessLegacyAPI is off', () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({
      ...allowedExperimentalValues,
      disableAgentlessLegacyAPI: false,
    });
    const utils = renderCell({ packagePolicy: createPackagePolicy({ supports_agentless: true }) });
    const button = utils.getByTestId('integrationPolicyUpgradeBtn');
    // Flag off (default): the legacy edit-page upgrade still works, so the link is untouched.
    expect(button).toHaveAttribute('href');
  });

  it('does not link to the upgrade page of an agent-based policy managed by a cloud onboarding instance', () => {
    const utils = renderCell({
      packagePolicy: createPackagePolicy({
        supports_agentless: false,
        onboarding_deployment_id: 'deploy-1',
      }),
    });

    // The upgrade page edits the policy, which only the onboarding flow may do.
    expect(utils.queryByTestId('integrationPolicyUpgradeBtn')).not.toBeInTheDocument();
  });

  it('keeps the pending upgrade review of a package that keeps policies up to date for a policy managed by a cloud onboarding instance', () => {
    // The review is a package-level prompt, not the policy's upgrade page.
    const utils = renderCell({
      packagePolicy: createPackagePolicy({
        supports_agentless: false,
        onboarding_deployment_id: 'deploy-1',
        keepPoliciesUpToDate: true,
        pendingUpgradeReview: { target_version: '0.5.0', action: 'pending' },
      } as Partial<InMemoryPackagePolicy>),
    });

    expect(utils.getByTestId('pendingUpgradeReviewStatus')).toBeInTheDocument();
  });

  describe('with disableAgentlessLegacyAPI enabled', () => {
    beforeEach(() => {
      // disableAgentlessLegacyAPI is on by default via allowedExperimentalValues.
      jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({
        ...allowedExperimentalValues,
      });
    });

    it('opens the agentless upgrade confirm modal instead of linking to the legacy route', async () => {
      const utils = renderCell({
        packagePolicy: createPackagePolicy({ supports_agentless: true }),
      });

      const button = utils.getByTestId('integrationPolicyUpgradeBtn');
      // The agentless upgrade opens a confirm modal instead of linking to the (blocked) legacy route.
      expect(button).not.toHaveAttribute('href');

      await act(async () => {
        fireEvent.click(button);
      });

      // The shared agentless-upgrade confirm modal is shown.
      expect(utils.getByTestId('confirmModalConfirmButton')).toBeInTheDocument();
    });

    it('keeps the in-place upgrade of a managed integration managed by a cloud onboarding instance', () => {
      const utils = renderCell({
        packagePolicy: createPackagePolicy({
          supports_agentless: true,
          onboarding_deployment_id: 'deploy-1',
        }),
      });

      expect(utils.getByTestId('integrationPolicyUpgradeBtn')).not.toHaveAttribute('href');
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, act } from '@testing-library/react';

import { createIntegrationsTestRendererMock } from '../../../../../../../mock';
import type { InstalledPackageUIPackageListItem } from '../types';

jest.mock('../../../../../../../hooks', () => {
  const originalModule = jest.requireActual('../../../../../../../hooks');
  return {
    ...originalModule,
    useAuthz: jest.fn(),
    useLicense: jest.fn(),
    useLink: jest.fn().mockReturnValue({
      getHref: jest.fn().mockReturnValue('/app/integrations/detail/test-1.0.0/overview'),
    }),
  };
});

jest.mock('../hooks/use_url_filters', () => ({
  useViewPolicies: jest.fn().mockReturnValue({
    addViewPolicies: jest.fn(),
  }),
  useViewOnboardingInstances: jest.fn().mockReturnValue({
    addViewOnboardingInstances: jest.fn(),
  }),
}));

jest.mock('../hooks/use_installed_integrations_actions', () => ({
  useInstalledIntegrationsActions: jest.fn().mockReturnValue({
    actions: {
      bulkUninstallIntegrationsWithConfirmModal: jest.fn(),
      bulkUpgradeIntegrationsWithConfirmModal: jest.fn(),
      bulkRollbackIntegrationsWithConfirmModal: jest.fn(),
    },
    rollingbackIntegrations: [],
  }),
}));

jest.mock('../hooks/use_rollback_available', () => ({
  useRollbackAvailablePackages: jest.fn(),
  hasPreviousVersion: jest.fn((item) => !!item.installationInfo?.previous_version),
  isRollbackTTLExpired: jest.fn((item) => item.installationInfo?.is_rollback_ttl_expired ?? false),
}));
jest.mock('../../../../../services', () => ({
  ExperimentalFeaturesService: {
    get: jest.fn().mockReturnValue({ enablePackageRollback: true }),
  },
  doesPackageHaveIntegrations: (pkg: any) => (pkg.policy_templates || []).length > 1,
}));

import { useAuthz, useLicense } from '../../../../../../../hooks';
import { useRollbackAvailablePackages } from '../hooks/use_rollback_available';
import { useInstalledIntegrationsActions } from '../hooks/use_installed_integrations_actions';
import { useViewOnboardingInstances } from '../hooks/use_url_filters';

import { InstalledIntegrationsTable } from './installed_integrations_table';

const mockUseAuthz = useAuthz as jest.Mock;
const mockUseLicense = useLicense as jest.Mock;
const mockUseRollbackAvailablePackages = useRollbackAvailablePackages as jest.Mock;
const mockUseInstalledIntegrationsActions = useInstalledIntegrationsActions as jest.Mock;

describe('InstalledIntegrationsTable', () => {
  const basePackage: InstalledPackageUIPackageListItem = {
    name: 'test-package',
    title: 'Test Package',
    version: '1.2.0',
    status: 'installed',
    installationInfo: {
      version: '1.2.0',
      previous_version: '1.0.0',
      install_source: 'registry',
      is_rollback_ttl_expired: false,
    },
    icons: [{ src: 'icon.svg', path: 'path/icon.svg', type: 'image/svg+xml' }],
    packagePoliciesInfo: {
      count: 0,
    },
    ui: {
      installation_status: 'installed',
    },
  } as InstalledPackageUIPackageListItem;

  const defaultPagination = {
    pagination: {
      currentPage: 1,
      pageSize: 20,
    },
    pageSizeOptions: [10, 20, 50],
    setPagination: jest.fn(),
  };

  const defaultSelection = {
    selectedItems: [],
    setSelectedItems: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();

    mockUseAuthz.mockReturnValue({
      fleet: {
        readAgentPolicies: true,
      },
      integrations: {
        installPackages: true,
        upgradePackages: true,
        removePackages: true,
      },
    });

    mockUseLicense.mockReturnValue({
      isEnterprise: jest.fn().mockReturnValue(true),
    });

    mockUseRollbackAvailablePackages.mockReturnValue({
      'test-package': true,
    });

    mockUseInstalledIntegrationsActions.mockReturnValue({
      actions: {
        bulkUninstallIntegrationsWithConfirmModal: jest.fn(),
        bulkUpgradeIntegrationsWithConfirmModal: jest.fn(),
        bulkRollbackIntegrationsWithConfirmModal: jest.fn(),
      },
      rollingbackIntegrations: [],
    });
  });

  const renderComponent = (
    packages: InstalledPackageUIPackageListItem[],
    overrides?: {
      onboardingInstanceCounts?: Map<string, number>;
      isOnboardingEnabled?: boolean;
      rollingbackIntegrations?: InstalledPackageUIPackageListItem[];
      rollbackAvailable?: Record<string, boolean>;
    }
  ) => {
    if (overrides?.rollingbackIntegrations !== undefined) {
      mockUseInstalledIntegrationsActions.mockReturnValue({
        actions: {
          bulkUninstallIntegrationsWithConfirmModal: jest.fn(),
          bulkUpgradeIntegrationsWithConfirmModal: jest.fn(),
          bulkRollbackIntegrationsWithConfirmModal: jest.fn(),
        },
        rollingbackIntegrations: overrides.rollingbackIntegrations,
      });
    }

    if (overrides?.rollbackAvailable) {
      mockUseRollbackAvailablePackages.mockReturnValue(overrides.rollbackAvailable);
    }

    const renderer = createIntegrationsTestRendererMock();

    const result = renderer.render(
      <InstalledIntegrationsTable
        installedPackages={packages}
        total={packages.length}
        isLoading={false}
        pagination={defaultPagination}
        selection={defaultSelection}
        onboardingInstanceCounts={overrides?.onboardingInstanceCounts}
        isOnboardingEnabled={overrides?.isOnboardingEnabled}
      />
    );

    return {
      ...result,
      rerender: (newPackages: InstalledPackageUIPackageListItem[]) => {
        return renderer.render(
          <InstalledIntegrationsTable
            installedPackages={newPackages}
            total={newPackages.length}
            isLoading={false}
            pagination={defaultPagination}
            selection={defaultSelection}
          />
        );
      },
    };
  };

  describe('Rollback action', () => {
    it('should be disabled when package is rolling back', async () => {
      const rollingBackPackage = {
        ...basePackage,
        ui: { installation_status: 'rolling_back' },
      } as InstalledPackageUIPackageListItem;
      renderComponent([rollingBackPackage], {
        rollingbackIntegrations: [rollingBackPackage],
        rollbackAvailable: { 'test-package': true },
      });

      const actionButton = screen.getByTestId('euiCollapsedItemActionsButton');
      await act(async () => {
        actionButton.click();
      });
      const rollbackButton = screen.getByTestId('rollbackButton');
      expect(rollbackButton).toBeDisabled();
    });

    it('should be enabled when package is available and not rolling back', async () => {
      renderComponent([basePackage], {
        rollingbackIntegrations: [],
        rollbackAvailable: { 'test-package': true },
      });
      const actionButton = screen.getByTestId('euiCollapsedItemActionsButton');
      await act(async () => {
        actionButton.click();
      });
      const rollbackButton = screen.getByTestId('rollbackButton');
      expect(rollbackButton).toBeEnabled();
    });

    it('should be disabled when package is not available for rollback', async () => {
      renderComponent([basePackage], {
        rollingbackIntegrations: [],
        rollbackAvailable: { 'test-package': false },
      });
      const actionButton = screen.getByTestId('euiCollapsedItemActionsButton');
      await act(async () => {
        actionButton.click();
      });
      const rollbackButton = screen.getByTestId('rollbackButton');
      expect(rollbackButton).toBeDisabled();
    });
  });

  describe('Attached policies column', () => {
    const getCellText = () => {
      const headers = screen.getAllByRole('columnheader');
      const index = headers.findIndex((th) => th.textContent?.includes('Attached policies'));
      expect(index).toBeGreaterThan(-1);
      return screen.getAllByRole('row')[1].querySelectorAll('td')[index].textContent;
    };

    it('shows a dash when no policies are attached', () => {
      renderComponent([basePackage]);
      expect(getCellText()).toContain('-');
      expect(screen.queryByText(/^View \d+ polic/)).not.toBeInTheDocument();
    });

    it('shows a link to the policies when policies are attached', () => {
      renderComponent([{ ...basePackage, packagePoliciesInfo: { count: 2 } }]);
      expect(getCellText()).toContain('View 2 policies');
    });
  });

  describe('instances', () => {
    it('fixes the integration name column width only with the Instances column', () => {
      const { unmount } = renderComponent([basePackage]);
      expect(screen.getByText('Integration name').closest('th')).not.toHaveStyle({
        width: '340px',
      });
      unmount();

      renderComponent([basePackage], { onboardingInstanceCounts: new Map([['test-package', 1]]) });
      expect(screen.getByText('Integration name').closest('th')).toHaveStyle({ width: '340px' });
    });

    it('shows no column without instances', () => {
      renderComponent([basePackage]);
      expect(screen.queryByText('Instances')).not.toBeInTheDocument();
    });

    it('shows the count as a link for a package with instances', () => {
      renderComponent([basePackage], { onboardingInstanceCounts: new Map([['test-package', 3]]) });
      expect(screen.getByText('Instances')).toBeInTheDocument();
      expect(
        screen.getByTestId('installedIntegrationsTable.instancesLink.test-package')
      ).toHaveTextContent('3');
    });

    it('shows the Collection badge only for a package with instances', () => {
      renderComponent([basePackage], { onboardingInstanceCounts: new Map([['test-package', 1]]) });
      expect(
        screen.getByTestId('installedIntegrationsTable.collectionBadge.test-package')
      ).toHaveTextContent('Collection');
    });

    it('shows the Collection badge for a package of the AWS flow without instances', () => {
      renderComponent([{ ...basePackage, name: 'aws' }], { isOnboardingEnabled: true });
      expect(
        screen.getByTestId('installedIntegrationsTable.collectionBadge.aws')
      ).toBeInTheDocument();
    });

    it('shows no Collection badge for a package of the AWS flow when onboarding is off', () => {
      renderComponent([{ ...basePackage, name: 'aws' }]);
      expect(
        screen.queryByTestId('installedIntegrationsTable.collectionBadge.aws')
      ).not.toBeInTheDocument();
    });

    it('shows no Collection badge without instances', () => {
      renderComponent([basePackage]);
      expect(
        screen.queryByTestId('installedIntegrationsTable.collectionBadge.test-package')
      ).not.toBeInTheDocument();
    });

    it('opens the instances of the package on click', async () => {
      const addViewOnboardingInstances = jest.fn();
      (useViewOnboardingInstances as jest.Mock).mockReturnValue({ addViewOnboardingInstances });
      renderComponent([basePackage], { onboardingInstanceCounts: new Map([['test-package', 2]]) });

      await act(async () => {
        screen.getByTestId('installedIntegrationsTable.instancesLink.test-package').click();
      });

      expect(addViewOnboardingInstances).toHaveBeenCalledWith('test-package');
    });
  });
});

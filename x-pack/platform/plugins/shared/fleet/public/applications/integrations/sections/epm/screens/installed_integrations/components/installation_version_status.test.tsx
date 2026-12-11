/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react';

import { createIntegrationsTestRendererMock } from '../../../../../../../mock';
import type { InstalledPackageUIPackageListItem } from '../types';

jest.mock('../../../../../../../hooks', () => {
  const originalModule = jest.requireActual('../../../../../../../hooks');
  return {
    ...originalModule,
    useAuthz: jest.fn(),
  };
});

const mockBulkUpgradeIntegrationsWithConfirmModal = jest.fn();
jest.mock('../hooks/use_installed_integrations_actions', () => ({
  useInstalledIntegrationsActions: jest.fn(() => ({
    actions: {
      bulkUpgradeIntegrationsWithConfirmModal: mockBulkUpgradeIntegrationsWithConfirmModal,
    },
  })),
}));

import { useAuthz } from '../../../../../../../hooks';

import { InstallationVersionStatus } from './installation_version_status';

const mockUseAuthz = useAuthz as jest.Mock;

const failedItem = (
  installationStatus: 'upgrade_failed' | 'install_failed'
): InstalledPackageUIPackageListItem =>
  ({
    id: 'test-package',
    name: 'test-package',
    title: 'Test Package',
    version: '1.2.0',
    status: 'installed',
    installationInfo: {
      version: '1.0.0',
      latest_install_failed_attempts: [
        {
          created_at: '2026-11-12T10:00:00.000Z',
          target_version: '1.2.0',
          error: { name: 'Error', message: 'boom' },
        },
      ],
    },
    ui: { installation_status: installationStatus },
  }) as unknown as InstalledPackageUIPackageListItem;

describe('InstallationVersionStatus', () => {
  const setAuthz = (upgradePackages: boolean) =>
    mockUseAuthz.mockReturnValue({ integrations: { upgradePackages } });

  const renderAndOpenPopover = async (item: InstalledPackageUIPackageListItem) => {
    const renderer = createIntegrationsTestRendererMock();
    const result = renderer.render(<InstallationVersionStatus item={item} />);
    const statusLabel =
      item.ui.installation_status === 'upgrade_failed' ? 'Upgrade failed' : 'Install failed';
    await act(async () => {
      fireEvent.click(result.getAllByText(statusLabel)[0].closest('button')!);
    });
    return result;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    setAuthz(true);
  });

  it('retries the upgrade from the upgrade failed popover', async () => {
    const item = failedItem('upgrade_failed');
    const result = await renderAndOpenPopover(item);

    const retryButton = result.getByText('Retry Upgrade').closest('button')!;
    expect(retryButton).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(retryButton);
    });

    expect(mockBulkUpgradeIntegrationsWithConfirmModal).toHaveBeenCalledWith([item]);
    await waitFor(() => {
      expect(result.queryByText('Retry Upgrade')).not.toBeInTheDocument();
    });
  });

  it('disables Retry Upgrade and explains why without upgrade permissions', async () => {
    setAuthz(false);
    const result = await renderAndOpenPopover(failedItem('upgrade_failed'));

    expect(result.getByText('Retry Upgrade').closest('button')).toBeDisabled();
    expect(
      result.getByText("You don't have permissions to upgrade. Contact your administrator.")
    ).toBeInTheDocument();
  });

  it('does not show the permission message with upgrade permissions', async () => {
    const result = await renderAndOpenPopover(failedItem('upgrade_failed'));

    expect(
      result.queryByText("You don't have permissions to upgrade. Contact your administrator.")
    ).not.toBeInTheDocument();
  });

  it.each(['upload', 'custom'])(
    'disables Retry Upgrade for packages with install_source %s',
    async (installSource) => {
      const item = failedItem('upgrade_failed');
      item.installationInfo!.install_source = installSource as any;
      const result = await renderAndOpenPopover(item);

      expect(result.getByText('Retry Upgrade').closest('button')).toBeDisabled();
      expect(
        result.getByText(
          "This integration was not installed from the registry, so the upgrade can't be retried from here."
        )
      ).toBeInTheDocument();
    }
  );

  it('does not render Retry Upgrade for a failed install', async () => {
    const result = await renderAndOpenPopover(failedItem('install_failed'));

    expect(result.queryByText('Retry Upgrade')).not.toBeInTheDocument();
  });
});

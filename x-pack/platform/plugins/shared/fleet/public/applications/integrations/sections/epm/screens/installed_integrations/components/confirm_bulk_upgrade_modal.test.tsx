/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';

import { createIntegrationsTestRendererMock } from '../../../../../../../mock';
import type { InstalledPackageUIPackageListItem } from '../types';

import { ConfirmBulkUpgradeModal } from './confirm_bulk_upgrade_modal';

const createItem = (name: string, policiesCount?: number) =>
  ({
    name,
    title: name,
    version: '2.0.0',
    installationInfo: { version: '1.0.0' },
    packagePoliciesInfo: policiesCount === undefined ? undefined : { count: policiesCount },
  }) as unknown as InstalledPackageUIPackageListItem;

describe('ConfirmBulkUpgradeModal', () => {
  const onClose = jest.fn();
  const onConfirm = jest.fn();

  const renderModal = (selectedItems: InstalledPackageUIPackageListItem[]) =>
    createIntegrationsTestRendererMock().render(
      <ConfirmBulkUpgradeModal
        selectedItems={selectedItems}
        onClose={onClose}
        onConfirm={onConfirm}
      />
    );

  beforeEach(() => {
    jest.clearAllMocks();
    onConfirm.mockResolvedValue(undefined);
  });

  it('does not show the policies switch when no selected integration has policies', async () => {
    renderModal([createItem('aws', 0), createItem('system')]);

    expect(screen.queryByTestId('upgradeIntegrationsPoliciesSwitch')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Upgrade to latest version'));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith({ updatePolicies: false }));
  });

  it('shows the policies switch, off by default, when a selected integration has policies', async () => {
    renderModal([createItem('aws', 0), createItem('system', 2)]);

    const policiesSwitch = screen.getByTestId('upgradeIntegrationsPoliciesSwitch');
    expect(policiesSwitch).toBeInTheDocument();
    expect(policiesSwitch).not.toBeChecked();

    fireEvent.click(policiesSwitch);
    fireEvent.click(screen.getByText('Upgrade to latest version'));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith({ updatePolicies: true }));
  });
});

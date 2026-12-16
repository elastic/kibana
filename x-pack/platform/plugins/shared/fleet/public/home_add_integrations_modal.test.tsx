/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';

import { createFleetAuthzMock } from '../common/mocks';
import type { FleetAuthz } from '../common';

import type { AddIntegrationModalStart } from './applications/integrations/add_integration_modal/types';
import { createHomeAddIntegrationsModal } from './home_add_integrations_modal';

describe('createHomeAddIntegrationsModal', () => {
  const createModalStart = (isEnabled: boolean): AddIntegrationModalStart => ({
    useIsEnabled: () => isEnabled,
    Component: ({ onSelect, onClose }) => (
      <div data-test-subj="mockAddIntegrationModal">
        <button
          type="button"
          onClick={() => onSelect({ pkgName: 'apache', pkgVersion: '1.0.0', integration: 'logs' })}
        >
          select
        </button>
        <button type="button" onClick={onClose}>
          close
        </button>
      </div>
    ),
    navigateToSelection: jest.fn().mockResolvedValue(undefined),
  });

  const authzWith = (canAddIntegrations: boolean): FleetAuthz => {
    const authz = createFleetAuthzMock();
    return { ...authz, integrations: { ...authz.integrations, all: canAddIntegrations } };
  };

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])(
    'with the flag %s and the privilege %s, is enabled: %s',
    (isFlagEnabled, canAddIntegrations, expected) => {
      const { useIsEnabled } = createHomeAddIntegrationsModal(
        createModalStart(isFlagEnabled),
        authzWith(canAddIntegrations)
      );
      expect(renderHook(() => useIsEnabled()).result.current).toBe(expected);
    }
  );

  it('closes and opens the selected integration, with Cancel going back to home', async () => {
    const modalStart = createModalStart(true);
    let resolveNavigation: () => void = () => {};
    jest.mocked(modalStart.navigateToSelection).mockReturnValue(
      new Promise<void>((resolve) => {
        resolveNavigation = resolve;
      })
    );
    const onClose = jest.fn();
    const onNavigatingChange = jest.fn();
    const { Component } = createHomeAddIntegrationsModal(modalStart, authzWith(true));
    render(<Component onClose={onClose} onNavigatingChange={onNavigatingChange} />);

    fireEvent.click(screen.getByText('select'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(modalStart.navigateToSelection).toHaveBeenCalledWith(
      { pkgName: 'apache', pkgVersion: '1.0.0', integration: 'logs' },
      { appId: 'home', path: '#/' }
    );
    expect(onNavigatingChange).toHaveBeenCalledTimes(1);
    expect(onNavigatingChange).toHaveBeenLastCalledWith(true);

    resolveNavigation();
    await waitFor(() => expect(onNavigatingChange).toHaveBeenLastCalledWith(false));
  });

  it('closes without navigating', () => {
    const modalStart = createModalStart(true);
    const onClose = jest.fn();
    const { Component } = createHomeAddIntegrationsModal(modalStart, authzWith(true));
    const onNavigatingChange = jest.fn();
    render(<Component onClose={onClose} onNavigatingChange={onNavigatingChange} />);

    fireEvent.click(screen.getByText('close'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(modalStart.navigateToSelection).not.toHaveBeenCalled();
    expect(onNavigatingChange).not.toHaveBeenCalled();
  });
});

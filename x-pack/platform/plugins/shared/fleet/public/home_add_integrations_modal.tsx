/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import type { AddIntegrationsModal, AddIntegrationsModalProps } from '@kbn/home-plugin/public';

import type { FleetAuthz } from '../common';

import type {
  AddIntegrationModalSelection,
  AddIntegrationModalStart,
} from './applications/integrations/add_integration_modal/types';

// Stays in Fleet's page-load bundle: import only types and what that bundle already holds.

/** Cancel on the add integration page goes back to the home page. */
const HOME_RETURN_TO = { appId: 'home', path: '#/' };

/**
 * The Add integration modal for the Add integrations button on the home page, for users who can
 * add integrations.
 */
export const createHomeAddIntegrationsModal = (
  { useIsEnabled, Component: AddIntegrationModal, navigateToSelection }: AddIntegrationModalStart,
  authz: FleetAuthz
): AddIntegrationsModal => {
  const HomeAddIntegrationsModal: React.FC<AddIntegrationsModalProps> = ({
    onClose,
    onNavigatingChange,
  }) => {
    const onSelect = useCallback(
      async (selection: AddIntegrationModalSelection) => {
        onClose();
        onNavigatingChange(true);
        // Shows an error toast instead of rejecting.
        await navigateToSelection(selection, HOME_RETURN_TO);
        onNavigatingChange(false);
      },
      [onClose, onNavigatingChange]
    );
    return <AddIntegrationModal onSelect={onSelect} onClose={onClose} />;
  };

  return {
    useIsEnabled: () => {
      const isEnabled = useIsEnabled();
      return isEnabled && authz.integrations.all;
    },
    Component: HomeAddIntegrationsModal,
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import { useHistory } from 'react-router-dom';
import { EuiButton } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

import type {
  AddIntegrationModalSelection,
  AddIntegrationModalStart,
} from '../add_integration_modal/types';
import { navigateToSelection } from '../add_integration_modal/navigate_to_selection';
import { useAddIntegrationModal, useAuthz, useStartServices } from '../hooks';
import { INTEGRATIONS_PLUGIN_ID } from '../constants';

const HeaderButtonWithModal: React.FC<{
  addIntegrationModal: AddIntegrationModalStart;
}> = ({ addIntegrationModal: { useIsEnabled, Component: AddIntegrationModal } }) => {
  const isEnabled = useIsEnabled();
  const [isOpen, setIsOpen] = useState(false);
  // Set while a selection is checked before navigating, so the button shows progress and the modal
  // can't be reopened to start a second navigation.
  const [isNavigating, setIsNavigating] = useState(false);
  const { application } = useStartServices();
  const history = useHistory();

  const onClose = useCallback(() => setIsOpen(false), []);

  const onSelect = useCallback(
    async (selection: AddIntegrationModalSelection) => {
      setIsOpen(false);
      setIsNavigating(true);
      const { pathname, search } = history.location;
      try {
        await navigateToSelection(application, selection, {
          appId: INTEGRATIONS_PLUGIN_ID,
          path: `${pathname}${search}`,
        });
      } finally {
        setIsNavigating(false);
      }
    },
    [application, history]
  );

  if (!isEnabled) {
    return null;
  }

  return (
    <>
      <EuiButton
        fill
        iconType="plusCircle"
        isLoading={isNavigating}
        isDisabled={isNavigating}
        onClick={() => setIsOpen(true)}
        data-test-subj="integrationsHeaderAddIntegrationButton"
      >
        <FormattedMessage
          id="xpack.fleet.integrationsHeader.addIntegrationButton"
          defaultMessage="Add integration"
        />
      </EuiButton>
      {isOpen && <AddIntegrationModal onSelect={onSelect} onClose={onClose} />}
    </>
  );
};

/**
 * Opens the Add integration modal from the Integrations page header, behind its feature flag, for
 * users who can add integrations.
 */
export const AddIntegrationHeaderButton: React.FC = () => {
  const addIntegrationModal = useAddIntegrationModal();
  const canAddIntegrations = useAuthz().integrations.all;

  return addIntegrationModal && canAddIntegrations ? (
    <HeaderButtonWithModal addIntegrationModal={addIntegrationModal} />
  ) : null;
};

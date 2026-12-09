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
import { useAddIntegrationModal, useStartServices } from '../hooks';
import { pkgKeyFromPackageInfo } from '../services';
import { getInstallPkgRouteOptions } from '../sections/epm/screens/detail/utils';
import { INTEGRATIONS_PLUGIN_ID } from '../constants';

const HeaderButtonWithModal: React.FC<{
  addIntegrationModal: AddIntegrationModalStart;
}> = ({ addIntegrationModal: { useIsEnabled, Component: AddIntegrationModal } }) => {
  const isEnabled = useIsEnabled();
  const [isOpen, setIsOpen] = useState(false);
  const { application } = useStartServices();
  const history = useHistory();

  const onClose = useCallback(() => setIsOpen(false), []);

  // Until the install wizard lives in the modal, a selection opens the existing add integration page.
  const onSelect = useCallback(
    ({ pkgName, pkgVersion, integration }: AddIntegrationModalSelection) => {
      setIsOpen(false);
      const [appId, { path, state }] = getInstallPkgRouteOptions({
        currentPath: history.createHref(history.location),
        pkgkey: pkgKeyFromPackageInfo({ name: pkgName, version: pkgVersion }),
        integration: integration ?? null,
      });
      const { pathname, search } = history.location;
      application.navigateToApp(appId, {
        path,
        // Cancel returns to the Integrations page the user opened the modal from.
        state: {
          ...state,
          onCancelNavigateTo: [INTEGRATIONS_PLUGIN_ID, { path: `${pathname}${search}` }],
        },
      });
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

/** Opens the Add integration modal from the Integrations page header, behind its feature flag. */
export const AddIntegrationHeaderButton: React.FC = () => {
  const addIntegrationModal = useAddIntegrationModal();

  return addIntegrationModal ? (
    <HeaderButtonWithModal addIntegrationModal={addIntegrationModal} />
  ) : null;
};

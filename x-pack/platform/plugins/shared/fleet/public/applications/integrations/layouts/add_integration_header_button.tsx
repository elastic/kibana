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
import type { CreatePackagePolicyRouteState } from '../types';
import {
  sendGetPackageInfoByKey,
  useAddIntegrationModal,
  useAuthz,
  useStartServices,
} from '../hooks';
import { canAddToAgentPolicy, shouldAddIntegrationFromCatalog } from '../../../../common/services';
import { pkgKeyFromPackageInfo } from '../services';
import { INTEGRATIONS_PLUGIN_ID, pagePathGetters } from '../constants';

/** Whether the package has an add integration flow, rather than only an overview page. */
const hasAddIntegrationFlow = async (pkgName: string, pkgVersion: string): Promise<boolean> => {
  const { data } = await sendGetPackageInfoByKey(pkgName, pkgVersion, { ignoreUnverified: true });
  // Keep the add flow when the package can't be classified, like the catalogue tiles do.
  if (!data?.item) {
    return true;
  }
  // Unlike the catalogue tiles, which only use `shouldAddIntegrationFromCatalog`, this also keeps
  // the add flow for the packages in `ADD_INTEGRATION_CONFIGURABLE_PACKAGES` (such as cribl and
  // supabase), whose details page offers Add integration too.
  return canAddToAgentPolicy({
    name: pkgName,
    addIntegrationFromCatalog: shouldAddIntegrationFromCatalog(data.item),
  });
};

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

  // Until the install wizard lives in the modal, a selection opens the existing add integration page,
  // or the overview page of packages without an add integration flow (content, documentation-only,
  // assets-only).
  const onSelect = useCallback(
    async ({ pkgName, pkgVersion, integration }: AddIntegrationModalSelection) => {
      setIsOpen(false);
      setIsNavigating(true);
      const pkgkey = pkgKeyFromPackageInfo({ name: pkgName, version: pkgVersion });
      const integrationOpts: { integration?: string } = integration ? { integration } : {};

      let hasAddFlow = true;
      try {
        hasAddFlow = await hasAddIntegrationFlow(pkgName, pkgVersion);
      } catch {
        // Keep the add flow when the package can't be classified.
      } finally {
        setIsNavigating(false);
      }

      if (!hasAddFlow) {
        application.navigateToApp(INTEGRATIONS_PLUGIN_ID, {
          path: pagePathGetters.integration_details_overview({ pkgkey, ...integrationOpts })[1],
        });
        return;
      }

      const { pathname, search } = history.location;
      // Only Cancel is routed: Save follows the deployment mode the user picks on the page.
      const state: CreatePackagePolicyRouteState = {
        onCancelNavigateTo: [INTEGRATIONS_PLUGIN_ID, { path: `${pathname}${search}` }],
        onCancelUrl: history.createHref(history.location),
      };
      application.navigateToApp(INTEGRATIONS_PLUGIN_ID, {
        path: pagePathGetters.add_integration_to_policy({ pkgkey, ...integrationOpts })[1],
        state,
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
 * users who can browse integrations. Users who can't add them get a read-only catalogue.
 */
export const AddIntegrationHeaderButton: React.FC = () => {
  const addIntegrationModal = useAddIntegrationModal();
  const canBrowseIntegrations = useAuthz().integrations.readPackageInfo;

  return addIntegrationModal && canBrowseIntegrations ? (
    <HeaderButtonWithModal addIntegrationModal={addIntegrationModal} />
  ) : null;
};

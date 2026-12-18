/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationStart } from '@kbn/core/public';

import type { CreatePackagePolicyRouteState } from '../../../types';
import { sendGetPackageInfoByKey } from '../../../hooks/use_request/epm';
import { canAddToAgentPolicy, shouldAddIntegrationFromCatalog } from '../../../../common/services';
import { pkgKeyFromPackageInfo } from '../../../services/pkg_key_from_package_info';
import { INTEGRATIONS_PLUGIN_ID, pagePathGetters } from '../../../constants';

import type { AddIntegrationModalReturnTo, AddIntegrationModalSelection } from './types';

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

/**
 * Until the install wizard lives in the modal, a selection opens the existing add integration page,
 * or the overview page of packages without an add integration flow (content, documentation-only,
 * assets-only). Cancel on the add integration page goes back to `returnTo`.
 */
export const navigateToSelection = async (
  application: ApplicationStart,
  { pkgName, pkgVersion, integration }: AddIntegrationModalSelection,
  { appId, path }: AddIntegrationModalReturnTo
): Promise<void> => {
  const pkgkey = pkgKeyFromPackageInfo({ name: pkgName, version: pkgVersion });
  const integrationOpts: { integration?: string } = integration ? { integration } : {};

  let hasAddFlow = true;
  try {
    hasAddFlow = await hasAddIntegrationFlow(pkgName, pkgVersion);
  } catch {
    // Keep the add flow when the package can't be classified.
  }

  if (!hasAddFlow) {
    await application.navigateToApp(INTEGRATIONS_PLUGIN_ID, {
      path: pagePathGetters.integration_details_overview({ pkgkey, ...integrationOpts })[1],
    });
    return;
  }

  // Only Cancel is routed: Save follows the deployment mode the user picks on the page.
  const state: CreatePackagePolicyRouteState = {
    onCancelNavigateTo: [appId, { path }],
    onCancelUrl: application.getUrlForApp(appId, { path }),
  };
  await application.navigateToApp(INTEGRATIONS_PLUGIN_ID, {
    path: pagePathGetters.add_integration_to_policy({ pkgkey, ...integrationOpts })[1],
    state,
  });
};

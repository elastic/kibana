/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IntegrationDeploymentMode } from '../../../../common/services/agentless_policy_helper';

/** The integration the user picked in the Add integration modal. */
export interface AddIntegrationModalSelection {
  pkgName: string;
  pkgVersion: string;
  /** The policy template, when the user picked one integration of a package that has several. */
  integration?: string;
}

/** Props of the Add integration modal on the Fleet start contract. */
export interface AddIntegrationModalProps {
  /** Search the catalogue starts with. */
  initialSearch?: string;
  /** Restricts the catalogue to integrations in at least one of these categories. */
  presetFilters?: { categories?: readonly string[] };
  /** Restricts the catalogue to integrations that can be deployed in at least one of these modes. */
  allowedDeploymentModes?: readonly IntegrationDeploymentMode[];
  /** Called when the user picks an integration. The modal stays open: the host decides. */
  onSelect: (selection: AddIntegrationModalSelection) => void;
  /** Called when the user closes the modal. */
  onClose: () => void;
}

/** Where Cancel on the add integration page goes back to. */
export interface AddIntegrationModalReturnTo {
  appId: string;
  path?: string;
}

/** The Add integration modal on Fleet's start contract. */
export interface AddIntegrationModalStart {
  /**
   * Hook: whether the modal is available. It follows the modal's feature flag and re-renders the
   * host when the flag changes. Call it in a React component.
   */
  useIsEnabled: () => boolean;
  /** The modal. Its content loads on first render; it renders nothing while disabled. */
  Component: React.FC<AddIntegrationModalProps>;
  /**
   * Opens the page that adds the selected integration, or its overview page when it has no add
   * integration flow. Cancel on the add integration page goes back to `returnTo`. For hosts that
   * don't handle the selection themselves. It resolves once the navigation is done, and shows an
   * error toast instead of rejecting.
   */
  navigateToSelection: (
    selection: AddIntegrationModalSelection,
    returnTo: AddIntegrationModalReturnTo
  ) => Promise<void>;
}

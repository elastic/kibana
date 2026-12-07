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
  /** Names the host. Not shown yet. */
  hostLabel?: string;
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IntegrationCardItem } from '../home';
import type { AddIntegrationModalSelection } from '../../../../add_integration_modal/types';

/** The selection a card reports: its package, and its policy template if it has one. */
export const toSelection = ({
  name,
  version,
  integration,
}: IntegrationCardItem): AddIntegrationModalSelection => ({
  pkgName: name,
  pkgVersion: version,
  ...(integration ? { integration } : {}),
});

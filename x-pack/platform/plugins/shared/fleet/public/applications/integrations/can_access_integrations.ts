/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FleetAuthz } from '../../../common';

/** Whether the user may see the Integrations UI, in the app or embedded in another app. */
export const canAccessIntegrations = ({ integrations, fleet }: FleetAuthz): boolean =>
  Boolean(integrations.readIntegrationPolicies || integrations.all || fleet.all);

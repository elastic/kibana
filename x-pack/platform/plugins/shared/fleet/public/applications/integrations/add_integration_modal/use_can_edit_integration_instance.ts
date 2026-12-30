/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useAuthz } from '../hooks';

/**
 * Whether the user can open an integration instance in edit mode. Saving an edit creates, updates
 * and removes integration policies, so it needs the privileges to write them. The check is in the
 * UI only: the Fleet API and Terraform can still edit an instance's integration policies.
 */
export const useCanEditIntegrationInstance = (): boolean =>
  useAuthz().integrations.writeIntegrationPolicies;
